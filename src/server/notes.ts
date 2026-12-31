import { Hono } from "hono";
import type { Context } from "hono";
import { realpath, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { requester, type AuthEnv } from "./auth/routes";
import { describeDevice } from "./auth/device";
import { appSource, type Source } from "./history";
import { moveFile, noteVersion, writeAtomically } from "./note-files";
import type { Failure, ListChange, NoteStore } from "./note-store";
import { isListOpId } from "./list-op-log";
import {
  BLANK_TEMPLATE,
  builtInTemplate,
  fillTemplateAt,
  fixedNameLike,
  listTemplateItems,
  listTemplates,
  MAX_TEMPLATE_BYTES,
  readDefaultTemplate,
  readJournalTemplate,
  readTemplate,
  templateFile,
  TEMPLATES_DIR,
  validName,
  writableTemplateFile,
} from "./templates";
import { readSettings } from "./settings";
import { entryDate } from "../shared/journal";
import { localDate } from "../shared/values";
import { readListOp } from "../shared/checklist";

/** A note in the listing. `path` is relative to the notes folder, with `/` and without `.md`. */
export interface NoteEntry {
  path: string;
  modified: number;
}

/** Who changes notes through this request: the device (`edit`: the editor whose saves make one version). */
export function sourceOf(c: Context<AuthEnv>, edit?: unknown): Source {
  return appSource(c.get("session"), describeDevice, typeof edit === "string" && edit.length <= 64 ? edit : undefined);
}

/** A list of paths sent by the client: missing is none, anything but strings is refused (null). */
function stringList(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000 || !value.every((v) => typeof v === "string")) return null;
  return [...new Set(value as string[])];
}

/**
 * Sent with every attachment: the browser must not guess another type, and a file opened on
 * its own (an HTML page or an SVG among the attachments) cannot run scripts or load anything.
 */
export const FILE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'",
  "Cache-Control": "private, no-cache",
};

/** The status each of the store's refusals answers with. */
const STATUS: Record<string, 400 | 403 | 404 | 409 | 413 | 507> = {
  invalid_request: 400,
  invalid_path: 400,
  invalid_name: 400,
  name_characters: 400,
  folder_characters: 400,
  note_file: 400,
  upload_failed: 400,
  home: 403,
  journal_entry: 403,
  not_found: 404,
  conflict: 409,
  exists: 409,
  too_large: 413,
  storage_full: 507,
};

/** A refusal from the store as JSON: `{error, …what comes with it}`, with its status. */
function refuse(c: Context<AuthEnv>, failure: Failure<string, object>) {
  const { ok: _, ...body } = failure;
  return c.json(body, STATUS[failure.error] ?? 400);
}

/** A result from the store as JSON: what it holds, without `ok`. */
function answer<T extends { ok: true }>(c: Context<AuthEnv>, result: T, status: 200 | 201 = 200) {
  const { ok: _, ...body } = result;
  return c.json(body, status);
}

/** The most notes asked for at once (POST /api/notes/contents). */
export const MAX_CONTENTS_PATHS = 200;

/** The most list changes sent at once (POST /api/note/list with `ops`). */
const MAX_LIST_CHANGES = 500;

/** A list change sent by a client (`{block, head?, id?, op, …}`), checked; null when it is not one. */
function readListChange(body: unknown): ListChange | null {
  const op = readListOp(body);
  if (!op) return null;
  const b = body as Record<string, unknown>;
  const block = b.block;
  if (typeof block !== "number" || !Number.isSafeInteger(block) || block < 0) return null;
  if (b.id !== undefined && !isListOpId(b.id)) return null;
  if (b.head !== undefined && typeof b.head !== "string") return null;
  return { block, op, ...(b.id !== undefined ? { id: b.id as string } : {}), ...(b.head !== undefined ? { head: b.head as string } : {}) };
}

/**
 * Notes, attachments and templates, the app's own routes on the core (note-store.ts). Mounted
 * under /api, behind the session check. A saved note is indexed at once, so searching right
 * after saving finds it.
 */
export function notesRoutes(store: NoteStore, sharedFolders: () => Promise<string[]> = async () => []) {
  const { dataDir } = store;
  const r = new Hono<AuthEnv>();

  /**
   * `GET /api/notes`: every note, with when it changed, the path of every other file
   * (attachments), which view mode needs to resolve embeds (`![[file]]`), and the shared folders
   * there (Requirements: 55), suggested as folders even while empty.
   */
  r.get("/notes", async (c) => {
    const [{ notes, files }, folders] = await Promise.all([store.list(), sharedFolders()]);
    const entries: NoteEntry[] = notes.map((n) => ({ path: n.path, modified: n.mtime }));
    return c.json({ notes: entries, files: files.map((f) => f.path), folders });
  });

  /**
   * `POST /api/notes/contents` with `{paths}`: several notes at once (`{notes: [{path, content,
   * version, modified}]}`, those not there left out), for the app to keep every note on the
   * device (Requirements: 34). At most MAX_CONTENTS_PATHS paths a request.
   */
  r.post("/notes/contents", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { paths?: unknown } | null;
    const paths = body?.paths;
    if (!Array.isArray(paths) || paths.length > MAX_CONTENTS_PATHS || !paths.every((p) => typeof p === "string")) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const notes = [];
    for (const path of paths as string[]) {
      const note = await store.read(path);
      if (note.ok) notes.push({ path: note.path, content: note.content, version: note.version, modified: note.modified });
    }
    return c.json({ notes }, 200, { "Cache-Control": "no-store" });
  });

  /**
   * `GET /api/templates`: the templates' names, for the New note dialog, and `items`, for the
   * Templates page: Default and Journal first, with or without their file (templates.ts). With
   * `content=1`, also `contents`: each template's text, unfilled, and the text a note starts as
   * by default (`default`), as a journal entry (`journal`) and from Blank (`blank`), which the app
   * keeps to create notes offline (Requirements: 34).
   */
  r.get("/templates", async (c) => {
    const templates = await listTemplates(dataDir);
    const body: Record<string, unknown> = { templates, items: await listTemplateItems(dataDir) };
    if (c.req.query("content") === "1") {
      const texts: Record<string, string> = {};
      for (const name of templates) {
        const text = await readTemplate(dataDir, name);
        if (text !== null) texts[name] = text;
      }
      body.contents = { templates: texts, default: await readDefaultTemplate(dataDir), journal: await readJournalTemplate(dataDir), blank: BLANK_TEMPLATE };
    }
    return c.json(body, 200, { "Cache-Control": "no-store" });
  });

  /**
   * Whether `name` can be a new template's name, or why not: refused outright (`invalid_name`),
   * Default or Journal in another case (`reserved`), or the name of another template, ignoring
   * case (`taken`). `except` is the template being renamed: its own name in another case is fine.
   */
  async function newTemplateName(name: string, except?: string): Promise<"invalid_name" | "reserved" | "taken" | null> {
    if (!validName(name)) return "invalid_name";
    const fixed = fixedNameLike(name);
    if (fixed && fixed !== name) return "reserved";
    const lower = name.toLowerCase();
    const names = await listTemplates(dataDir);
    if (names.some((n) => n.toLowerCase() === lower && n !== except)) return "taken";
    // Anything else under that name (a folder, a file with an odd name): not a template's place.
    if (name !== except && (await stat(join(dataDir, TEMPLATES_DIR, name + ".md")).catch(() => null))) return "taken";
    return null;
  }

  /**
   * `GET /api/template/source?name=…`: a template as written, its placeholders not filled, for the
   * Templates page: `{content, version, builtIn}`. `version` is null when there is no file (Default
   * or Journal, then their built-in text); `builtIn` is the text Reset puts back (null for others).
   */
  r.get("/template/source", async (c) => {
    const name = c.req.query("name") ?? "";
    const builtIn = builtInTemplate(name);
    const text = await readTemplate(dataDir, name);
    if (text === null && builtIn === null) return c.json({ error: "not_found" }, 404);
    return c.json({ content: text ?? builtIn, version: text === null ? null : noteVersion(text), builtIn }, 200, {
      "Cache-Control": "no-store",
    });
  });

  /**
   * Saves a template: `PUT /api/template/source?name=…` with `{content, base}`, as a note is saved
   * (`PUT /api/note`). `base` null creates it, refused when the name is taken (in any case). A
   * file changed since `base` is never overwritten: 409 with the current version and content.
   * Default and Journal without their file are created by a save with no base. In the notes'
   * write queue, as every change to templates (an import writes them too).
   */
  r.put("/template/source", async (c) => {
    const name = c.req.query("name") ?? "";
    const body = (await c.req.json().catch(() => null)) as { content?: unknown; base?: unknown } | null;
    if (!body || typeof body.content !== "string" || !(typeof body.base === "string" || body.base === null)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { content, base } = body as { content: string; base: string | null };
    if (Buffer.byteLength(content) > MAX_TEMPLATE_BYTES) return c.json({ error: "too_large" }, 413);
    if (!validName(name)) return c.json({ error: "invalid_name" }, 400);
    return store.queue.run(async () => {
      const existing = await templateFile(dataDir, name);
      if (!existing) {
        const refused = await newTemplateName(name);
        if (refused) return c.json({ error: refused }, refused === "taken" ? 409 : 400);
      }
      const current = existing ? await Bun.file(existing).text().catch(() => null) : null;
      const currentVersion = current === null ? null : noteVersion(current);
      if (currentVersion !== base) return c.json({ error: "conflict", version: currentVersion, content: current }, 409);
      const file = existing ?? (await writableTemplateFile(dataDir, name));
      if (!file) return c.json({ error: "invalid_name" }, 400);
      await writeAtomically(file, content);
      return c.json({ name, version: noteVersion(content) });
    });
  });

  /**
   * `POST /api/template/rename` with `{from, to}`. Default and Journal are never renamed (403),
   * and no template takes their names, or another template's, in any case. A change of case only
   * is a rename too. A symbolic link is renamed itself, not the file it points to.
   */
  r.post("/template/rename", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { from?: unknown; to?: unknown } | null;
    if (!body || typeof body.from !== "string" || typeof body.to !== "string") return c.json({ error: "invalid_request" }, 400);
    const { from, to } = body as { from: string; to: string };
    if (fixedNameLike(from) === from) return c.json({ error: "fixed" }, 403);
    return store.queue.run(async () => {
      if (!(await templateFile(dataDir, from))) return c.json({ error: "not_found" }, 404);
      if (to === from) return c.json({ name: to });
      const refused = await newTemplateName(to, from);
      if (refused) return c.json({ error: refused }, refused === "taken" ? 409 : 400);
      const dir = await realpath(join(dataDir, TEMPLATES_DIR));
      await moveFile(join(dir, from + ".md"), join(dir, to + ".md"));
      return c.json({ name: to });
    });
  });

  /**
   * `DELETE /api/template?name=…` with `{base}`, the version deleted: refused (409) when the file
   * changed since. Default and Journal are never deleted (403): their Reset puts the built-in text
   * back instead. Notes made from a template keep what it gave them.
   */
  r.delete("/template", async (c) => {
    const name = c.req.query("name") ?? "";
    const body = (await c.req.json().catch(() => null)) as { base?: unknown } | null;
    if (!body || typeof body.base !== "string") return c.json({ error: "invalid_request" }, 400);
    const base = body.base;
    if (fixedNameLike(name) === name) return c.json({ error: "fixed" }, 403);
    return store.queue.run(async () => {
      if (!(await templateFile(dataDir, name))) return c.json({ error: "not_found" }, 404);
      const content = await Bun.file(join(dataDir, TEMPLATES_DIR, name + ".md")).text();
      if (noteVersion(content) !== base) return c.json({ error: "conflict", version: noteVersion(content), content }, 409);
      // The link itself, when it is one: never the file it points to.
      await rm(join(await realpath(join(dataDir, TEMPLATES_DIR)), name + ".md"));
      store.log(`Deleted for good: template ${name} (templates have no bin), ${requester(c)}`);
      return c.json({ name });
    });
  });

  /**
   * `GET /api/template?name=…&title=…`: the text a new note starts with, from that template, its
   * placeholders filled, and where the cursor goes in it (`cursor`: line and column from 0, null
   * when the template does not say). Without `name`, the default template (`Default.md`, or the built-in
   * blank one); with `blank=1`, the built-in blank one. With `path=…` instead of `name`, the
   * template for a note opened at that path: for a journal entry, the journal template
   * (`Journal.md`) with the entry's date; the default one otherwise. Nothing is written: the note
   * is created by saving it (`PUT /api/note` with no base, which refuses a note that exists).
   */
  r.get("/template", async (c) => {
    const name = c.req.query("name") ?? "";
    const path = c.req.query("path");
    const title = (c.req.query("title") ?? "").slice(0, 1000);
    const journalFolder = !name && path ? (await readSettings(dataDir)).journalFolder : null;
    const day = journalFolder && path ? entryDate(path, journalFolder) : null;
    const template = c.req.query("blank")
      ? BLANK_TEMPLATE
      : name
        ? await readTemplate(dataDir, name)
        : day
          ? await readJournalTemplate(dataDir)
          : await readDefaultTemplate(dataDir);
    if (template === null) return c.json({ error: "not_found" }, 404);
    return c.json(fillTemplateAt(template, { title, now: new Date(), day: day ?? undefined }), 200, {
      "Cache-Control": "no-store",
    });
  });

  /**
   * `GET /api/journal`: the journal folder (null when the journal is off) and today's date (the
   * server's, as `today` in searches), for Today, the journal calendar and an entry's previous
   * and next links (Requirements: 25–26). Today's entry is at `folder/today`, whether it exists or not.
   * Also `maps`, the address locations open in (config.yaml), which the app asks for at every
   * page with this: a setting the client needs, without a route of its own. So are `mapWidget`,
   * where a Map widget's images come from (null while maps are off, Requirements: 67), `externalImages`, when images of
   * other sites are loaded (`external-images`, Requirements: 69), `mermaid`,
   * whether ```mermaid blocks are drawn as diagrams (`mermaid.enabled`, Requirements: 46), and
   * `math`, whether math is typeset and calculations evaluated (`math.enabled`, Requirements: 48),
   * and `palette` and `font`, the app's colours and font (`appearance.*`, Requirements: 53), and
   * `language`, the interface's language, and `dates` and `numbers`, how they are shown (Requirements: 54).
   */
  r.get("/journal", async (c) => {
    const { journalFolder, mapsUrl, mapWidget, externalImages, mermaidEnabled, mathEnabled, palette, font, language, dates, numbers } = await readSettings(dataDir);
    return c.json({ folder: journalFolder, today: localDate(new Date()), maps: mapsUrl, mapWidget, externalImages, mermaid: mermaidEnabled, math: mathEnabled, palette, font, language, dates, numbers }, 200, {
      "Cache-Control": "no-store",
    });
  });

  /** One note, by path without `.md`: `GET /api/note?path=Projects/Garden plan`. */
  r.get("/note", async (c) => {
    const note = await store.read(c.req.query("path") ?? "");
    if (!note.ok) return refuse(c, note);
    const { ok: _, ...body } = note;
    return c.json(body, 200, { "Cache-Control": "no-store" });
  });

  /**
   * A note's version alone: `GET /api/note/version?path=…` answers `{version}`, or 404 when there
   * is no such note. An open note asks for it from time to time, to notice a change made
   * elsewhere without fetching the content (Requirements: 6).
   */
  r.get("/note/version", async (c) => {
    const path = c.req.query("path") ?? "";
    const version = await store.version(path);
    // Renamed or moved in Helium Notes: where it went, so an open editor follows it.
    if (version === null) {
      const renamed = await store.renamedTo(path);
      return c.json({ error: "not_found", ...(renamed ? { renamed } : {}) }, 404);
    }
    return c.json({ version }, 200, { "Cache-Control": "no-store" });
  });

  /**
   * Saves a note: `PUT /api/note?path=…` with `{content, base, modified?, edit?}` (NoteStore.save);
   * `edit` names the editor saving, whose saves within `history.interval` make one version.
   * `base` null creates a new note. 409 `conflict` with the current version, content and path
   * when the note changed since `base`, or exists already for a new note; and `renamed`, its path
   * now, when it is gone because Helium Notes renamed or moved it.
   */
  r.put("/note", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { content?: unknown; base?: unknown; modified?: unknown; edit?: unknown } | null;
    if (!body || typeof body.content !== "string" || !(typeof body.base === "string" || body.base === null)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const modified = typeof body.modified === "number" ? body.modified : undefined;
    const saved = await store.save(c.req.query("path") ?? "", body.content, body.base, modified, sourceOf(c, body.edit));
    return saved.ok ? answer(c, saved) : refuse(c, saved);
  });

  /**
   * Changes checklists in a note from view mode (Requirements: 49): `POST /api/note/list?path=…`
   * with one change, `{block, head?, id?, edit?, op, …}` (checklist.ts, ListOp: `add` with
   * `text`; `check`, `uncheck`, `remove` with `item` and `text`, the first two with `sub` and `subText` for
   * a box nested in the item; `edit` with those and `newText`;
   * `move`; `clear` and `reset` with `seen`; `restore` with `items`), or several in order,
   * `{edit?, ops: [{block, head?, id, op, …}, …]}`: the changes queued on a device (list-outbox.ts).
   * No version: each change is made on the note as it is (NoteStore.editLists); one with an `id`
   * made before is not made again. One change answers the note's content and version after it,
   * and `removed` (for Undo), `existing`, `gone` or `duplicate`; several answer the note and
   * `results`, each change's `id` and `status` (`applied`, `duplicate`, `gone`, `not_found`).
   * 404 without such a note (or, for one change, checklist).
   */
  r.post("/note/list", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (Array.isArray(body?.ops)) {
      const changes = body.ops.length > 0 && body.ops.length <= MAX_LIST_CHANGES ? body.ops.map(readListChange) : [null];
      if (changes.some((ch) => !ch || ch.id === undefined)) return c.json({ error: "invalid_request" }, 400);
      const edited = await store.editLists(c.req.query("path") ?? "", changes as ListChange[], sourceOf(c, body.edit));
      return edited.ok ? answer(c, edited) : refuse(c, edited);
    }
    const change = readListChange(body);
    if (!change) return c.json({ error: "invalid_request" }, 400);
    const changed = await store.editList(c.req.query("path") ?? "", change.block, change.op, sourceOf(c, body?.edit), { id: change.id, head: change.head });
    return changed.ok ? answer(c, changed) : refuse(c, changed);
  });

  /**
   * Renames or moves a note (Requirements: 15): `POST /api/note/rename` with `{path, to, base,
   * attachments?}` (NoteStore.rename). Answers the new path and version, the notes whose links
   * were updated and the attachments moved along; 409 when the note changed since `base`, or
   * `to` is taken; 403 for Home, and for a journal entry while the journal is on.
   */
  r.post("/note/rename", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { path?: unknown; to?: unknown; base?: unknown; attachments?: unknown } | null;
    if (!body || typeof body.path !== "string" || typeof body.to !== "string" || typeof body.base !== "string") {
      return c.json({ error: "invalid_request" }, 400);
    }
    const along = stringList(body.attachments);
    if (!along) return c.json({ error: "invalid_request" }, 400);
    const renamed = await store.rename(body.path, body.to, body.base, along, sourceOf(c));
    return renamed.ok ? answer(c, renamed) : refuse(c, renamed);
  });

  /**
   * Deletes a note: `DELETE /api/note?path=…` with `{base, attachments?, discard?}`
   * (NoteStore.delete), into the bin unless `discard` (a new note given up): 409 when the note
   * changed since `base`, 403 for Home. Answers what was deleted and the bin entry.
   */
  r.delete("/note", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { base?: unknown; attachments?: unknown; discard?: unknown } | null;
    if (!body || typeof body.base !== "string") return c.json({ error: "invalid_request" }, 400);
    const asked = stringList(body.attachments);
    if (!asked) return c.json({ error: "invalid_request" }, 400);
    const deleted = await store.delete(c.req.query("path") ?? "", body.base, asked, sourceOf(c), body.discard === true);
    if (deleted.ok && deleted.bin === null) store.log(`Deleted for good: ${deleted.path} (a new note discarded), ${requester(c)}`);
    return deleted.ok ? answer(c, deleted) : refuse(c, deleted);
  });

  /**
   * Attaches a file to a note (Requirements: 29): `POST /api/attachment?note=…&name=…` with the
   * file's bytes as the body (NoteStore.attach). Answers 201 with the file's path in the notes
   * folder and its final name. With `?path=…` instead, uploads a missing file at that path, the
   * one notes link to (Requirements: 30; NoteStore.putMissing): 201 with the path and the notes
   * whose links were `updated`, or 409 `exists`, never numbered.
   */
  r.post("/attachment", async (c) => {
    const size = Number(c.req.header("content-length") ?? 0);
    const path = c.req.query("path");
    if (path !== undefined) {
      const put = await store.putMissing(path, c.req.raw.body, size, sourceOf(c));
      return put.ok ? answer(c, put, 201) : refuse(c, put);
    }
    const attached = await store.attach(c.req.query("note") ?? "", c.req.query("name") ?? "", c.req.raw.body, size);
    return attached.ok ? answer(c, attached, 201) : refuse(c, attached);
  });

  /**
   * The attachment manager's list (Requirements: 30): `GET /api/attachments`, every file that is
   * not a note, with its size and the notes using it, and the `missing` files notes link to.
   * With `?note=…`, only the files that note uses: what the Delete and Rename dialogs offer to
   * delete or move with it (`usedIn` tells which only it uses).
   */
  r.get("/attachments", async (c) => c.json(await store.attachments(c.req.query("note")), 200, { "Cache-Control": "no-store" }));

  /**
   * Renames or moves an attachment: `POST /api/attachment/rename` with `{path, to}`, paths in
   * the notes folder with their extensions (NoteStore.renameAttachment). Answers the new path and
   * the notes whose links were updated; 409 `exists` when `to` is taken.
   */
  r.post("/attachment/rename", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { path?: unknown; to?: unknown } | null;
    if (!body || typeof body.path !== "string" || typeof body.to !== "string") return c.json({ error: "invalid_request" }, 400);
    const renamed = await store.renameAttachment(body.path, body.to, sourceOf(c));
    return renamed.ok ? answer(c, renamed) : refuse(c, renamed);
  });

  /** Deletes an attachment: `DELETE /api/attachment?path=…` (NoteStore.deleteAttachment). */
  r.delete("/attachment", async (c) => {
    const deleted = await store.deleteAttachment(c.req.query("path") ?? "", sourceOf(c));
    return deleted.ok ? answer(c, deleted) : refuse(c, deleted);
  });

  /** Any file in the notes folder, such as an image: `GET /api/file?path=Projects/attachments/photo.jpg`. */
  r.get("/file", async (c) => {
    const path = c.req.query("path") ?? "";
    const file = await store.file(path);
    if (!file) return c.json({ error: "not_found" }, 404);
    const f = Bun.file(file);
    const name = path.slice(path.lastIndexOf("/") + 1);
    return new Response(f, {
      headers: {
        ...FILE_HEADERS,
        "Content-Type": f.type,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Last-Modified": new Date(f.lastModified).toUTCString(),
      },
    });
  });

  return r;
}
