import { Hono } from "hono";
import { parseSort } from "../shared/query";
import { parseDate } from "../shared/values";
import type { AuthEnv } from "./auth/routes";
import type { NoteStore } from "./note-store";

const MAX_QUERY_CHARS = 500;
const DEFAULT_LIMIT = 30;

/** Search and backlinks, from the index. Mounted under /api, behind the session check. */
export function searchRoutes(store: NoteStore) {
  const { index } = store;
  const r = new Hono<AuthEnv>();
  const noStore = { "Cache-Control": "no-store" };

  /**
   * `GET /api/search?q=…&limit=…&sort=…`: the notes matching the query (query.ts), best first
   * (or by `name`, or the most recently `modified` first), then the attachments whose names
   * match (`files`).
   * `indexing` is true while the index is still being built after start-up.
   * With an empty query, nothing is found, and `examples` gives the searches the empty search
   * page offers, from the notes themselves (search-index.ts `searchExamples`).
   * With `places=yes`, the places of the notes (or tasks) found instead, for a Map widget: a pin
   * for each `[location: …]`, up to `limit` (`places`, `morePlaces`); every place without a query.
   * 400 `notes_and_tasks` for a query asking for notes and tasks at once (`is:note OR is:open`).
   */
  r.get("/search", async (c) => {
    const q = (c.req.query("q") ?? "").slice(0, MAX_QUERY_CHARS);
    const limit = Number.parseInt(c.req.query("limit") ?? "", 10) || DEFAULT_LIMIT;
    if (c.req.query("places") === "yes") {
      const { ok, ...found } = await store.places(q, limit);
      if (!ok) return c.json(found, 400, noStore);
      return c.json({ ...found, indexing: store.indexing }, 200, noStore);
    }
    const sort = parseSort(c.req.query("sort")) ?? "relevance";
    const examples = q.trim() ? undefined : index.searchExamples();
    const { ok, ...found } = await store.search(q, limit, sort);
    if (!ok) return c.json(found, 400, noStore);
    return c.json({ ...found, examples, indexing: store.indexing }, 200, noStore);
  });

  /**
   * `GET /api/attributes`: every attribute name with its number of notes and its most common
   * text values (search-index.ts `attributeNames`), for the suggestions while typing a search.
   */
  r.get("/attributes", (c) => c.json({ attributes: index.attributeNames(), indexing: index.indexing }, 200, noStore));

  /** `GET /api/tags`: every tag with its number of notes (search-index.ts `tagCounts`), for the Tags widget. */
  r.get("/tags", (c) => c.json({ tags: store.tags(), indexing: store.indexing }, 200, noStore));

  /**
   * `GET /api/changes`: a number that differs after any change to the notes or files. An open page
   * asks for it every few seconds, to notice changes made elsewhere (Requirements: 6).
   */
  r.get("/changes", (c) => c.json({ change: index.changeNumber() }, 200, noStore));

  /**
   * `GET /api/counts?now=YYYY-MM-DD HH:MM`: the numbers the menu shows, asked on every page and after
   * every change. `due`: how many open tasks are overdue and due today (the due dot,
   * Requirements: 21), `now` being the device's time, as due dates are coloured by it;
   * `next`: when that changes next today, a task's time passing.
   * `missingFiles`: how many files notes link to are not there (the Attachments row,
   * Requirements: 30).
   */
  r.get("/counts", (c) => {
    // `today`, a date alone: a page from before 0.168.0, still open.
    const now = c.req.query("now") ?? c.req.query("today") ?? "";
    if (parseDate(now) !== now) return c.json({ error: "invalid_request" }, 400);
    return c.json({ due: index.dueCounts(now), next: index.nextOverdue(now), missingFiles: index.missingFileCount(), indexing: index.indexing }, 200, noStore);
  });

  /**
   * `GET /api/backlinks?path=…`: the notes linking to this one, and the notes and files it links
   * to (`linksTo`, paths in the order of their first link), for the footer under a note.
   */
  r.get("/backlinks", (c) => {
    const path = c.req.query("path") ?? "";
    if (!path) return c.json({ error: "invalid_request" }, 400);
    return c.json(
      { backlinks: store.backlinks(path), linksTo: index.linkedFrom(path), indexing: store.indexing },
      200,
      noStore,
    );
  });

  return r;
}
