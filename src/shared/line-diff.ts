/**
 * Line differences between two texts (Myers' algorithm), for a note's history (Requirements: 47):
 * how many lines each version added and removed, and the changes shown line by line.
 */

/** One line of a comparison: the same in both, only in the new text, or only in the old one. */
export interface DiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

/** The texts' lines: a final line break does not make an empty last line. */
function lines(text: string): string[] {
  if (text === "") return [];
  const all = text.split("\n");
  if (all[all.length - 1] === "") all.pop();
  return all;
}

/**
 * The lines of `before` and `after` in order, each marked the same, added or removed: the
 * shortest edit (fewest lines added and removed), removed lines before added ones where they
 * replace each other. Beyond `maxEdits` changes (two very different texts), the rest is shown as
 * all removed then all added, which keeps the cost bounded (the search keeps one row of positions
 * per edit: 1000 edits of a 1000-line window is a few megabytes).
 */
export function diffLines(before: string, after: string, maxEdits = 1000): DiffLine[] {
  const a = lines(before);
  const b = lines(after);
  // The common start and end, set aside: most versions change a few lines.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const head = a.slice(0, start).map((text) => ({ kind: "same" as const, text }));
  const tail = a.slice(a.length - end).map((text) => ({ kind: "same" as const, text }));
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  return [...head, ...middle(x, y, maxEdits), ...tail];
}

/** Myers' shortest edit between two lists of lines, with its path traced back. */
function middle(a: string[], b: string[], maxEdits: number): DiffLine[] {
  const n = a.length;
  const m = b.length;
  const removedAll = () => [...a.map((text) => ({ kind: "removed" as const, text })), ...b.map((text) => ({ kind: "added" as const, text }))];
  if (!n || !m) return removedAll();
  const max = Math.min(n + m, maxEdits);
  const offset = max;
  let v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    const next = v.slice();
    for (let k = -d; k <= d; k += 2) {
      let xPos = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let yPos = xPos - k;
      while (xPos < n && yPos < m && a[xPos] === b[yPos]) {
        xPos++;
        yPos++;
      }
      next[offset + k] = xPos;
      if (xPos >= n && yPos >= m) {
        found = d;
        break;
      }
    }
    v = next;
  }
  if (found < 0) return removedAll();

  // Back from the end, one edit at a time.
  const out: DiffLine[] = [];
  let xPos = n;
  let yPos = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d]!;
    const k = xPos - yPos;
    const down = k === -d || (k !== d && prev[offset + k - 1]! < prev[offset + k + 1]!);
    const prevK = down ? k + 1 : k - 1;
    const prevX = prev[offset + prevK]!;
    const prevY = prevX - prevK;
    while (xPos > prevX && yPos > prevY) out.push({ kind: "same", text: a[--xPos]! }), yPos--;
    if (down) out.push({ kind: "added", text: b[--yPos]! });
    else out.push({ kind: "removed", text: a[--xPos]! });
  }
  while (xPos > 0 && yPos > 0) out.push({ kind: "same", text: a[--xPos]! }), yPos--;
  out.reverse();
  // Where lines were replaced, the removed ones first, as a reader expects.
  for (let i = 0; i + 1 < out.length; i++) {
    if (out[i]!.kind === "added" && out[i + 1]!.kind === "removed") {
      let j = i;
      while (j > 0 && out[j - 1]!.kind === "added") j--;
      const removed = out.splice(i + 1, 1)[0]!;
      out.splice(j, 0, removed);
    }
  }
  return out;
}

/** How many lines `after` added to and removed from `before`. */
export function changeCount(before: string, after: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diffLines(before, after)) {
    if (line.kind === "added") added++;
    else if (line.kind === "removed") removed++;
  }
  return { added, removed };
}
