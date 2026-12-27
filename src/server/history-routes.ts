/**
 * The app's routes for a note's history and the bin (Requirements: 47), on the core
 * (note-store.ts). Mounted under /api, behind the session check.
 */
import { Hono } from "hono";
import { requester, type AuthEnv } from "./auth/routes";
import type { Version } from "./history";
import type { ClashChoice, NoteStore } from "./note-store";
import { changeCount } from "../shared/line-diff";
import { FILE_HEADERS, sourceOf } from "./notes";

const NO_STORE = { "Cache-Control": "no-store" };

/** Each version with the lines it added and removed, from the version before it (the oldest from nothing). */
async function withChanges(versions: Version[], read: (id: string) => Promise<string | null>) {
  const texts = await Promise.all(versions.map((v) => read(v.id)));
  return versions.map((v, i) => ({ ...v, ...changeCount(texts[i + 1] ?? "", texts[i] ?? "") }));
}

export function historyRoutes(store: NoteStore) {
  const r = new Hono<AuthEnv>();

  /**
   * `GET /api/history?path=…`: the note's earlier versions, newest first: `{versions: [{id, time,
   * source, size, added, removed}], maxAgeMs}`, with the lines each added and removed, and how
   * long versions are kept (`history.max-age`), for the page to say.
   */
  r.get("/history", async (c) => {
    const path = c.req.query("path") ?? "";
    const versions = await withChanges(await store.versions(path), (id) => store.readVersion(path, id));
    return c.json({ versions, maxAgeMs: await store.historyMaxAgeMs() }, 200, NO_STORE);
  });

  /** `GET /api/history/version?path=…&id=…`: one version, `{content}`; 404 when there is none. */
  r.get("/history/version", async (c) => {
    const content = await store.readVersion(c.req.query("path") ?? "", c.req.query("id") ?? "");
    return content === null ? c.json({ error: "not_found" }, 404) : c.json({ content }, 200, NO_STORE);
  });

  /** `DELETE /api/history/version?path=…&id=…`: deletes one version for good. */
  r.delete("/history/version", async (c) => {
    const done = await store.deleteVersion(c.req.query("path") ?? "", c.req.query("id") ?? "", requester(c));
    return done.ok ? c.json({}) : c.json({ error: done.error }, 404);
  });

  /**
   * `GET /api/bin`: every delete, newest first (`entries`, each with its notes and files), the
   * histories with no note (`orphans`), and how long entries stay (`keepMs`).
   */
  r.get("/bin", async (c) => c.json(await store.binList(), 200, NO_STORE));

  /** `GET /api/bin/versions?id=…&path=…`: the versions of a note in the bin, newest first, as `/api/history`. */
  r.get("/bin/versions", async (c) => {
    const id = c.req.query("id") ?? "";
    const path = c.req.query("path") ?? "";
    return c.json({ versions: await withChanges(await store.binVersions(id, path), (v) => store.binReadVersion(id, path, v)) }, 200, NO_STORE);
  });

  /** `GET /api/bin/find?path=…`: where a deleted note is: `{id}` (a bin entry), `{orphan: true}`, or 404. */
  r.get("/bin/find", async (c) => {
    const found = await store.binFind(c.req.query("path") ?? "");
    return found ? c.json(found, 200, NO_STORE) : c.json({ error: "not_found" }, 404);
  });

  /** `GET /api/bin/version?id=…&path=…&version=…`: one version of a note in the bin, `{content}`. */
  r.get("/bin/version", async (c) => {
    const content = await store.binReadVersion(c.req.query("id") ?? "", c.req.query("path") ?? "", c.req.query("version") ?? "");
    return content === null ? c.json({ error: "not_found" }, 404) : c.json({ content }, 200, NO_STORE);
  });

  /** `GET /api/bin/file?id=…&path=…`: a file in the bin, sent as attachments are (thumbnails). */
  r.get("/bin/file", async (c) => {
    const path = c.req.query("path") ?? "";
    const file = await store.binFilePath(c.req.query("id") ?? "", path);
    if (!file) return c.json({ error: "not_found" }, 404);
    const f = Bun.file(file);
    const name = path.slice(path.lastIndexOf("/") + 1);
    return new Response(f, {
      headers: { ...FILE_HEADERS, "Content-Type": f.type, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}` },
    });
  });

  /**
   * `POST /api/bin/restore` with `{id, choices?, only?}` (NoteStore.restore): answers what was
   * restored where, and `warnings`; 409 `clash` with `clashes` when a path is taken and
   * `choices` (path → `keep` or `replace`) does not say what to do.
   */
  r.post("/bin/restore", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { id?: unknown; choices?: unknown; only?: unknown } | null;
    if (!body || typeof body.id !== "string") return c.json({ error: "invalid_request" }, 400);
    const choices: Record<string, ClashChoice> = Object.create(null); // Any path is a key, `__proto__` too.
    if (body.choices !== undefined) {
      if (!body.choices || typeof body.choices !== "object" || Array.isArray(body.choices)) return c.json({ error: "invalid_request" }, 400);
      for (const [path, choice] of Object.entries(body.choices)) {
        if (choice !== "keep" && choice !== "replace") return c.json({ error: "invalid_request" }, 400);
        choices[path] = choice;
      }
    }
    let only: string[] | undefined;
    if (body.only !== undefined) {
      if (!Array.isArray(body.only) || !body.only.every((p) => typeof p === "string")) return c.json({ error: "invalid_request" }, 400);
      only = body.only as string[];
    }
    const restored = await store.restore(body.id, choices, only, sourceOf(c));
    if (restored.ok) {
      const { ok: _, ...answer } = restored;
      return c.json(answer);
    }
    return restored.error === "clash" ? c.json({ error: "clash", clashes: restored.clashes }, 409) : c.json({ error: restored.error }, 404);
  });

  /** `DELETE /api/bin?id=…`: deletes a bin entry for good. */
  r.delete("/bin", async (c) => {
    const done = await store.binDelete(c.req.query("id") ?? "", requester(c));
    return done.ok ? c.json({}) : c.json({ error: done.error }, 404);
  });

  /** `POST /api/bin/orphan/restore` with `{path}`: a note removed outside Helium Notes written back from its history. */
  r.post("/bin/orphan/restore", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { path?: unknown } | null;
    if (!body || typeof body.path !== "string") return c.json({ error: "invalid_request" }, 400);
    const restored = await store.restoreOrphan(body.path, sourceOf(c));
    if (restored.ok) return c.json({ path: restored.path, version: restored.version });
    return c.json({ error: restored.error }, restored.error === "exists" ? 409 : restored.error === "invalid_path" ? 400 : 404);
  });

  /** `DELETE /api/bin/orphan?path=…`: the history of a note removed outside Helium Notes, deleted for good. */
  r.delete("/bin/orphan", async (c) => {
    const done = await store.deleteOrphan(c.req.query("path") ?? "", requester(c));
    return done.ok ? c.json({}) : c.json({ error: done.error }, done.error === "exists" ? 409 : 404);
  });

  return r;
}
