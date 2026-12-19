/**
 * The list changes already made, by the id their client gave them (Requirements: 49), so a change
 * sent again (its answer lost, or queued offline and sent from two tabs) is answered as made
 * rather than made twice. Changes are also written so that making them twice does nothing more
 * (list-block.ts); the ids cover the rest: a second `remove` of one of two items with the same
 * text, which would otherwise take the other one.
 *
 * Kept in `/data/.list-ops.json` (`{ "id": time in ms }`), read once, written after each run of
 * changes, in the write queue (NoteStore.editLists). Not in the index: it cannot be rebuilt from
 * the notes. Ids older than LIST_OP_KEEP_MS are dropped: changes wait offline for a short while,
 * not for weeks. Losing the file loses only this protection, never a note.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomically } from "./note-files";

export const LIST_OPS_FILE = ".list-ops.json";
/** How long an id is remembered: a week, longer than changes are expected to wait offline. */
export const LIST_OP_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** A change's id, as clients make them (a UUID), or anything as plain and short. */
const ID = /^[A-Za-z0-9_-]{8,64}$/;

export function isListOpId(id: unknown): id is string {
  return typeof id === "string" && ID.test(id);
}

export class ListOpLog {
  private seen: Map<string, number> | null = null;
  private readonly file: string;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.file = join(dataDir, LIST_OPS_FILE);
  }

  private async load(): Promise<Map<string, number>> {
    if (this.seen) return this.seen;
    const seen = new Map<string, number>();
    try {
      const data = JSON.parse(await readFile(this.file, "utf8")) as Record<string, unknown>;
      for (const [id, at] of Object.entries(data)) if (typeof at === "number") seen.set(id, at);
    } catch {
      // None yet, or unreadable: start afresh.
    }
    return (this.seen = seen);
  }

  /** Whether the change with this id has been made (within LIST_OP_KEEP_MS). */
  async has(id: string): Promise<boolean> {
    const at = (await this.load()).get(id);
    return at !== undefined && this.now() - at < LIST_OP_KEEP_MS;
  }

  /** Remembers changes as made, dropping those past LIST_OP_KEEP_MS. In the write queue. */
  async record(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const seen = await this.load();
    const now = this.now();
    for (const [id, at] of seen) if (now - at >= LIST_OP_KEEP_MS) seen.delete(id);
    for (const id of ids) seen.set(id, now);
    await writeAtomically(this.file, JSON.stringify(Object.fromEntries(seen)));
  }
}
