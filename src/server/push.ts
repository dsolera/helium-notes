/**
 * Notifications of tasks due (Requirements: 21), sent with Web Push (the `web-push` package) to
 * the devices that turned them on, on the Settings page: once a day at `notifications.time` in
 * `config.yaml` (in TZ) while open tasks are overdue or due today, and at once with Send now;
 * and a reminder for each open task with a due time, `notifications.remind` minutes before it.
 *
 * Each device's subscription is kept with its login session (sessions.ts), so it goes when the
 * session ends. The VAPID keys, which sign every message, are made on first use and kept in
 * `.auth/vapid.json`; the day of the last daily notification in `.auth/notified`, and the last
 * minute reminded of in `.auth/reminded`, so a restart never sends one twice. See
 * docs/decisions.md, "Notifications of tasks due" and "Reminders of tasks with a time".
 */
import { joinList, t } from "../shared/i18n";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import * as webpush from "web-push";
import { noteUrl } from "../shared/links";
import { localDate } from "../shared/values";
import { AUTH_DIR, type Auth } from "./auth/auth";
import type { AuthEnv } from "./auth/routes";
import type { NoteIndex } from "./search-index";
import { formatDate, formatNumber, formatTime, withFormats } from "../shared/format";
import { readSettings } from "./settings";

export const VAPID_FILE = "vapid.json";
export const NOTIFIED_FILE = "notified";
export const REMINDED_FILE = "reminded";

/**
 * Who runs this server, for the push services (the VAPID `sub` claim, which must be a mailto: or
 * https: address). A generic one: Helium Notes has no address of its user, and needs none.
 */
const SUBJECT = "mailto:helium-notes@example.com";
/** The tasks named in a notification; the rest are counted. */
const TASKS_SHOWN = 3;
/** A task's text in a notification is cut at this length. */
const TASK_TEXT_MAX = 80;
/** How long a push service keeps a message for a device that is off (seconds): the rest of the day. */
const TTL_SECONDS = 12 * 60 * 60;
/** The push service keeps only the latest message with this topic for a device that is off. */
const TOPIC = "due";

/** Reminders found in one check, each sent on its own; more are sent as one notification. */
const REMINDERS_ALONE = 3;
/** A reminder is of use for a while only: a device off longer does not get it (seconds). */
const REMINDER_TTL_SECONDS = 60 * 60;
/** Reminders missed while the server was down are sent when it starts, if this recent (minutes). */
const REMINDER_CATCH_UP_MINUTES = 60;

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

/**
 * A reminder of tasks with a due time (sw.ts shows it): under a tag of its own, so it replaces
 * neither the daily notification nor another task's reminder; no count, so the badge is left as it is.
 */
export interface ReminderMessage {
  title: string;
  body: string;
  /** The note at the task's line, or for several, the search for the tasks due. */
  url: string;
  tag: string;
}

/** A local time as `YYYY-MM-DD HH:MM`, the form due times are indexed in. */
export function localMinute(date: Date): string {
  return `${localDate(date)} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** A task's text as a notification line: on one line, cut at TASK_TEXT_MAX. */
function taskLine(text: string): string {
  const t = text.replace(/\s+/g, " ").trim() || "(no text)";
  return t.length > TASK_TEXT_MAX ? `${t.slice(0, TASK_TEXT_MAX - 1)}…` : t;
}

/**
 * The reminders for the tasks found in one check (earliest first): one each, its text as the
 * title, when it is due and its note as the body, opening the note at its line; more than
 * REMINDERS_ALONE as one, opening the tasks due. `today` (YYYY-MM-DD) says when a date is shown.
 */
export function reminderMessages(tasks: { text: string; due: string; path: string; name: string; line: number }[], today: string): ReminderMessage[] {
  // In the form chosen for dates (appearance.dates, shared/format.ts): `at 09:30`, `on 2026-12-24 at 09:30`.
  const when = (due: string) => {
    const at = new Date(`${due.slice(0, 10)}T${due.slice(11, 16)}`);
    return due.slice(0, 10) === today ? t("push.at", { time: formatTime(at) }) : t("push.onAt", { date: formatDate(at), time: formatTime(at) });
  };
  if (tasks.length <= REMINDERS_ALONE) {
    return tasks.map((task) => ({
      title: taskLine(task.text),
      body: t("push.reminderBody", { when: when(task.due), name: task.name }),
      url: `${noteUrl(task.path)}#L${task.line + 1}`,
      tag: `task:${task.path}:${task.line}`,
    }));
  }
  const lines = tasks.slice(0, REMINDERS_ALONE).map((task) => `• ${t("push.taskWhen", { task: taskLine(task.text), when: when(task.due) })}`);
  lines.push(t("push.andMore", { count: tasks.length - REMINDERS_ALONE }));
  return [{ title: t("push.tasksDue", { count: tasks.length }), body: lines.join("\n"), url: `/search?q=${encodeURIComponent(`is:open due<=${today}`)}`, tag: "reminders" }];
}

/** The notification's text from the counts and the first tasks (earliest first). */
export function dueMessage(counts: { overdue: number; today: number }, tasks: { text: string }[], today: string): DueMessage {
  const url = `/search?q=${encodeURIComponent(`is:open due<=${today}`)}`;
  const count = counts.overdue + counts.today;
  if (count === 0) return { title: t("push.nothingDue"), body: t("push.nothingDueBody"), url, count };
  const parts = [counts.overdue && t("due.overdue", { count: counts.overdue }), counts.today && t("due.dueToday", { count: counts.today })].filter((p): p is string => Boolean(p));
  const lines = tasks.slice(0, TASKS_SHOWN).map((task) => `• ${taskLine(task.text)}`);
  if (count > lines.length) lines.push(t("push.andMore", { count: count - lines.length }));
  return { title: joinList(parts, "unit"), body: lines.join("\n"), url, count };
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
    const { dates, numbers } = await readSettings(this.dataDir);
    return withFormats({ dates, numbers }, () => dueMessage(this.index.dueCounts(today), this.index.dueTasks(today, TASKS_SHOWN), today));
  }

  /**
   * Sends today's notification to every device that has it on, even with nothing due (Send now).
   * A subscription the push service no longer knows (404, 410) is removed.
   */
  async sendAll(): Promise<{ sent: number; failed: number }> {
    if (this.auth.sessions.pushSubscriptions().length === 0) return { sent: 0, failed: 0 };
    return this.deliver(await this.message(), { TTL: TTL_SECONDS, topic: TOPIC });
  }

  /**
   * Sends one message to every device with notifications on, signed with the VAPID keys. A
   * subscription the push service no longer knows (404, 410) is removed.
   */
  private async deliver(message: DueMessage | ReminderMessage, extra: webpush.RequestOptions): Promise<{ sent: number; failed: number }> {
    const subscriptions = this.auth.sessions.pushSubscriptions();
    if (subscriptions.length === 0) return { sent: 0, failed: 0 };
    const keys = await this.keys();
    const payload = JSON.stringify(message);
    const options: webpush.RequestOptions = {
      vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
      ...extra,
    };
    const results = await Promise.all(
      subscriptions.map(async ({ id, push }) => {
        try {
          const subscription = JSON.parse(push) as webpush.PushSubscription;
          // One kept before the push services were checked, on another host: removed, never sent to.
          if (!knownPushEndpoint(subscription.endpoint)) {
            this.auth.sessions.setPush(id, null);
            this.log("Notification not sent to a device: its subscription is not on a known push service, and was removed");
            return false;
          }
          await this.send(subscription, payload, options);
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
   * Reminders of tasks with a due time (`notifications.remind` minutes before it, in TZ). Each
   * check covers the due times since the last one (`.auth/reminded`) up to now plus the lead, so
   * every task is reminded of once, whatever the timer's pace; a task ticked or moved later
   * before then is not. Times missed while the server was down are covered when it starts, up to
   * an hour late; on the first check, or once turned back on, from now. Returns how many tasks
   * it reminded of.
   */
  async remind(): Promise<number> {
    const { remindMinutes, dates, numbers } = await readSettings(this.dataDir);
    const file = join(this.dataDir, AUTH_DIR, REMINDED_FILE);
    const now = this.now();
    if (remindMinutes === null) {
      // Off: nothing kept, so turning them on later starts from then, not with a backlog.
      await rm(file, { force: true });
      return 0;
    }
    const upTo = localMinute(new Date(now.getTime() + remindMinutes * 60_000));
    const earliest = localMinute(new Date(now.getTime() + (remindMinutes - REMINDER_CATCH_UP_MINUTES) * 60_000));
    const read = (await readFile(file, "utf8").catch(() => "")).trim();
    const kept = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(read) ? read : null;
    let after = kept ?? localMinute(now);
    if (after < earliest) after = earliest;
    // The mark only moves forward: a lead made shorter does not remind of tasks again.
    if (!kept || upTo > kept) await writeFile(file, `${upTo}\n`);
    if (after >= upTo) return 0;
    if (this.auth.sessions.pushSubscriptions().length === 0) return 0;
    await this.index.ready;
    // A handful at most is sent one by one; a few more than that are counted in one.
    const tasks = this.index.timedTasks(after, upTo, 100);
    if (!tasks.length) return 0;
    for (const message of withFormats({ dates, numbers }, () => reminderMessages(tasks, localDate(now)))) {
      const { sent, failed } = await this.deliver(message, { TTL: REMINDER_TTL_SECONDS, urgency: "high" });
      this.log(`Reminder of ${message.tag === "reminders" ? `${tasks.length} tasks` : "a task"} sent to ${sent} ${sent === 1 ? "device" : "devices"}${failed ? `, ${failed} failed` : ""}`);
    }
    return tasks.length;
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

/**
 * The push services a subscription's endpoint may be on, by host: the server sends to that
 * address, so a session must not be able to point it anywhere else (a machine on the LAN).
 * Every major browser uses one of these (pushpad's known-push-services list): Google's FCM for
 * Chrome and the browsers built on Chromium (Brave, Opera, Vivaldi, Samsung Internet; the older
 * GCM address too), Mozilla's autopush for Firefox, Microsoft's WNS for Edge (`*.notify.windows.com`),
 * Apple's for Safari (`web.push.apple.com`, `*.push.apple.com`). A browser on another service
 * cannot turn notifications on until its host is added here.
 */
const PUSH_HOSTS = ["fcm.googleapis.com", "android.googleapis.com", "jmt17.google.com", "updates.push.services.mozilla.com"];
const PUSH_HOST_SUFFIXES = [".notify.windows.com", ".push.apple.com"];

/** Whether an endpoint is an https address on a known push service (PUSH_HOSTS), on the default port. */
export function knownPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

/** A subscription as the browser gives it (`PushSubscription.toJSON()`), or null when malformed or not on a known push service. */
function validSubscription(value: unknown): webpush.PushSubscription | null {
  const v = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const { endpoint } = v ?? {};
  const p256dh = v?.keys?.p256dh;
  const auth = v?.keys?.auth;
  if (typeof endpoint !== "string" || endpoint.length > 2048 || typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (!knownPushEndpoint(endpoint)) return null;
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
