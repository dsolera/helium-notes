/**
 * The REST API (Requirements: 43; decisions.md, "REST API"): `/api/v1`, for scripts, phone
 * shortcuts and anything that cannot speak MCP. Off unless `rest.enabled` (config.yaml); every
 * request needs a token made for it (requireToken), and a read-only token can only `GET`. A thin
 * front end on the same core as the app and MCP (note-store.ts, with its one write queue) and the
 * same public shapes (public-types.ts). Documented, with examples, in docs/api.md; `v1` only grows.
 *
 * Paths are URL segments, each decoded alone: `/api/v1/notes/Projects/Garden%20plan`. Changing,
 * moving or deleting a note needs `If-Match` with its version (its `ETag`): 428 without, 409 when
 * stale; creating one needs `If-None-Match: *`. Errors are `{"error": "<code>", …}`.
 */
import { Hono, type Context } from "hono";
import { createParser, extractNote } from "../shared/markdown-parse";
import { defaultNoteName, localDate } from "../shared/values";
import { isNoteName } from "./attachments";
import type { Auth } from "./auth/auth";
import type { AuthEnv } from "./auth/routes";
import { requireToken } from "./auth/token-routes";
import type { TokenInfo } from "./auth/tokens";
import { tokenSource } from "./history";
import type { Failure, NoteStore } from "./note-store";
import { FILE_HEADERS } from "./notes";
import { backlinks, iso, noteSummary, searchAnswer, splitPath, tags } from "./public-types";
import { NAME_CHARACTERS } from "../shared/links";
import { validNotePath } from "./rename";
import { readIgnoreTest, readSettings } from "./settings";
import { fillTemplate, readDefaultTemplate, readTemplate, templateFolder } from "./templates";
import { parseSort } from "../shared/query";

type Env = AuthEnv & { Variables: { token: TokenInfo } };
type C = Context<Env>;

const BASE = "/api/v1";
const DEFAULT_SEARCH_LIMIT = 30;

/** The status of each error code the API answers. */
const STATUS: Record<string, 400 | 403 | 404 | 409 | 413 | 428 | 507> = {
  invalid_request: 400,
  invalid_path: 400,
  note_file: 400,
  upload_failed: 400,
  forbidden_scope: 403,
  home: 403,
  journal_entry: 403,
  not_found: 404,
  exists: 409,
  conflict: 409,
  in_use: 409,
  journal_off: 409,
  too_large: 413,
  storage_full: 507,
  precondition_required: 428,
};

function fail(c: C, error: string, extra: object = {}) {
  return c.json({ error, ...extra }, STATUS[error] ?? 400);
}

/** A refusal from the store, with what came with it; the store's `invalid_name`, `name_characters` and `folder_characters` are an `invalid_path` here. */
function refuse(c: C, failure: Failure<string, object>) {
  const { ok: _, error, ...extra } = failure;
  if (error === "name_characters") return fail(c, "invalid_path", { message: `A note's name cannot contain any of ${NAME_CHARACTERS}` });
  if (error === "folder_characters") return fail(c, "invalid_path", { message: `A new folder's name cannot contain any of ${NAME_CHARACTERS}` });
  return fail(c, error === "invalid_name" ? "invalid_path" : error, extra);
}

/** A path as URL segments, each encoded alone. */
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
const etag = (version: string) => `"${version}"`;

/** The version in `If-Match`, without quotes or `W/`; null without one (or with `*`, which is no version). */
function ifMatch(c: C): string | null {
  const value = c.req.header("if-match")?.trim();
  if (!value || value === "*") return null;
  return value.replace(/^W\//, "").replace(/^"(.*)"$/, "$1");
}

/**
 * The path after `prefix` in the request's URL, each segment decoded alone, or null when refused:
 * an empty, `.` or `..` segment, one holding `/`, `\` or NUL once decoded, one starting with a dot
 * or matching `ignore` (config.yaml). The store checks again where it writes (no symbolic links
 * out of the notes folder).
 */
async function pathAfter(c: C, store: NoteStore, prefix: string): Promise<string | null> {
  const raw = new URL(c.req.url).pathname;
  if (!raw.startsWith(prefix)) return null;
  const segments: string[] = [];
  for (const part of raw.slice(prefix.length).split("/")) {
    let segment: string;
    try {
      segment = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!segment || segment.startsWith(".") || /[/\\\0]/.test(segment)) return null;
    segments.push(segment);
  }
  if (!segments.length) return null;
  const ignored = await readIgnoreTest(store.dataDir);
  return segments.some(ignored) ? null : segments.join("/");
}

/** A note's Markdown from the body: JSON `{content}`, or the raw text (`text/markdown`, `text/plain`). */
async function bodyContent(c: C): Promise<string | null> {
  const type = c.req.header("content-type") ?? "";
  if (/^application\/json/i.test(type)) {
    const body = (await c.req.json().catch(() => null)) as { content?: unknown } | null;
    return body && typeof body.content === "string" ? body.content : null;
  }
  if (!type || /^text\//i.test(type)) return c.req.text();
  return null;
}

/** A JSON object from the body, or null. */
async function bodyJson(c: C): Promise<Record<string, unknown> | null> {
  const body = await c.req.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

export function restRoutes(dataDir: string, auth: Auth, store: NoteStore) {
  const r = new Hono<Env>();
  const md = createParser();

  r.use("/v1", requireToken(dataDir, auth, "rest"));
  r.use("/v1/*", requireToken(dataDir, auth, "rest"));
  // A read-only token reads: GET (and HEAD) only.
  r.use("/v1/*", async (c, next) => {
    const reading = c.req.method === "GET" || c.req.method === "HEAD";
    if (!reading && c.var.token.scope !== "write") return fail(c, "forbidden_scope");
    return next();
  });

  // --- Notes ----------------------------------------------------------------------------------

  /** `GET /notes?folder=`: every note, or those in a folder and below. */
  r.get("/v1/notes", async (c) => {
    const folder = (c.req.query("folder") ?? "").trim().replace(/^\/+|\/+$/g, "").toLowerCase();
    const { notes } = await store.list();
    const found = folder ? notes.filter((n) => n.path.toLowerCase().startsWith(folder + "/")) : notes;
    return c.json({ notes: found.map((n) => noteSummary(n.path, n.mtime)) });
  });

  /** `GET /notes/{path}`: one note as JSON, or its Markdown alone with `Accept: text/markdown`. */
  r.get("/v1/notes/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/notes/`);
    if (!path) return fail(c, "invalid_path");
    const note = await store.read(await store.match(path));
    if (!note.ok) return fail(c, "not_found");
    c.header("ETag", etag(note.version));
    c.header("Cache-Control", "no-store");
    if (/text\/markdown/i.test(c.req.header("accept") ?? "")) {
      return c.body(note.content, 200, { "Content-Type": "text/markdown; charset=utf-8" });
    }
    const noteTags = [...new Set(extractNote(md, note.content, note.path).tags.map((t) => t.tag.toLowerCase()))].sort();
    return c.json({
      path: note.path,
      ...splitPath(note.path),
      content: note.content,
      version: note.version,
      modified: iso(note.modified),
      tags: noteTags,
    });
  });

  /**
   * `PUT /notes/{path}`: creates the note with `If-None-Match: *` (201, `Location`; 409 `exists`
   * when one is there), or replaces it with `If-Match: <version>` (409 `conflict` with the note as
   * it is now when it changed since). Body: JSON `{content}` or the raw Markdown.
   */
  r.put("/v1/notes/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/notes/`);
    if (!path || !validNotePath(path)) return fail(c, "invalid_path");
    const creating = c.req.header("if-none-match")?.trim() === "*";
    const version = ifMatch(c);
    if (creating === (version !== null)) return fail(c, "precondition_required", { message: "Send If-None-Match: * to create, or If-Match: <version> to replace" });
    const content = await bodyContent(c);
    if (content === null) return fail(c, "invalid_request", { message: "Send the Markdown as text/markdown, or JSON {content}" });
    const saved = await store.save(creating ? path : await store.match(path), content, creating ? null : version, undefined, tokenSource(c.var.token, "REST"));
    if (!saved.ok) {
      if (saved.error !== "conflict") return refuse(c, saved);
      if (creating) return fail(c, "exists", { path: saved.path });
      if (saved.version === null) return fail(c, "not_found");
      return fail(c, "conflict", { version: saved.version, content: saved.content });
    }
    c.header("ETag", etag(saved.version));
    if (creating) c.header("Location", `${BASE}/notes/${encodePath(saved.path)}`);
    return c.json({ path: saved.path, version: saved.version, modified: iso(saved.modified) }, creating ? 201 : 200);
  });

  /**
   * `POST /notes`: quick capture. `{content?, folder?, name?, template?}` (or the raw Markdown as
   * the content): a new note named by the date and time unless named (a number added when the
   * name is taken), from the template (Default when none is given), the content after it.
   * Without `folder`, in the folder the template names, if any (`""` is the top one).
   */
  r.post("/v1/notes", async (c) => {
    const type = c.req.header("content-type") ?? "";
    const body = /^application\/json/i.test(type) ? await bodyJson(c) : { content: await c.req.text() };
    if (!body) return fail(c, "invalid_request");
    const { content = "", folder, name, template } = body as Record<string, unknown>;
    if (typeof content !== "string" || (folder !== undefined && typeof folder !== "string") || (name !== undefined && typeof name !== "string") || (template !== undefined && typeof template !== "string")) {
      return fail(c, "invalid_request");
    }
    const now = new Date();
    const base = (name ?? "").trim() || defaultNoteName(now);
    if (base.includes("/")) return fail(c, "invalid_path");
    const text = template !== undefined ? await readTemplate(dataDir, template) : await readDefaultTemplate(dataDir);
    if (text === null) return fail(c, "not_found", { message: `No template named "${template}"` });
    const dir = folder !== undefined ? folder.trim().replace(/^\/+|\/+$/g, "") : (templateFolder(text, now) ?? "");
    if (!validNotePath(dir ? `${dir}/${base}` : base)) return fail(c, "invalid_path");
    for (let n = 1; n < 1000; n++) {
      const title = n === 1 ? base : `${base} ${n}`;
      const start = fillTemplate(text, { title, now });
      const full = !content ? start : !start ? content : start.endsWith("\n") ? start + content : `${start}\n${content}`;
      const saved = await store.save(dir ? `${dir}/${title}` : title, full.endsWith("\n") || !full ? full : `${full}\n`, null, undefined, tokenSource(c.var.token, "REST"));
      if (saved.ok) {
        c.header("ETag", etag(saved.version));
        c.header("Location", `${BASE}/notes/${encodePath(saved.path)}`);
        return c.json({ path: saved.path, version: saved.version, modified: iso(saved.modified) }, 201);
      }
      if (saved.error !== "conflict") return refuse(c, saved);
    }
    return fail(c, "exists");
  });

  /**
   * `PATCH /notes/{path}`: renames or moves the note, `{path: "new/path", moveAttachments?}` with
   * `If-Match`; links rewritten as in the app. `moveAttachments` moves the files only it uses.
   */
  r.patch("/v1/notes/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/notes/`);
    if (!path) return fail(c, "invalid_path");
    const version = ifMatch(c);
    if (version === null) return fail(c, "precondition_required", { message: "Send If-Match: <version>" });
    const body = await bodyJson(c);
    if (!body || typeof body.path !== "string" || (body.moveAttachments !== undefined && typeof body.moveAttachments !== "boolean")) {
      return fail(c, "invalid_request", { message: 'Send JSON {"path": "new/path"}' });
    }
    const to = body.path.trim().replace(/^\/+/, "").replace(/\.md$/i, "");
    const from = await store.match(path);
    const own = body.moveAttachments ? (await store.attachments(from)).files.filter((f) => f.usedIn.length === 1).map((f) => f.path) : [];
    const renamed = await store.rename(from, to, version, own, tokenSource(c.var.token, "REST"));
    if (!renamed.ok) {
      if (renamed.error === "conflict") return renamed.version === null ? fail(c, "not_found") : fail(c, "conflict", { version: renamed.version, content: renamed.content });
      return refuse(c, renamed);
    }
    c.header("ETag", etag(renamed.version));
    c.header("Location", `${BASE}/notes/${encodePath(renamed.path)}`);
    return c.json({ path: renamed.path, version: renamed.version, linksUpdatedIn: renamed.updated, attachmentsMoved: renamed.moved });
  });

  /** `DELETE /notes/{path}` with `If-Match`; `?attachments=delete-unused` also deletes the files only it used. */
  r.delete("/v1/notes/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/notes/`);
    if (!path) return fail(c, "invalid_path");
    const version = ifMatch(c);
    if (version === null) return fail(c, "precondition_required", { message: "Send If-Match: <version>" });
    const real = await store.match(path);
    const own = c.req.query("attachments") === "delete-unused" ? (await store.attachments(real)).files.filter((f) => f.usedIn.length === 1).map((f) => f.path) : [];
    const deleted = await store.delete(real, version, own, tokenSource(c.var.token, "REST"));
    if (!deleted.ok) {
      if (deleted.error === "conflict") return fail(c, "conflict", { version: deleted.version, content: deleted.content });
      return refuse(c, deleted);
    }
    return c.body(null, 204);
  });

  /** `POST /append/{path}`: adds the body on a line of its own at the end, creating the note when missing. */
  r.post("/v1/append/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/append/`);
    if (!path || !validNotePath(path)) return fail(c, "invalid_path");
    const text = await bodyContent(c);
    if (text === null || !text) return fail(c, "invalid_request", { message: "Send the Markdown to add as text/markdown, or JSON {content}" });
    const added = await store.append(await store.match(path), text, async () => "", tokenSource(c.var.token, "REST"));
    if (!added.ok) return refuse(c, added);
    c.header("ETag", etag(added.version));
    return c.json({ path: added.path, version: added.version, modified: iso(added.modified), created: added.created }, added.created ? 201 : 200);
  });

  /** `POST /journal/today`: adds the body to today's journal entry, creating it from the journal template. */
  r.post("/v1/journal/today", async (c) => {
    const today = await store.journalToday();
    if (!today) return fail(c, "journal_off");
    const text = await bodyContent(c);
    if (text === null || !text) return fail(c, "invalid_request", { message: "Send the Markdown to add as text/markdown, or JSON {content}" });
    const added = await store.append(today.path, text, today.initial, tokenSource(c.var.token, "REST"));
    if (!added.ok) return refuse(c, added);
    c.header("ETag", etag(added.version));
    return c.json({ path: added.path, version: added.version, modified: iso(added.modified), created: added.created }, added.created ? 201 : 200);
  });

  /** `GET /journal`: the journal folder (null while it is off) and today's date, the server's. */
  r.get("/v1/journal", async (c) => c.json({ folder: (await readSettings(dataDir)).journalFolder, today: localDate(new Date()) }));

  /** `GET /backlinks/{path}`: the notes linking to it, with the line of each first link. */
  r.get("/v1/backlinks/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/backlinks/`);
    if (!path) return fail(c, "invalid_path");
    const real = await store.match(path);
    if ((await store.version(real)) === null) return fail(c, "not_found");
    return c.json({ path: real, backlinks: backlinks(store.backlinks(real)), indexing: store.indexing });
  });

  // --- Files (attachments) ----------------------------------------------------------------------

  /** `GET /files?folder=&unused=1`: every file that is not a note, with its size and the notes using it. */
  r.get("/v1/files", async (c) => {
    const folder = (c.req.query("folder") ?? "").trim().replace(/^\/+|\/+$/g, "").toLowerCase();
    const unused = c.req.query("unused") === "1";
    const files = (await store.attachments()).files
      .filter((f) => !folder || f.path.toLowerCase().startsWith(folder + "/"))
      .filter((f) => !unused || !f.usedIn.length)
      .map((f) => ({ path: f.path, name: f.name, folder: f.folder, size: f.size, modified: iso(f.modified), usedIn: f.usedIn.map((u) => u.path) }));
    return c.json({ files });
  });

  /** `GET /files/{path}`: the file's bytes, sandboxed as the app serves them. */
  r.get("/v1/files/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/files/`);
    if (!path) return fail(c, "invalid_path");
    const file = isNoteName(path) ? null : await store.file(path);
    if (!file) return fail(c, "not_found");
    const f = Bun.file(file);
    return new Response(f, {
      headers: {
        ...FILE_HEADERS,
        "Content-Type": f.type,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(path.slice(path.lastIndexOf("/") + 1))}`,
        "Last-Modified": new Date(f.lastModified).toUTCString(),
      },
    });
  });

  /** `PUT /files/{path}`: uploads the raw body, streamed; a taken name is refused, never overwritten. */
  r.put("/v1/files/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/files/`);
    if (!path) return fail(c, "invalid_path");
    const put = await store.putFile(path, c.req.raw.body, Number(c.req.header("content-length") ?? 0));
    if (!put.ok) return refuse(c, put);
    c.header("Location", `${BASE}/files/${encodePath(put.path)}`);
    return c.json({ path: put.path }, 201);
  });

  /** `PATCH /files/{path}`: renames or moves it, `{path: "new/path.ext"}`; links to it rewritten in every note. */
  r.patch("/v1/files/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/files/`);
    if (!path) return fail(c, "invalid_path");
    const body = await bodyJson(c);
    if (!body || typeof body.path !== "string") return fail(c, "invalid_request", { message: 'Send JSON {"path": "new/path.ext"}' });
    const renamed = await store.renameAttachment(path, body.path.trim().replace(/^\/+/, ""), tokenSource(c.var.token, "REST"));
    if (!renamed.ok) return refuse(c, renamed);
    c.header("Location", `${BASE}/files/${encodePath(renamed.path)}`);
    return c.json({ path: renamed.path, linksUpdatedIn: renamed.updated });
  });

  /** `DELETE /files/{path}`: deletes it and the folders left empty; `?ifUnused=1` refuses one a note uses. */
  r.delete("/v1/files/*", async (c) => {
    const path = await pathAfter(c, store, `${BASE}/files/`);
    if (!path) return fail(c, "invalid_path");
    if (c.req.query("ifUnused") === "1") {
      const used = (await store.attachments()).files.find((f) => f.path === path)?.usedIn ?? [];
      if (used.length) return fail(c, "in_use", { usedIn: used.map((u) => u.path) });
    }
    const deleted = await store.deleteAttachment(path, tokenSource(c.var.token, "REST"));
    if (!deleted.ok) return refuse(c, deleted);
    return c.body(null, 204);
  });

  // --- Search and tags ----------------------------------------------------------------------------

  /** `GET /search?q=&limit=&sort=&kind=`: the full query syntax; `kind` any of notes,tasks,files. */
  r.get("/v1/search", async (c) => {
    const q = (c.req.query("q") ?? "").slice(0, 500);
    if (!q.trim()) return fail(c, "invalid_request", { message: "Give a search in q" });
    const sortText = c.req.query("sort");
    const sort = sortText === undefined ? "relevance" : parseSort(sortText);
    if (!sort) return fail(c, "invalid_request", { message: "sort is relevance, name or modified" });
    const kinds = (c.req.query("kind") ?? "notes,tasks,files").split(",").map((k) => k.trim());
    if (!kinds.every((k) => ["notes", "tasks", "files"].includes(k))) return fail(c, "invalid_request", { message: "kind is any of notes, tasks, files" });
    const found = await store.search(q, Number.parseInt(c.req.query("limit") ?? "", 10) || DEFAULT_SEARCH_LIMIT, sort);
    if (!found.ok) return fail(c, "invalid_request", { message: "A search finds notes or tasks, not both (is:note OR is:open)" });
    const answer = searchAnswer(found, store.indexing);
    return c.json({
      ...(kinds.includes("notes") ? { notes: answer.notes } : {}),
      ...(kinds.includes("tasks") ? { tasks: answer.tasks } : {}),
      ...(kinds.includes("files") ? { files: answer.files } : {}),
      more: answer.more,
      indexing: answer.indexing,
    });
  });

  /** `GET /tags`: every tag with its number of notes. */
  r.get("/v1/tags", (c) => c.json({ tags: tags(store.tags()), indexing: store.indexing }));

  // Anything else under /api/v1, once the token is checked.
  r.all("/v1", (c) => fail(c, "not_found"));
  r.all("/v1/*", (c) => fail(c, "not_found"));

  return r;
}
