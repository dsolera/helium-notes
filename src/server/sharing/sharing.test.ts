/**
 * Shared folders between instances (Requirements: 55): two Helium Notes APIs in one process, each with
 * its own data folder, calling each other through a fetch routed by address (a.test, b.test).
 * Syncs are run by hand (no timers).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "../api";
import { Auth, passwordFile } from "../auth/auth";
import { PasswordStore, TEST_HASH_COST } from "../auth/password";
import { SESSION_COOKIE } from "../auth/routes";
import type { Config } from "../config";
import { NoteIndex } from "../search-index";
import { conflictPath, MASS_DELETE } from "./sync";
import { decodeInvitation, encodeInvitation } from "./service";
import { SharingStore } from "./store";

const PASSWORD = "correct horse";

interface Side {
  name: string;
  url: string;
  dataDir: string;
  auth: Auth;
  index: NoteIndex;
  app: ReturnType<typeof createApi>;
  cookie: string;
}

let a: Side;
let b: Side;
/** Whether calls to an address get through (false: unreachable). */
const reachable = new Map<string, boolean>();

const fetcher = async (req: Request): Promise<Response> => {
  const host = new URL(req.url).host;
  const side = host === "a.test" ? a : host === "b.test" ? b : null;
  if (!side || reachable.get(host) === false) throw new TypeError("fetch failed");
  return side.app.fetch(req, { ip: host === "a.test" ? "192.0.2.2" : "192.0.2.1" });
};

async function makeSide(name: string, host: string): Promise<Side> {
  const dataDir = await mkdtemp(join(tmpdir(), `helium-share-${name}-`));
  await mkdir(join(dataDir, "notes"), { recursive: true });
  await writeFile(join(dataDir, "notes", "Home.md"), "# Home\n");
  await writeFile(join(dataDir, "config.yaml"), `sharing:\n  enabled: true\ninstance:\n  name: ${name}\n`);
  const index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  const auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {}, wrongPasswordDelayMs: 0 });
  await auth.passwords.set(PASSWORD);
  const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: true, version: "1.2.3", trustedProxies: [] };
  const app = createApi(config, auth, index, undefined, { fetcher, timers: false, log: () => {} });
  return { name, url: `http://${host}`, dataDir, auth, index, app, cookie: `${SESSION_COOKIE}=${auth.sessions.create("test", false).token}` };
}

/** A call to a side's app API, logged in. */
async function call(side: Side, method: string, path: string, json?: unknown) {
  const res = await side.app.fetch(
    new Request(`${side.url}${path}`, {
      method,
      headers: { Cookie: side.cookie, ...(json === undefined ? {} : { "Content-Type": "application/json" }) },
      body: json === undefined ? undefined : JSON.stringify(json),
    }),
    { ip: "192.0.2.9" },
  );
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON.
  }
  return { status: res.status, body };
}

const file = (side: Side, path: string) => join(side.dataDir, "notes", path);
const read = (side: Side, path: string) => Bun.file(file(side, path)).text();
const exists = async (side: Side, path: string) => !!(await stat(file(side, path)).catch(() => null));
async function put(side: Side, path: string, text: string | Uint8Array) {
  await mkdir(join(file(side, path), ".."), { recursive: true });
  await writeFile(file(side, path), text);
}

/** A's folder shared with B: A invites, B accepts into `bFolder`. Answers the share's id. */
async function share(aFolder = "Family/Garden", bFolder = "Shared/Anna garden"): Promise<string> {
  const invited = await call(a, "POST", "/api/shares", { folder: aFolder, password: PASSWORD });
  expect(invited.status).toBe(201);
  const accepted = await call(b, "POST", "/api/shares/accept", { invitation: invited.body.invitation, folder: bFolder, password: PASSWORD });
  expect(accepted.status).toBe(201);
  return invited.body.id;
}

/** Runs B's sync (B accepted, so B runs them). */
async function sync() {
  const res = await call(b, "POST", `/api/shares/${shareId}/sync`);
  expect(res.status).toBe(200);
  return res.body;
}

let shareId: string;

beforeEach(async () => {
  reachable.clear();
  a = await makeSide("Anna", "a.test");
  b = await makeSide("Davide", "b.test");
});

afterEach(async () => {
  // A sync still running in the background reaches neither side once they are gone.
  for (const host of ["a.test", "b.test"]) reachable.set(host, false);
  await Bun.sleep(20); // A call under way ends first.
  for (const side of [a, b]) {
    side.index.close();
    side.auth.close();
    await rm(side.dataDir, { recursive: true, force: true });
  }
});

describe("invitations", () => {
  test("encoded and read back; anything else refused", () => {
    const inv = { url: "https://notes.example.com", share: "abcdefgh12345678", secret: "s".repeat(43), name: "Anna" };
    expect(decodeInvitation(`  ${encodeInvitation(inv).replace(/(.{20})/g, "$1\n")} `)).toEqual(inv);
    expect(decodeInvitation("hello")).toBeNull();
    expect(decodeInvitation(encodeInvitation({ ...inv, url: "javascript:alert(1)" }))).toBeNull();
    expect(decodeInvitation(encodeInvitation({ ...inv, secret: "short" }))).toBeNull();
  });

  test("previewed, accepted once with the password, and both sides list the share", async () => {
    await put(a, "Family/Garden/Plan.md", "# Plan\n");
    const invited = await call(a, "POST", "/api/shares", { folder: "family/garden", password: PASSWORD });
    expect(invited.status).toBe(201);
    const preview = await call(b, "POST", "/api/shares/preview", { invitation: invited.body.invitation });
    expect(preview.body).toMatchObject({ instance: { name: "Anna" }, folder: "Garden", notes: 1, files: 0, url: "http://a.test" });
    const wrong = await call(b, "POST", "/api/shares/accept", { invitation: invited.body.invitation, folder: "Garden", password: "nope" });
    expect(wrong.status).toBe(403);
    const ok = await call(b, "POST", "/api/shares/accept", { invitation: invited.body.invitation, folder: "Garden", password: PASSWORD });
    expect(ok.status).toBe(201);
    // Used once: a second acceptance is refused by A.
    const c = await makeSide("Marco", "c.test");
    const again = await call(c, "POST", "/api/shares/preview", { invitation: invited.body.invitation });
    expect(again.body.error).toBe("invalid_invitation");
    c.index.close();
    c.auth.close();
    await rm(c.dataDir, { recursive: true, force: true });
    const listA = (await call(a, "GET", "/api/shares")).body;
    const listB = (await call(b, "GET", "/api/shares")).body;
    expect(listA.shares).toMatchObject([{ root: "Family/Garden", links: [{ role: "passive", peerName: "Davide" }] }]);
    expect(listB.shares).toMatchObject([{ root: "Garden", links: [{ role: "driver", peerName: "Anna" }] }]);
    expect(listA.shares[0].id).toBe(listB.shares[0].id);
  });

  test("an invitation cannot be used twice, nor by the instance that made it", async () => {
    const invited = await call(a, "POST", "/api/shares", { folder: "Garden", password: PASSWORD });
    expect((await call(a, "POST", "/api/shares/preview", { invitation: invited.body.invitation })).status).toBe(409);
    expect((await call(b, "POST", "/api/shares/accept", { invitation: invited.body.invitation, folder: "Garden", password: PASSWORD })).status).toBe(201);
    const twice = await a.app.fetch(new Request("http://a.test/api/share/v1/invitation", { method: "POST", body: JSON.stringify({ secret: decodeInvitation(invited.body.invitation)!.secret }) }), {});
    expect(twice.status).toBe(403);
  });

  test("an empty shared folder is listed with the notes, to be suggested as a folder", async () => {
    await share("Family/Garden", "Garden");
    expect((await call(a, "GET", "/api/notes")).body.folders).toEqual(["Family/Garden"]);
    expect((await call(b, "GET", "/api/notes")).body.folders).toEqual(["Garden"]);
  });

  test("shares never nest, and the routes the other side calls need a key", async () => {
    await share("Family/Garden", "Garden");
    expect((await call(a, "POST", "/api/shares", { folder: "Family", password: PASSWORD })).body.error).toBe("already_shared");
    expect((await call(a, "POST", "/api/shares", { folder: "Family/Garden/Veg", password: PASSWORD })).body.error).toBe("already_shared");
    for (const [method, path] of [["GET", "/state"], ["GET", "/files/Plan.md"], ["PUT", "/files/x.md"], ["DELETE", ""]]) {
      const res = await a.app.fetch(new Request(`http://a.test/api/share/v1${path}`, { method, headers: { Authorization: "Bearer nope" } }), {});
      expect(res.status).toBe(401);
    }
  });

  test("an invitation is not accepted into a shared folder, inside or around one, and stays usable", async () => {
    await share("Family/Garden", "Shared/Garden");
    // Waiting to be accepted counts as shared too.
    expect((await call(b, "POST", "/api/shares", { folder: "Recipes", password: PASSWORD })).status).toBe(201);
    const { invitation } = (await call(a, "POST", "/api/shares", { folder: "Trips", password: PASSWORD })).body;
    const accept = (folder: string) => call(b, "POST", "/api/shares/accept", { invitation, folder, password: PASSWORD });
    for (const folder of ["Shared/Garden", "shared/garden/", "Shared/Garden/Trips", "Shared", "Recipes", "Recipes/Trips"]) {
      const res = await accept(folder);
      expect([folder, res.status, res.body.error]).toEqual([folder, 409, "already_shared"]);
    }
    expect(await exists(b, "Shared/Garden/Trips")).toBe(false);
    // A folder whose name only starts alike is another one.
    expect((await accept("Shared/Garden trips")).status).toBe(201);
  });

  test("two invitations accepted at once into the same folder: only one gets it", async () => {
    const one = (await call(a, "POST", "/api/shares", { folder: "One", password: PASSWORD })).body.invitation;
    const two = (await call(a, "POST", "/api/shares", { folder: "Two", password: PASSWORD })).body.invitation;
    const results = await Promise.all([one, two].map((invitation) => call(b, "POST", "/api/shares/accept", { invitation, folder: "Same", password: PASSWORD })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await call(b, "GET", "/api/shares")).body.shares).toHaveLength(1);
    // The one refused was not used up.
    const refused = results[0]!.status === 409 ? one : two;
    expect((await call(b, "POST", "/api/shares/accept", { invitation: refused, folder: "Other", password: PASSWORD })).status).toBe(201);
  });

  test("sharing off: the routes the other side calls do not exist", async () => {
    await writeFile(join(a.dataDir, "config.yaml"), "sharing:\n  enabled: false\n");
    const res = await a.app.fetch(new Request("http://a.test/api/share/v1/state"), {});
    expect(res.status).toBe(404);
    expect((await call(a, "POST", "/api/shares", { folder: "Garden", password: PASSWORD })).body.error).toBe("sharing_off");
  });
});

describe("syncing", () => {
  beforeEach(async () => {
    await put(a, "Family/Garden/Plan.md", "# Plan\n\nRaised beds.\n");
    await put(a, "Family/Garden/Attachments/seed.png", new Uint8Array([1, 2, 3]));
    await put(b, "Shared/Anna garden/Ideas.md", "# Ideas\n");
    shareId = await share();
  });

  test("the first sync merges both folders, whatever each is called", async () => {
    await sync();
    expect(await read(b, "Shared/Anna garden/Plan.md")).toBe("# Plan\n\nRaised beds.\n");
    expect(await Bun.file(file(b, "Shared/Anna garden/Attachments/seed.png")).bytes()).toEqual(new Uint8Array([1, 2, 3]));
    expect(await read(a, "Family/Garden/Ideas.md")).toBe("# Ideas\n");
  });

  test("changes on either side go across, in history named after the instance that made them", async () => {
    await sync();
    await put(a, "Family/Garden/Plan.md", "# Plan\n\nRaised beds, three of them.\n");
    await put(b, "Shared/Anna garden/Ideas.md", "# Ideas\n\nA pond.\n");
    const report = await sync();
    expect(report.reached).toBe(true);
    expect(await read(b, "Shared/Anna garden/Plan.md")).toBe("# Plan\n\nRaised beds, three of them.\n");
    expect(await read(a, "Family/Garden/Ideas.md")).toBe("# Ideas\n\nA pond.\n");
    const versions = await readdir(join(a.dataDir, "history", "Family", "Garden", "Ideas.md"));
    expect(versions.some((v) => v.includes("Davide (sharing)"))).toBe(true);
  });

  test("a note changed on both sides is merged by lines", async () => {
    await put(a, "Family/Garden/Plan.md", "# Plan\n\nRaised beds.\n\n- Tomatoes\n- Beans\n");
    await sync();
    await put(a, "Family/Garden/Plan.md", "# Plan\n\nRaised beds, three.\n\n- Tomatoes\n- Beans\n");
    await put(b, "Shared/Anna garden/Plan.md", "# Plan\n\nRaised beds.\n\n- Tomatoes\n- Beans\n- Peas\n");
    await sync();
    const merged = "# Plan\n\nRaised beds, three.\n\n- Tomatoes\n- Beans\n- Peas\n";
    expect(await read(a, "Family/Garden/Plan.md")).toBe(merged);
    expect(await read(b, "Shared/Anna garden/Plan.md")).toBe(merged);
  });

  test("the same lines changed on both sides: the newer kept, the other as a conflict copy on both sides", async () => {
    await sync();
    await put(b, "Shared/Anna garden/Plan.md", "# Plan\n\nPots.\n");
    await Bun.sleep(20);
    await put(a, "Family/Garden/Plan.md", "# Plan\n\nRaised beds, four.\n");
    await sync();
    expect(await read(a, "Family/Garden/Plan.md")).toBe("# Plan\n\nRaised beds, four.\n");
    expect(await read(b, "Shared/Anna garden/Plan.md")).toBe("# Plan\n\nRaised beds, four.\n");
    const copies = (await readdir(file(a, "Family/Garden"))).filter((n) => n.startsWith("Plan (conflict, Davide, "));
    expect(copies.length).toBe(1);
    expect(await read(a, `Family/Garden/${copies[0]}`)).toBe("# Plan\n\nPots.\n");
    expect(await read(b, `Shared/Anna garden/${copies[0]}`)).toBe("# Plan\n\nPots.\n");
  });

  test("deletions go to the other side's bin; a note changed on one side and deleted on the other comes back", async () => {
    await sync();
    await rm(file(a, "Family/Garden/Ideas.md"));
    await sync();
    expect(await exists(b, "Shared/Anna garden/Ideas.md")).toBe(false);
    expect((await readdir(join(b.dataDir, "bin"))).length).toBe(1);
    await put(a, "Family/Garden/Plan.md", "# Plan\n\nChanged at Anna's.\n");
    await rm(file(b, "Shared/Anna garden/Plan.md"));
    await sync();
    expect(await read(b, "Shared/Anna garden/Plan.md")).toBe("# Plan\n\nChanged at Anna's.\n");
  });

  test("a rename on the other side is followed, even of a journal entry here", async () => {
    await put(a, "Trip/2026-12-01.md", "Snow.\n");
    shareId = await share("Trip", "Journal");
    await sync();
    await writeFile(join(b.dataDir, "config.yaml"), "sharing:\n  enabled: true\ninstance:\n  name: Davide\njournal:\n  folder: Journal\n");
    const { version } = (await call(b, "GET", "/api/note?path=Journal/2026-12-01")).body;
    // Not here, where it is an entry; on A's side it is an ordinary note.
    expect((await call(b, "POST", "/api/note/rename", { path: "Journal/2026-12-01", to: "Journal/Snow", base: version })).body.error).toBe("journal_entry");
    expect((await call(a, "POST", "/api/note/rename", { path: "Trip/2026-12-01", to: "Trip/Snow", base: version })).status).toBe(200);
    await sync();
    expect(await exists(b, "Journal/2026-12-01.md")).toBe(false);
    expect(await read(b, "Journal/Snow.md")).toBe("Snow.\n");
    // Followed as a rename: not a deletion, which would be in the bin, and a new note.
    expect(await stat(join(b.dataDir, "bin")).catch(() => null)).toBeNull();
  });

  test("a rename in Helium Notes is made on the other side, links rewritten there too", async () => {
    await put(a, "Family/Garden/Ideas list.md", "See [[Plan]].\n");
    await sync();
    const version = (await call(a, "GET", "/api/note?path=Family/Garden/Plan")).body?.version;
    const renamed = await call(a, "POST", "/api/note/rename", { path: "Family/Garden/Plan", to: "Family/Garden/Garden plan", base: version });
    expect(renamed.status).toBe(200);
    await sync();
    expect(await exists(b, "Shared/Anna garden/Plan.md")).toBe(false);
    expect(await read(b, "Shared/Anna garden/Garden plan.md")).toBe("# Plan\n\nRaised beds.\n");
    expect(await read(b, "Shared/Anna garden/Ideas list.md")).toBe("See [[Garden plan]].\n");
    // Nothing deleted: a rename, not a delete and a create.
    expect(await stat(join(b.dataDir, "bin")).catch(() => null)).toBeNull();
  });

  test("many deletions at once are held until allowed", async () => {
    for (let i = 0; i < MASS_DELETE.min + 2; i++) await put(a, `Family/Garden/Note ${i}.md`, `${i}\n`);
    await sync();
    await rm(file(a, "Family/Garden"), { recursive: true });
    await mkdir(file(a, "Family/Garden"));
    await sync();
    expect(await exists(b, "Shared/Anna garden/Note 0.md")).toBe(true);
    const listed = (await call(b, "GET", "/api/shares")).body.shares[0].links[0];
    expect(listed.state).toBe("held");
    // A, the side that does not run the syncs, sees it too, and can allow them.
    expect((await call(a, "GET", "/api/shares")).body.shares[0].links[0].peerState.state).toBe("held");
    expect((await call(a, "POST", `/api/shares/${shareId}/allow-deletions`)).status).toBe(200);
    await sync();
    expect(await exists(b, "Shared/Anna garden/Note 0.md")).toBe(false);
    expect((await call(b, "GET", "/api/shares")).body.shares[0].links[0].state).toBe("ok");
  });

  test("the other side unreachable: an error, and nothing lost once it is back", async () => {
    await sync();
    reachable.set("a.test", false);
    await put(b, "Shared/Anna garden/Ideas.md", "# Ideas\n\nOffline change.\n");
    const failed = await sync();
    expect(failed.reached).toBe(false);
    expect((await call(b, "GET", "/api/shares")).body.shares[0].links[0]).toMatchObject({ state: "error", detail: { code: "unreachable" } });
    reachable.set("a.test", true);
    await sync();
    expect(await read(a, "Family/Garden/Ideas.md")).toBe("# Ideas\n\nOffline change.\n");
  });

  test("stopping on one side ends it on the other; the folders stay", async () => {
    await sync();
    const stopped = await call(a, "DELETE", `/api/shares/${shareId}`);
    expect(stopped.body).toEqual({ ended: true, told: true });
    expect((await call(a, "GET", "/api/shares")).body.shares).toEqual([]);
    expect((await call(b, "GET", "/api/shares")).body.shares[0].links[0].state).toBe("ended");
    expect(await exists(a, "Family/Garden/Plan.md")).toBe(true);
    expect(await exists(b, "Shared/Anna garden/Plan.md")).toBe(true);
  });

  /** A call from the other side of a share, with its key. */
  const withKey = (side: Side, key: string, method: string, path: string, body?: string) =>
    side.app.fetch(new Request(`${side.url}/api/share/v1${path}`, { method, body, headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "If-None-Match": "*" }) } }), { ip: "192.0.2.1" });

  /** The key `side` calls the other side with. */
  function keyOf(side: Side): string {
    const store = new SharingStore(side.dataDir);
    try {
      return store.links()[0]!.tokenOut;
    } finally {
      store.close();
    }
  }

  test("once ended, the key opens nothing on the side that still lists the share", async () => {
    await sync();
    const key = keyOf(a);
    expect((await withKey(b, key, "GET", "/state")).status).toBe(200);
    await call(a, "DELETE", `/api/shares/${shareId}`);
    expect((await call(b, "GET", "/api/shares")).body.shares[0].links[0].state).toBe("ended");
    expect((await withKey(b, key, "GET", "/state")).status).toBe(401);
    expect((await withKey(b, key, "GET", "/files/Plan.md")).status).toBe(401);
    expect((await withKey(b, key, "PUT", "/files/Planted.md", "x")).status).toBe(401);
    expect(await exists(b, "Shared/Anna garden/Planted.md")).toBe(false);
  });

  test("reset-password ends every share at the other side's next call, and invitations; the folders stay", async () => {
    await sync();
    const invited = await call(a, "POST", "/api/shares", { folder: "Other", password: PASSWORD });
    expect(invited.status).toBe(201);
    const key = keyOf(b);
    // As the command does, from another process: nothing else asks this server anything.
    await new PasswordStore(passwordFile(a.dataDir)).remove();
    expect((await withKey(a, key, "GET", "/state")).status).toBe(404);
    const store = new SharingStore(a.dataDir);
    expect(store.shares()).toEqual([]);
    expect(store.links()).toEqual([]);
    store.close();
    // A new password does not bring them back, and the other side finds the share ended.
    await a.auth.completeSetup("another password");
    expect((await withKey(a, key, "GET", "/state")).status).toBe(401);
    expect((await call(b, "POST", "/api/shares/preview", { invitation: invited.body.invitation })).body.error).toBe("invalid_invitation");
    await sync();
    expect((await call(b, "GET", "/api/shares")).body.shares[0].links[0].state).toBe("ended");
    expect(await exists(a, "Family/Garden/Plan.md")).toBe(true);
    expect(await exists(b, "Shared/Anna garden/Plan.md")).toBe(true);
  });

  test("a link in the folder leading elsewhere in the notes is not followed for the other side", async () => {
    await sync();
    const key = keyOf(b);
    await put(a, "Private/Diary.md", "secret");
    await put(a, "Private/Photo.png", "secret");
    await symlink("../../Private", file(a, "Family/Garden/Link"));
    await symlink("../../Private/Diary.md", file(a, "Family/Garden/Alias.md"));
    for (const path of ["/files/Link/Diary.md", "/files/link/diary.md", "/files/Link/Photo.png", "/files/Alias.md"]) {
      expect((await withKey(a, key, "GET", path)).status).toBe(404);
    }
    expect((await withKey(a, key, "PUT", "/files/Link/New.md", "x")).status).toBe(400);
    expect((await withKey(a, key, "PUT", "/files/link/New.png", "x")).status).toBe(400);
    expect((await readdir(file(a, "Private"))).sort()).toEqual(["Diary.md", "Photo.png"]);
    const rename = (from: string, to: string) =>
      a.app.fetch(new Request(`${a.url}/api/share/v1/rename`, { method: "POST", body: JSON.stringify({ kind: "note", from, to }), headers: { Authorization: `Bearer ${key}` } }), { ip: "192.0.2.1" });
    expect((await rename("Link/Diary.md", "Taken.md")).status).toBe(400);
    expect((await rename("Plan.md", "Link/Plan.md")).status).toBe(400);
    const removed = await a.app.fetch(new Request(`${a.url}/api/share/v1/files/Link/Photo.png`, { method: "DELETE", headers: { Authorization: `Bearer ${key}`, "If-Match": '"x"' } }), { ip: "192.0.2.1" });
    expect(removed.status).toBe(400);
    // The user, on this side, still reads through it.
    expect((await call(a, "GET", "/api/note?path=Family/Garden/Link/Diary")).body.content).toBe("secret");
    await sync();
    expect(await exists(b, "Shared/Anna garden/Plan.md")).toBe(true);
  });

  test("changing the password keeps the shares", async () => {
    await sync();
    const key = keyOf(b);
    expect((await call(a, "POST", "/api/auth/password", { current: PASSWORD, password: "another password" })).status).toBe(200);
    expect((await withKey(a, key, "GET", "/state")).status).toBe(200);
  });

  test("the shared folder stays when its last note goes", async () => {
    await sync();
    const notes = ["Plan", "Ideas"];
    for (const n of notes) {
      const version = (await call(a, "GET", `/api/note?path=Family/Garden/${n}`)).body.version;
      expect((await call(a, "DELETE", `/api/note?path=Family/Garden/${n}`, { base: version })).status).toBe(200);
    }
    await rm(file(a, "Family/Garden/Attachments"), { recursive: true });
    expect(await exists(a, "Family/Garden")).toBe(true);
  });
});

test("conflict copies are named after the side whose text they hold, numbered when taken", () => {
  const taken = new Set(["garden/plan (conflict, anna, 2026-12-21).md"]);
  expect(conflictPath("Garden/Plan.md", "Anna", "2026-12-21", taken)).toBe("Garden/Plan (conflict, Anna, 2026-12-21) 2.md");
  expect(conflictPath("seed.png", "A/B: C", "2026-12-21", new Set())).toBe("seed (conflict, AB C, 2026-12-21).png");
});
