/**
 * The Notifications section of the Account page (Requirements: 21): turns the notifications of
 * tasks due on or off for this device, and sends today's one now to every device that has them
 * on (Send now). The server sends them (server/push.ts); the service worker shows them (sw.ts).
 */
import { api, errorMessage, MessageError } from "./api";
import { h } from "./dom";
import { showToast } from "./toast";

interface PushInfo {
  publicKey: string;
  /** This device's session has a subscription. */
  on: boolean;
  /** The daily notification's time (HH:MM), null when off. */
  time: string | null;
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

/** `changed` is called after this device is turned on or off, so the device list shows it. */
export function notificationsSection(installed: boolean, changed: () => void): HTMLElement {
  const schedule = h("p", {}, "Loading…");
  const status = h("p", { class: "muted", "aria-live": "polite" });
  const toggle = h("button", { type: "button", hidden: true });
  const sendNow = h("button", { type: "button" }, "Send now");
  const sendNote = h("p", { class: "muted" });
  const message = h("p", { class: "error", role: "alert" });
  let info: PushInfo | null = null;
  let on = false;

  async function load(): Promise<void> {
    try {
      info = await api<PushInfo>("GET", "/api/push");
    } catch (err) {
      schedule.textContent = errorMessage(err);
      return;
    }
    schedule.replaceChildren(
      ...(info.time
        ? [`Once a day at ${info.time} (${info.timeZone}), while open tasks are overdue or due today. Tapping it opens them. Change the time in `, settingsLink(), "."]
        : ["The daily notification is off (turned on in ", settingsLink(), "). Send now still works."]),
    );
    sendNote.textContent =
      info.devices === 0
        ? "Sends today's notification now, even with nothing due. No device has notifications on yet."
        : `Sends today's notification now, even with nothing due, to the ${info.devices === 1 ? "device" : `${info.devices} devices`} with notifications on.`;
    const why = unsupported(installed);
    on = info.on && !why && (await currentSubscription().catch(() => null)) !== null;
    status.textContent = why ?? (on ? "On for this device." : "Off for this device.");
    toggle.hidden = Boolean(why);
    toggle.textContent = on ? "Turn off" : "Turn on";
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

  toggle.addEventListener("click", async () => {
    if (!info) return;
    toggle.disabled = true;
    message.textContent = "";
    try {
      if (on) await turnOff();
      else await turnOn(info.publicKey);
      changed();
    } catch (err) {
      message.textContent = errorMessage(err);
    } finally {
      toggle.disabled = false;
      await load();
    }
  });

  sendNow.addEventListener("click", async () => {
    sendNow.disabled = true;
    message.textContent = "";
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
      message.textContent = errorMessage(err);
    } finally {
      sendNow.disabled = false;
    }
  });

  void load();
  return h(
    "section",
    { "aria-labelledby": "account-notifications" },
    h("h2", { id: "account-notifications" }, "Notifications"),
    schedule,
    h("div", { class: "notify-device" }, status, toggle),
    sendNow,
    sendNote,
    message,
  );
}

/** A link to the Settings page, where the notification's time is changed. */
function settingsLink(): HTMLAnchorElement {
  return h("a", { href: "/settings/config", "data-nav": true }, "Settings");
}
