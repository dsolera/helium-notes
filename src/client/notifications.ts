/**
 * The device rows of the Notifications group of the Settings page (Requirements: 21), under the
 * daily notification's time (settings-view.ts): turns the notifications of tasks due on or off for
 * this device, and sends today's one now to every device that has them on (Send now). The server
 * sends them (server/push.ts); the service worker shows them (sw.ts).
 */
import { api, errorMessage, MessageError } from "./api";
import { h } from "./dom";
import { note, row } from "./rows";
import { showToast } from "./toast";

interface PushInfo {
  publicKey: string;
  /** This device's session has a subscription. */
  on: boolean;
  timeZone: string;
  /** Devices with notifications on. */
  devices: number;
}

/** Why this device cannot get notifications, or null when it can. */
function unsupported(installed: boolean): string | null {
  if (!window.isSecureContext) return "Needs HTTPS: open Markling at its https:// address to turn them on here.";
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (apple && !installed) return "On an iPhone or iPad, add Markling to the Home Screen (Share, then Add to Home Screen) and turn them on there.";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return "This browser cannot show notifications from web apps.";
  }
  if (Notification.permission === "denied") return "Blocked: allow notifications for this site in the browser's settings, then reload.";
  return null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false;
  const bytes = new Uint8Array(a);
  return bytes.every((x, i) => x === b[i]);
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new MessageError("The app's service worker is not running: reload and try again.")), 10_000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

/** This device's subscription, if any. */
async function currentSubscription(): Promise<PushSubscription | null> {
  if (unsupported(true)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** The rows, and what the Settings page tells them. */
export interface NotificationRows {
  /** This device, with a switch (or why it cannot have them), then Send now. */
  rows: HTMLElement[];
  /** The daily notification was turned on or off (or the settings were read). */
  dailyChanged: (on: boolean) => void;
  /** The reminders of tasks with a time were turned on or off (or the settings were read). */
  remindersChanged: (on: boolean) => void;
}

/**
 * This device's row and Send now. `timeZone` is called with the server's time zone, in which the
 * daily notification's time is.
 */
export function notificationRows(installed: boolean, timeZone: (zone: string) => void): NotificationRows {
  const deviceNote = note("Loading…");
  const sendNote = note();
  const toggle = h("input", { type: "checkbox", role: "switch", class: "switch", "aria-label": "Notifications on this device", hidden: true });
  const sendNow = h("button", { type: "button", class: "small-button" }, "Send");
  let info: PushInfo | null = null;
  let on = false;
  let daily = true;
  let reminders = true;
  let why: string | null = null;

  /** A row's muted line, or an error in its place. */
  function setNote(el: HTMLElement, children: (Node | string)[], error = false): void {
    el.replaceChildren(...children);
    el.classList.toggle("error", error);
  }

  /** This device's line: why it cannot have them, or whether it has them. */
  function showDevice(): void {
    if (!info) return;
    setNote(
      deviceNote,
      [
        why ??
          (!on
            ? "Off on this device."
            : daily && reminders
              ? "On: this device gets the daily notification and the reminders."
              : daily
                ? "On: this device gets the daily notification."
                : reminders
                  ? "On: this device gets the reminders."
                  : "On, but the daily notification and the reminders are off: only Send now reaches this device."),
      ],
    );
  }

  async function load(): Promise<void> {
    try {
      info = await api<PushInfo>("GET", "/api/push");
    } catch (err) {
      setNote(deviceNote, [errorMessage(err)], true);
      return;
    }
    setNote(
      sendNote,
      [
        info.devices === 0
          ? "Today's notification, even with nothing due. No device has notifications on yet."
          : `Today's notification, even with nothing due, to the ${info.devices === 1 ? "device" : `${info.devices} devices`} with them on.`,
      ],
    );
    timeZone(info.timeZone);
    why = unsupported(installed);
    on = info.on && !why && (await currentSubscription().catch(() => null)) !== null;
    toggle.hidden = Boolean(why);
    toggle.checked = on;
    showDevice();
  }

  async function turnOn(publicKey: string): Promise<void> {
    if ((await Notification.requestPermission()) !== "granted") throw new MessageError("Notifications were not allowed.");
    const reg = await registration();
    const key = keyBytes(publicKey);
    let subscription = await reg.pushManager.getSubscription();
    // Made with other keys (a data folder restored elsewhere): the server could not reach it.
    if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    try {
      subscription ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch (err) {
      // The browser's reason (no push service, a private window): not the server's.
      throw new MessageError(`This browser could not turn them on${err instanceof Error && err.message ? `: ${err.message}` : "."}`);
    }
    await api("PUT", "/api/push", subscription.toJSON());
  }

  async function turnOff(): Promise<void> {
    await api("DELETE", "/api/push");
    await (await currentSubscription())?.unsubscribe();
  }

  toggle.addEventListener("change", async () => {
    if (!info) return;
    toggle.disabled = true;
    try {
      if (on) await turnOff();
      else await turnOn(info.publicKey);
      await load();
    } catch (err) {
      await load();
      setNote(deviceNote, [errorMessage(err)], true);
    } finally {
      toggle.disabled = false;
    }
  });

  sendNow.addEventListener("click", async () => {
    sendNow.disabled = true;
    try {
      const { sent, failed } = await api<{ sent: number; failed: number }>("POST", "/api/push/send");
      const devices = (n: number) => `${n} ${n === 1 ? "device" : "devices"}`;
      showToast(
        sent + failed === 0
          ? "No device has notifications on."
          : `Sent to ${devices(sent)}.${failed ? ` ${devices(failed)} could not be reached: see the server log.` : ""}`,
      );
      if (failed) await load();
    } catch (err) {
      setNote(sendNote, [errorMessage(err)], true);
    } finally {
      sendNow.disabled = false;
    }
  });

  void load();
  return {
    rows: [row("This device", deviceNote, toggle), row("Send now", sendNote, sendNow)],
    dailyChanged(value) {
      daily = value;
      showDevice();
    },
    remindersChanged(value) {
      reminders = value;
      showDevice();
    },
  };
}
