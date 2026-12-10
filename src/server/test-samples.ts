/**
 * The sample notes (samples/notes) as a test fixture. Tests pin names, tasks and dates in them,
 * so two samples are left out: the Widget playground, whose tasks are meant to be overdue or due
 * soon and whose widgets are for trying things by hand, and the Shopping list, a list of tasks to
 * tick by hand (closed tasks last) that would change the counts pinned.
 */
import { cp } from "node:fs/promises";
import { join } from "node:path";

export const SAMPLES = join(import.meta.dir, "..", "..", "samples", "notes");

const LEFT_OUT = new Set(["Widget playground.md", "Shopping list.md"].map((name) => join(SAMPLES, name)));

/** Copies the sample notes into `dest`, without the Widget playground and the Shopping list. */
export function copySamples(dest: string): Promise<void> {
  return cp(SAMPLES, dest, { recursive: true, filter: (src) => !LEFT_OUT.has(src) });
}
