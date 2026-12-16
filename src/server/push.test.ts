import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createECDH } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PushSubscription, RequestOptions } from "web-push";
import { createApi } from "./api";
import { AUTH_DIR, Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import { SESSION_COOKIE } from "./auth/routes";
import type { Config } from "./config";
import { dueMessage, knownPushEndpoint, Notifier, REMINDED_FILE, reminderMessages, VAPID_FILE, type SendPush } from "./push";
import { NoteIndex } from "./search-index";

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let now: Date;
let sent: { subscription: PushSubscription; payload: Record<string, unknown>; options: RequestOptions }[];
let failFor: Map<string, number>;
let logs: string[];
let notifier: Notifier;
let api: ReturnType<typeof createApi>;

const send: SendPush = async (subscription, payload, options) => {
  const status = failFor.get(subscription.endpoint);
  if (status) throw Object.assign(new Error("push service error"), { statusCode: status });
  sent.push({ subscription, payload: JSON.parse(payload) as Record<string, unknown>, options });
};

/** A subscription as a browser makes it: a P-256 public key and a 16-byte secret. */
function subscription(endpoint: string): PushSubscription {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: Buffer.alloc(16, 7).toString("base64url") } };
}

function login(): string {
  return `${SESSION_COOKIE}=${auth.sessions.create("test", false).token}`;
}

async function call(method: string, path: string, cookie: string, body?: unknown) {
  const res = await api.fetch(
    new Request(`http://markling.test${path}`, {
      method,
      headers: { Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    {},
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-push-"));
  await mkdir(join(dataDir, "notes"));
  await writeFile(
    join(dataDir, "notes", "Garden.md"),
    "# Garden\n\n- [ ] Order seeds [due: 2026-12-01]\n- [/] Fix the fence [due: 2026-12-04]\n- [ ] Water the plants [due: 2026-12-04]\n- [x] Rake [due: 2026-12-02]\n- [ ] Prune [due: 2026-12-20]\n",
  );
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  await auth.passwords.set("correct horse");
  now = new Date(2026, 11, 4, 7, 59);
  sent = [];
  failFor = new Map();
  logs = [];
  notifier = new Notifier(dataDir, auth, index, { send, now: () => now, log: (m) => logs.push(m) });
  const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
  api = createApi(config, auth, index, notifier);
});

afterEach(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe("the message", () => {
  test("counts in the title, the first tasks in the body, the rest counted; tapping opens the search", () => {
    const tasks = [{ text: "Order seeds" }, { text: "Fix  the\nfence" }, { text: "x".repeat(100) }];
    expect(dueMessage({ overdue: 1, today: 3 }, tasks, "2026-12-04")).toEqual({
      title: "1 overdue, 3 due today",
      body: `• Order seeds\n• Fix the fence\n• ${"x".repeat(79)}…\nand 1 more`,
      url: "/search?q=is%3Aopen%20due%3C%3D2026-12-04",
      count: 4,
    });
    expect(dueMessage({ overdue: 0, today: 1 }, [{ text: "Water" }], "2026-12-04").title).toBe("1 due today");
    expect(dueMessage({ overdue: 2, today: 0 }, [{ text: "a" }, { text: "b" }], "2026-12-04")).toMatchObject({ title: "2 overdue", body: "• a\n• b" });
  });

  test("nothing due says so (Send now sends it anyway)", () => {
    expect(dueMessage({ overdue: 0, today: 0 }, [], "2026-12-04")).toMatchObject({ title: "Nothing due today", count: 0 });
  });

  test("from the index: open and in-progress tasks overdue or due today, earliest first; done and later ones left out", async () => {
    expect(await notifier.message()).toEqual({
      title: "1 overdue, 2 due today",
      body: "• Order seeds\n• Fix the fence\n• Water the plants",
      url: "/search?q=is%3Aopen%20due%3C%3D2026-12-04",
      count: 3,
    });
  });
});

describe("API", () => {
  test("a device turns notifications on and off; the device list shows it", async () => {
    const cookie = login();
    const info = await call("GET", "/api/push", cookie);
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ on: false, time: "08:00", devices: 0 });
    expect(Buffer.from(info.body.publicKey as string, "base64url")).toHaveLength(65);

    expect((await call("PUT", "/api/push", cookie, subscription("https://fcm.googleapis.com/fcm/send/a"))).status).toBe(200);
    expect((await call("GET", "/api/push", cookie)).body).toMatchObject({ on: true, devices: 1 });
    const sessions = (await call("GET", "/api/sessions", cookie)).body.sessions as { notifications: boolean }[];
    expect(sessions.map((s) => s.notifications)).toEqual([true]);

    expect((await call("DELETE", "/api/push", cookie)).status).toBe(200);
    expect((await call("GET", "/api/push", cookie)).body).toMatchObject({ on: false, devices: 0 });
  });

  test("a malformed subscription is refused: not https, wrong key sizes, missing keys", async () => {
    const cookie = login();
    const good = subscription("https://fcm.googleapis.com/fcm/send/a");
    for (const bad of [
      { ...good, endpoint: "http://fcm.googleapis.com/fcm/send/a" },
      { ...good, endpoint: "not a url" },
      // Not a push service: an address on the LAN, a look-alike host, another port, a login in it.
      { ...good, endpoint: "https://192.168.1.10/admin" },
      { ...good, endpoint: "https://fcm.googleapis.com.evil.example/a" },
      { ...good, endpoint: "https://evil.example/fcm.googleapis.com/a" },
      { ...good, endpoint: "https://notify.windows.com/a" },
      { ...good, endpoint: "https://fcm.googleapis.com:8443/a" },
      { ...good, endpoint: "https://x@fcm.googleapis.com/a" },
      { ...good, keys: { ...good.keys, p256dh: "AAAA" } },
      { ...good, keys: { ...good.keys, auth: good.keys.p256dh } },
      { endpoint: good.endpoint },
      null,
    ]) {
      expect((await call("PUT", "/api/push", cookie, bad)).status).toBe(400);
    }
    expect(auth.sessions.pushSubscriptions()).toEqual([]);
  });

  test("only endpoints on the known push services are accepted", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://android.googleapis.com/gcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
      "https://web.push.apple.com/abc",
      "https://api.push.apple.com/abc",
      "https://FCM.googleapis.com/fcm/send/abc",
    ]) {
      expect(knownPushEndpoint(ok)).toBe(true);
    }
    for (const bad of ["https://localhost/a", "https://10.0.0.1/a", "https://push.apple.com.evil.example/a", "https://.push.apple.com/a", "https://fcm.googleapis.com:443@evil.example/a"]) {
      expect(knownPushEndpoint(bad)).toBe(false);
    }
  });

  test("a subscription kept before the check, on another host, is removed and never sent to", async () => {
    const phone = login();
    const id = auth.sessions.list()[0]!.id;
    auth.sessions.setPush(id, JSON.stringify(subscription("https://192.168.1.10/admin")));
    expect((await call("POST", "/api/push/send", phone)).body).toEqual({ sent: 0, failed: 1 });
    expect(sent).toEqual([]);
    expect(auth.sessions.pushSubscriptions()).toEqual([]);
  });

  test("the time comes from config.yaml; off is null", async () => {
    const cookie = login();
    await writeFile(join(dataDir, "config.yaml"), "notifications:\n  time: off\n");
    expect((await call("GET", "/api/push", cookie)).body.time).toBeNull();
  });

  test("the VAPID keys are made once and kept in .auth", async () => {
    const { publicKey } = await notifier.keys();
    const kept = JSON.parse(await readFile(join(dataDir, AUTH_DIR, VAPID_FILE), "utf8")) as { publicKey: string };
    expect(kept.publicKey).toBe(publicKey);
    expect((await new Notifier(dataDir, auth, index).keys()).publicKey).toBe(publicKey);
  });

  test("Send now reaches every device with notifications on, even with nothing due; a gone subscription is removed", async () => {
    const phone = login();
    const laptop = login();
    login(); // a device without notifications
    await call("PUT", "/api/push", phone, subscription("https://fcm.googleapis.com/fcm/send/phone"));
    await call("PUT", "/api/push", laptop, subscription("https://fcm.googleapis.com/fcm/send/laptop"));
    failFor.set("https://fcm.googleapis.com/fcm/send/laptop", 410);

    expect((await call("POST", "/api/push/send", phone)).body).toEqual({ sent: 1, failed: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subscription.endpoint).toBe("https://fcm.googleapis.com/fcm/send/phone");
    expect(sent[0]!.payload).toMatchObject({ title: "1 overdue, 2 due today", count: 3 });
    expect(sent[0]!.options).toMatchObject({ TTL: 43200, topic: "due" });
    expect(sent[0]!.options.vapidDetails!.publicKey).toBe((await notifier.keys()).publicKey);
    expect(auth.sessions.pushSubscriptions().map((s) => JSON.parse(s.push).endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/phone"]);
    expect(logs).toEqual(["Notification not sent to a device: the push service answered 410"]);

    // Another failure keeps the subscription: the service may be down for a while.
    failFor.set("https://fcm.googleapis.com/fcm/send/phone", 500);
    expect((await call("POST", "/api/push/send", phone)).body).toEqual({ sent: 0, failed: 1 });
    expect(auth.sessions.pushSubscriptions()).toHaveLength(1);

    failFor.clear();
    await writeFile(join(dataDir, "notes", "Garden.md"), "# Garden\n");
    await index.rescan();
    expect((await call("POST", "/api/push/send", phone)).body).toEqual({ sent: 1, failed: 0 });
  });

  test("a subscription goes with its session", async () => {
    const cookie = login();
    await call("PUT", "/api/push", cookie, subscription("https://fcm.googleapis.com/fcm/send/a"));
    const [session] = auth.sessions.list();
    auth.sessions.delete(session!.id);
    expect(auth.sessions.pushSubscriptions()).toEqual([]);
  });
});

describe("the daily notification", () => {
  beforeEach(async () => {
    await call("PUT", "/api/push", login(), subscription("https://fcm.googleapis.com/fcm/send/phone"));
  });

  test("sent once the time has come, once a day, also after a restart", async () => {
    expect(await notifier.tick()).toBe(false);
    now = new Date(2026, 11, 4, 8, 0);
    expect(await notifier.tick()).toBe(true);
    expect(sent).toHaveLength(1);
    now = new Date(2026, 11, 4, 8, 1);
    expect(await notifier.tick()).toBe(false);
    expect(await new Notifier(dataDir, auth, index, { send, now: () => now, log: () => {} }).tick()).toBe(false);
    expect(sent).toHaveLength(1);
    // A server down at 08:00 sends it when it starts, later the same day.
    now = new Date(2026, 11, 5, 14, 30);
    expect(await notifier.tick()).toBe(true);
    expect(sent).toHaveLength(2);
    expect(logs.at(-1)).toBe("Daily notification of tasks due sent to 1 device");
  });

  test("not sent while nothing is due", async () => {
    now = new Date(2026, 10, 1, 9, 0);
    expect(await notifier.tick()).toBe(true);
    expect(sent).toEqual([]);
  });

  test("at the time in config.yaml; never when off", async () => {
    await writeFile(join(dataDir, "config.yaml"), 'notifications:\n  time: "07:30"\n');
    now = new Date(2026, 11, 4, 7, 30);
    expect(await notifier.tick()).toBe(true);
    expect(sent).toHaveLength(1);
    await writeFile(join(dataDir, "config.yaml"), "notifications:\n  time: off\n");
    now = new Date(2026, 11, 5, 9, 0);
    expect(await notifier.tick()).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe("reminders of tasks with a time", () => {
  beforeEach(async () => {
    await writeFile(
      join(dataDir, "notes", "Day.md"),
      "# Day\n\n- [ ] Call the plumber [due: 2026-12-04 08:05]\n- [x] Done already [due: 2026-12-04 08:05]\n- [ ] Dentist [due: 2026-12-04 09:30]\n- [ ] All day [due: 2026-12-04]\n",
    );
    await index.rescan();
    await call("PUT", "/api/push", login(), subscription("https://fcm.googleapis.com/fcm/send/phone"));
    now = new Date(2026, 11, 4, 8, 0);
  });

  test("one each, its text as the title, opening its note at its line; several as one", () => {
    const task = (text: string, due: string, line = 2) => ({ text, due, path: "Work/Day plan", name: "Day plan", line });
    expect(reminderMessages([task("Call  the plumber", "2026-12-04 08:05")], "2026-12-04")).toEqual([
      { title: "Call the plumber", body: "Due at 08:05, in Day plan", url: "/Work/Day%20plan#L3", tag: "task:Work/Day plan:2" },
    ]);
    expect(reminderMessages([task("Flight", "2026-12-05 07:00")], "2026-12-04")[0]!.body).toBe("Due on 2026-12-05 at 07:00, in Day plan");
    const many = reminderMessages(["A", "B", "C", "D", "E"].map((t, i) => task(t, "2026-12-04 08:05", i)), "2026-12-04");
    expect(many).toEqual([
      {
        title: "5 tasks due",
        body: "• A, at 08:05\n• B, at 08:05\n• C, at 08:05\nand 2 more",
        url: `/search?q=${encodeURIComponent("is:open due<=2026-12-04")}`,
        tag: "reminders",
      },
    ]);
  });

  test("at the task's time, once, open tasks only, with a tag of its own and no count", async () => {
    expect(await notifier.remind()).toBe(0);
    now = new Date(2026, 11, 4, 8, 4);
    expect(await notifier.remind()).toBe(0);
    now = new Date(2026, 11, 4, 8, 5);
    expect(await notifier.remind()).toBe(1);
    expect(sent.map((s) => s.payload)).toEqual([{ title: "Call the plumber", body: "Due at 08:05, in Day", url: "/Day#L3", tag: "task:Day:2" }]);
    expect(sent[0]!.options).toMatchObject({ TTL: 3600, urgency: "high" });
    expect(await notifier.remind()).toBe(0);
    // Every minute passed is covered, whatever the timer's pace; the date-only task never is.
    now = new Date(2026, 11, 4, 9, 45);
    expect(await notifier.remind()).toBe(1);
    expect(sent.at(-1)!.payload.title).toBe("Dentist");
    expect(sent).toHaveLength(2);
  });

  test("ahead by notifications.remind; off sends none and forgets where it was", async () => {
    await writeFile(join(dataDir, "config.yaml"), "notifications:\n  remind: 10\n");
    now = new Date(2026, 11, 4, 7, 50);
    expect(await notifier.remind()).toBe(0);
    now = new Date(2026, 11, 4, 7, 55);
    expect(await notifier.remind()).toBe(1);
    await writeFile(join(dataDir, "config.yaml"), "notifications:\n  remind: off\n");
    now = new Date(2026, 11, 4, 9, 30);
    expect(await notifier.remind()).toBe(0);
    expect(await readFile(join(dataDir, AUTH_DIR, REMINDED_FILE), "utf8").catch(() => null)).toBeNull();
    expect(sent).toHaveLength(1);
  });

  test("after a restart: the times missed in the last hour, not older ones", async () => {
    expect(await notifier.remind()).toBe(0);
    // Down from 08:00 to 09:40: 08:05 is too long ago, 09:30 is sent.
    now = new Date(2026, 11, 4, 9, 40);
    const restarted = new Notifier(dataDir, auth, index, { send, now: () => now, log: () => {} });
    expect(await restarted.remind()).toBe(1);
    expect(sent.map((s) => s.payload.title)).toEqual(["Dentist"]);
  });

  test("a task ticked before its time is not reminded of", async () => {
    expect(await notifier.remind()).toBe(0);
    await writeFile(join(dataDir, "notes", "Day.md"), "# Day\n\n- [x] Call the plumber [due: 2026-12-04 08:05]\n");
    await index.rescan();
    now = new Date(2026, 11, 4, 8, 10);
    expect(await notifier.remind()).toBe(0);
    expect(sent).toEqual([]);
  });
});
