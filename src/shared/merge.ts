/**
 * Three-way merge of a note's text by lines (Requirements: 6, 34): the version an edit started
 * from (`base`), the edited text (`mine`) and the note as it is now elsewhere (`theirs`). Each
 * side's changes to `base` are found with diffLines (Myers); changes to different lines are both
 * kept, the same change on both sides is kept once, and changes to the same lines (or two
 * insertions at the same place) overlap: they are counted, and taken from `prefer`'s side (mine
 * when not given). Lines added next to lines the other side changed are kept with them, as
 * their order is clear. See docs/decisions.md, "Editing notes offline".
 *
 * Changes to neighbouring lines do not overlap: two people editing lines 5 and 6 of a list get both.
 * Line endings are kept as written: a line is everything between two `\n`, `\r` included.
 */
import { diffLines } from "./line-diff";

/** A change to the base: its lines from `start` up to `end` (not included) replaced with `lines`. */
interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

/** The text's lines, a final line break giving an empty last line, so it is kept as written. */
function split(text: string): string[] {
  return text.split("\n");
}

/** One side's changes to the base, in order. */
function hunks(base: string, other: string): Hunk[] {
  // diffLines drops the empty line after a final line break: one more line break keeps it.
  const diff = diffLines(base + "\n", other + "\n");
  const out: Hunk[] = [];
  let at = 0;
  let current: Hunk | null = null;
  for (const line of diff) {
    if (line.kind === "same") {
      if (current) out.push(current);
      current = null;
      at++;
      continue;
    }
    current ??= { start: at, end: at, lines: [] };
    if (line.kind === "removed") {
      current.end++;
      at++;
    } else current.lines.push(line.text);
  }
  if (current) out.push(current);
  return out;
}

/** The base's lines from `start` to `end` with one side's changes in that range made. */
function apply(base: string[], start: number, end: number, changes: Hunk[]): string[] {
  const out: string[] = [];
  let at = start;
  for (const h of changes) {
    out.push(...base.slice(at, h.start), ...h.lines);
    at = h.end;
  }
  out.push(...base.slice(at, end));
  return out;
}

export interface MergeResult {
  text: string;
  /** Places where both sides changed the same lines differently: taken from `prefer`'s side. */
  overlaps: number;
}

/** `mine` and `theirs` merged over `base`; clean when `overlaps` is 0. */
export function mergeTexts(base: string, mine: string, theirs: string, prefer: "mine" | "theirs" = "mine"): MergeResult {
  if (mine === theirs || theirs === base) return { text: mine, overlaps: 0 };
  if (mine === base) return { text: theirs, overlaps: 0 };
  const lines = split(base);
  const all = [...hunks(base, mine).map((h) => ({ ...h, side: "mine" as const })), ...hunks(base, theirs).map((h) => ({ ...h, side: "theirs" as const }))].sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
  const out: string[] = [];
  let at = 0;
  let overlaps = 0;
  for (let i = 0; i < all.length; ) {
    // A group of changes to the same lines: each joins while it starts before the group ends, or
    // when both are insertions at the same place. An insertion just before or after lines the
    // other side changed has an order of its own: not a group.
    const group = [all[i]!];
    let start = all[i]!.start;
    let end = all[i]!.end;
    for (i++; i < all.length; i++) {
      const h = all[i]!;
      if (!(h.start < end || (h.start === h.end && start === end && h.start === end))) break;
      group.push(h);
      end = Math.max(end, h.end);
      start = Math.min(start, h.start);
    }
    out.push(...lines.slice(at, start));
    at = end;
    const ours = group.filter((h) => h.side === "mine");
    const others = group.filter((h) => h.side === "theirs");
    const mineText = apply(lines, start, end, ours);
    if (!others.length) out.push(...mineText);
    else if (!ours.length) out.push(...apply(lines, start, end, others));
    else {
      const theirText = apply(lines, start, end, others);
      if (mineText.join("\n") !== theirText.join("\n")) overlaps++;
      out.push(...(prefer === "theirs" ? theirText : mineText));
    }
  }
  out.push(...lines.slice(at));
  return { text: out.join("\n"), overlaps };
}
