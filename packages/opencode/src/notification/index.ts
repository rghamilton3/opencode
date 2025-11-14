import notifier from "node-notifier"
import { Log } from "../util/log"
import { Config } from "../config/config"
import { Bus } from "../bus"
import { Session } from "../session"
import { spawn } from "child_process"
import { promisify } from "util"
import fs from "fs"

const readFile = promisify(fs.readFile)

export namespace Notification {
  const log = Log.create({ service: "notification" })
  let initialized = false
  let isWSL: boolean | undefined = undefined

  export type NotificationOptions = {
    title: string
    message: string
    sound?: boolean
    icon?: string
  }

  /**
   * Detect if we're running in WSL (Windows Subsystem for Linux)
   * Checks /proc/version for "microsoft" or "WSL" indicators
   */
  async function detectWSL(): Promise<boolean> {
    if (isWSL !== undefined) {
      return isWSL
    }

    // Only check on Linux platforms
    if (process.platform !== "linux") {
      isWSL = false
      return false
    }

    try {
      const procVersion = await readFile("/proc/version", "utf8")
      isWSL = procVersion.toLowerCase().includes("microsoft") || procVersion.toLowerCase().includes("wsl")
      log.info("WSL detection", { isWSL, procVersion: procVersion.substring(0, 100) })
      return isWSL
    } catch (error) {
      log.debug("WSL detection failed, assuming not WSL", { error })
      isWSL = false
      return false
    }
  }

  /**
   * Send notification via Windows PowerShell (for WSL environments)
   * Uses powershell.exe to trigger native Windows notifications
   */
  async function sendWindowsNotification(options: NotificationOptions): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // Escape single quotes in title and message for PowerShell
      const title = options.title.replace(/'/g, "''")
      const message = options.message.replace(/'/g, "''")

      // Use PowerShell to create a Windows notification
      // We use a simple approach that works on all Windows versions
      const script = `
        Add-Type -AssemblyName System.Windows.Forms
        $notification = New-Object System.Windows.Forms.NotifyIcon
        $notification.Icon = [System.Drawing.SystemIcons]::Information
        $notification.BalloonTipIcon = 'Info'
        $notification.BalloonTipTitle = '${title}'
        $notification.BalloonTipText = '${message}'
        $notification.Visible = $True
        $notification.ShowBalloonTip(5000)
        Start-Sleep -Seconds 1
        $notification.Dispose()
      `

      const powershell = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        windowsHide: true,
        stdio: "pipe",
      })

      let stderr = ""
      powershell.stderr?.on("data", (data) => {
        stderr += data.toString()
      })

      powershell.on("close", (code) => {
        if (code === 0) {
          log.debug("Windows notification sent successfully")
          resolve()
        } else {
          log.error("Failed to send Windows notification", { code, stderr })
          reject(new Error(`PowerShell exited with code ${code}: ${stderr}`))
        }
      })

      powershell.on("error", (error) => {
        log.error("Failed to spawn PowerShell", { error })
        reject(error)
      })
    })
  }

  /**
   * Initialize notification event listeners
   * This should be called once during application startup
   */
  export function init() {
    if (initialized) {
      return
    }

    initialized = true

    // Import SessionPrompt dynamically to avoid circular dependency
    import("../session/prompt").then((module) => {
      // Subscribe to session idle event (task complete)
      Bus.subscribe(module.SessionPrompt.Event.Idle, async (event) => {
        log.debug("session idle event received", { sessionID: event.properties.sessionID })
        await taskCompleted(event.properties.sessionID)
      })
    })

    // Subscribe to session error event
    Bus.subscribe(Session.Event.Error, async (event) => {
      log.debug("session error event received", { sessionID: event.properties.sessionID })
      const errorMessage =
        typeof event.properties.error === "string"
          ? event.properties.error
          : event.properties.error?.data?.message || "An error occurred"
      await sessionError(event.properties.sessionID || "unknown", errorMessage)
    })

    log.info("notification listeners initialized")
  }

  /**
   * Send a cross-platform desktop notification
   * Automatically detects WSL and uses Windows notifications when appropriate
   * @param options - The notification options
   */
  export async function send(options: NotificationOptions): Promise<void> {
    try {
      const config = await Config.get()

      // Check if notifications are enabled in config
      if (config.notifications?.enabled === false) {
        log.debug("notifications disabled in config")
        return
      }

      log.info("sending notification", { title: options.title })

      // Check if we're running in WSL
      const inWSL = await detectWSL()

      if (inWSL) {
        // Use Windows native notifications via PowerShell
        log.debug("detected WSL, using Windows notifications")
        await sendWindowsNotification(options)
      } else {
        // Use node-notifier for native platform notifications
        notifier.notify({
          title: options.title,
          message: options.message,
          sound: options.sound ?? config.notifications?.sound ?? false,
          icon: options.icon,
          timeout: config.notifications?.timeout ?? 5,
          wait: false,
        })
      }
    } catch (error) {
      log.error("failed to send notification", { error })
    }
  }

  /**
   * Send a notification for task completion
   * @param sessionID - The session ID
   */
  export async function taskCompleted(sessionID: string): Promise<void> {
    const config = await Config.get()

    if (config.notifications?.onTaskComplete === false) {
      return
    }

    await send({
      title: "OpenCode - Task Complete",
      message: "Your task has finished and is ready for input",
      sound: config.notifications?.sound ?? false,
    })
  }

  /**
   * Send a notification for input needed
   * @param sessionID - The session ID
   */
  export async function inputNeeded(sessionID: string): Promise<void> {
    const config = await Config.get()

    if (config.notifications?.onInputNeeded === false) {
      return
    }

    await send({
      title: "OpenCode - Input Needed",
      message: "OpenCode is waiting for your input",
      sound: config.notifications?.sound ?? false,
    })
  }

  /**
   * Send a notification for session error
   * @param sessionID - The session ID
   * @param error - The error message
   */
  export async function sessionError(sessionID: string, error: string): Promise<void> {
    const config = await Config.get()

    if (config.notifications?.onError === false) {
      return
    }

    await send({
      title: "OpenCode - Error",
      message: error,
      sound: config.notifications?.sound ?? false,
    })
  }
}
