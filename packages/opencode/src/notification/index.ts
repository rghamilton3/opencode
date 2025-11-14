import notifier from "node-notifier"
import { Log } from "../util/log"
import { Config } from "../config/config"
import { Bus } from "../bus"
import { Session } from "../session"

export namespace Notification {
  const log = Log.create({ service: "notification" })
  let initialized = false

  export type NotificationOptions = {
    title: string
    message: string
    sound?: boolean
    icon?: string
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

      // Send the notification using node-notifier
      notifier.notify({
        title: options.title,
        message: options.message,
        sound: options.sound ?? config.notifications?.sound ?? false,
        icon: options.icon,
        timeout: config.notifications?.timeout ?? 5,
        wait: false,
      })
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
