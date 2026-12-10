/**
 * Notifications of tasks due (Requirements: 21), sent with Web Push (the `web-push` package) to
 * the devices that turned them on, on the Settings page: once a day at `notifications.time` in
 * `config.yaml` (in TZ) while open tasks are overdue or due today, and at once with Send now.
 *
 * Each device's subscription is kept with its login session (sessions.ts), so it goes when the
 * session ends. The VAPID keys, which sign every message, are made on first use and kept in
 * `.auth/vapid.json`; the day of the last daily notification in `.auth/notified`, so a restart
 * never sends it twice. See docs/decisions.md, "Notifications of tasks due".
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import * as webpush from "web-push";
import { localDate } from "../shared/values";
import { AUTH_DIR, type Auth } from "./auth/auth";
import type { AuthEnv } from "./auth/routes";
import type { NoteIndex } from "./search-index";
import { readSettings } from "./settings";

export const VAPID_FILE = "vapid.json";
export const NOTIFIED_FILE = "notified";

/**
 * Who runs this server, for the push services (the VAPID `sub` claim, which must be a mailto: or
 * https: address). A generic one: Markling has no address of its user, and needs none.
 */
const SUBJECT = "mailto:markling@example.com";
/** The tasks named in a notification; the rest are counted. */
const TASKS_SHOWN = 3;
/** A task's text in a notification is cut at this length. */
const TASK_TEXT_MAX = 80;
/** How long a push service keeps a message for a device that is off (seconds): the rest of the day. */
const TTL_SECONDS = 12 * 60 * 60;
/** The push service keeps only the latest message with this topic for a device that is off. */
const TOPIC = "due";

/** What `web-push`'s `sendNotification` does; tests give their own. */
export type SendPush = (subscription: webpush.PushSubscription, payload: string, options: webpush.RequestOptions) => Promise<unknown>;

export interface DueMessage {
  title: string;
  body: string;
  /** Where tapping it leads: the search for the tasks, as the menu's Due item. */
  url: string;
  /** Tasks overdue and due today, for the app's badge. */
  count: number;
}

/** The notification's text from the counts and the first tasks (earliest first). */
export function dueMessage(counts: { overdue: number; today: number }, tasks: { text: string }[], today: string): DueMessage {
  const url = `/search?q=${encodeURIComponent(`is:open due<=${today}`)}`;
  const count = counts.overdue + counts.today;
  if (count === 0) return { title: "Nothing due today", body: "No open tasks are overdue or due today.", url, count };
  const parts = [counts.overdue && `${counts.overdue} overdue`, counts.today && `${counts.today} due today`].filter(Boolean);
  const lines = tasks.slice(0, TASKS_SHOWN).map((t) => {
    const text = t.text.replace(/\s+/g, " ").trim() || "(no text)";
    return `• ${text.length > TASK_TEXT_MAX ? `${text.slice(0, TASK_TEXT_MAX - 1)}…` : text}`;
  });
  if (count > lines.length) lines.push(`and ${count - lines.length} more`);
  return { title: parts.join(", "), body: lines.join("\n"), url, count };
}

export interface NotifierOptions {
  send?: SendPush;
  now?: () => Date;
  log?: (message: string) => void;
}

export class Notifier {
  private readonly send: SendPush;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;
  private keysPromise: Promise<webpush.VapidKeys> | null = null;

  constructor(
    private readonly dataDir: string,
    private readonly auth: Auth,
    private readonly index: NoteIndex,
    options: NotifierOptions = {},
  ) {
    this.send = options.send ?? webpush.sendNotification;
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? console.log;
  }

  /** The VAPID keys, made on first use. Written only if not there, so two servers never disagree. */
  keys(): Promise<webpush.VapidKeys> {
    this.keysPromise ??= (async () => {
      const file = join(this.dataDir, AUTH_DIR, VAPID_FILE);
      const kept = await readFile(file, "utf8").catch(() => null);
      if (kept) return JSON.parse(kept) as webpush.VapidKeys;
      const keys = webpush.generateVAPIDKeys();
      try {
        await writeFile(file, JSON.stringify(keys), { flag: "wx", mode: 0o600 });
        return keys;
      } catch {
        return JSON.parse(await readFile(file, "utf8")) as webpush.VapidKeys;
      }
    })();
    this.keysPromise.catch(() => (this.keysPromise = null));
    return this.keysPromise;
  }

  /** Today's notification, from the index (today in TZ, as in searches). */
  async message(): Promise<DueMessage> {
    await this.index.ready;
    const today = localDate(this.now());
    return dueMessage(this.index.dueCounts(today), this.index.dueTasks(today, TASKS_SHOWN), today);
  }

  /**
   * Sends today's notification to every device that has it on, even with nothing due (Send now).
   * A subscription the push service no longer knows (404, 410) is removed.
   */
  async sendAll(): Promise<{ sent: number; failed: number }> {
    const subscriptions = this.auth.sessions.pushSubscriptions();
    if (subscriptions.length === 0) return { sent: 0, failed: 0 };
    const [keys, message] = await Promise.all([this.keys(), this.message()]);
    const payload = JSON.stringify(message);
    const options: webpush.RequestOptions = {
      vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: TTL_SECONDS,
      topic: TOPIC,
    };
    const results = await Promise.all(
      subscriptions.map(async ({ id, push }) => {
        try {
          await this.send(JSON.parse(push) as webpush.PushSubscription, payload, options);
          return true;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) this.auth.sessions.setPush(id, null);
          this.log(`Notification not sent to a device: ${status ? `the push service answered ${status}` : err instanceof Error ? err.message : err}`);
          return false;
        }
      }),
    );
    const sent = results.filter(Boolean).length;
    return { sent, failed: results.length - sent };
  }

  /**
   * The daily notification: once the set time has come (in TZ) and it was not sent today, sends
   * it if anything is due. Called every minute and at startup, so a server down at that time
   * sends it when it starts, later the same day. Returns whether it ran today's check now.
   */
  async tick(): Promise<boolean> {
    const { notifyTime } = await readSettings(this.dataDir);
    if (!notifyTime) return false;
    const now = this.now();
    const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const today = localDate(now);
    const file = join(this.dataDir, AUTH_DIR, NOTIFIED_FILE);
    if (time < notifyTime || (await readFile(file, "utf8").catch(() => "")).trim() === today) return false;
    await writeFile(file, `${today}\n`);
    if (this.auth.sessions.pushSubscriptions().length === 0) return true;
    if ((await this.message()).count === 0) return true;
    const { sent, failed } = await this.sendAll();
    this.log(`Daily notification of tasks due sent to ${sent} ${sent === 1 ? "device" : "devices"}${failed ? `, ${failed} failed` : ""}`);
    return true;
  }
}

/** A subscription as the browser gives it (`PushSubscription.toJSON()`), or null when malformed. */
function validSubscription(value: unknown): webpush.PushSubscription | null {
  const v = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const { endpoint } = v ?? {};
  const p256dh = v?.keys?.p256dh;
  const auth = v?.keys?.auth;
  if (typeof endpoint !== "string" || endpoint.length > 2048 || typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    if (new URL(endpoint).protocol !== "https:") return null;
  } catch {
    return null;
  }
  const bytes = (s: string) => (/^[A-Za-z0-9_-]+={0,2}$/.test(s) ? Buffer.from(s, "base64url").length : 0);
  if (bytes(p256dh) !== 65 || bytes(auth) !== 16) return null;
  return { endpoint, keys: { p256dh, auth } };
}

const noStore = { "Cache-Control": "no-store" };

/**
 * `GET /api/push`: the public key, whether this device has notifications on, the time of the daily
 * one (null when off) and the time zone, and how many devices have them on. `PUT` keeps this
 * device's subscription, `DELETE` removes it, and `POST /api/push/send` sends today's notification
 * now (Send now). Mounted under /api, behind the session.
 */
export function pushRoutes(dataDir: string, auth: Auth, notifier: Notifier) {
  const r = new Hono<AuthEnv>();

  r.get("/push", async (c) => {
    const [{ publicKey }, { notifyTime }] = await Promise.all([notifier.keys(), readSettings(dataDir)]);
    return c.json(
      {
        publicKey,
        on: c.get("session").notifications,
        time: notifyTime,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        devices: auth.sessions.pushSubscriptions().length,
      },
      200,
      noStore,
    );
  });

  r.put("/push", async (c) => {
    const subscription = validSubscription(await c.req.json().catch(() => null));
    if (!subscription) return c.json({ error: "invalid_request" }, 400);
    auth.sessions.setPush(c.get("session").id, JSON.stringify(subscription));
    return c.json({ on: true });
  });

  r.delete("/push", (c) => {
    auth.sessions.setPush(c.get("session").id, null);
    return c.json({ on: false });
  });

  r.post("/push/send", async (c) => c.json(await notifier.sendAll()));

  return r;
}
