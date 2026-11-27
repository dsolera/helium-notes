/**
 * The sample notes (samples/notes) as a test fixture. Tests pin names, tasks and dates in them,
 * so the Widget playground is left out: its tasks are meant to be overdue or due soon, and its
 * widgets are for trying things by hand.
 */
import { cp } from "node:fs/promises";
import { join } from "node:path";

export const SAMPLES = join(import.meta.dir, "..", "..", "samples", "notes");

const PLAYGROUND = join(SAMPLES, "Widget playground.md");

/** Copies the sample notes into `dest`, without the Widget playground. */
export function copySamples(dest: string): Promise<void> {
  return cp(SAMPLES, dest, { recursive: true, filter: (src) => src !== PLAYGROUND });
}
