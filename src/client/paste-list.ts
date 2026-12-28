/**
 * Text with list items pasted into a list (Requirements: 63): its items become items of that list,
 * rather than text after a marker already there (`* * Eggs`, `* [ ] * [ ] Eggs`). A pure function
 * from an editor state to a transaction, as the commands beside it (editor-commands.ts).
 */
import { ChangeSet, type EditorState, type TransactionSpec } from "@codemirror/state";
import { codeAt } from "./link-completion";
import { docLines, lineChanges, listOf, nestLine, renumber } from "./editor-commands";

/** An item in pasted text: indentation, marker (Markdown's, or a bullet other apps write), task box, text. */
const PASTED = /^( *)([-*+•◦▪‣⁃●○]|\d{1,9}[.)])(?:[ \t]+|$)(\[[ xX/-]\](?:[ \t]+|$))?(.*)$/;
/** A list item's line up to its text, a task's box with it. */
const START = /^((?:[ \t]*>[ \t]?)*)( *)([-*+]|\d{1,9}[.)]) +(\[[ xX/-]\] +)?$/;
const FENCE = /^ *(`{3,}|~{3,})/;

interface Target {
  quote: string;
  indent: number;
  marker: string;
  /** Its box, with a space after it; "" for an item that is no task. */
  box: string;
  /** Its line, from 0. */
  line: number;
}

function targetOf(text: string, line: number): Target | null {
  const at = nestLine(text);
  if (!at.marker) return null;
  const box = /^\[[ xX/-]\](?= |$)/.exec(text.slice(at.quote.length + at.content));
  return { quote: at.quote, indent: at.indent, marker: at.marker, box: box ? `${box[0]} ` : "", line };
}

/**
 * The transaction that pastes `text` over `from` to `to` in a list, or null when it is not for a
 * list (no items in the text, or the cursor neither in an item nor on an empty line beside one):
 * the text goes in as it is then.
 *
 * - On an item with no text (`* [ ] |`), or its text selected: the first item fills it.
 * - At the start of an item's text, or before its marker: the items go above it.
 * - At the end of an item's text: the items go under it.
 * - On an empty line under or over an item: the items join its list.
 *
 * The items pasted take the list's marker (its numbers go on), indentation and quoting, and are
 * tasks in a list of tasks, keeping their own boxes. Items nested in them stay nested, at the
 * column of their parent's text.
 */
export function pasteIntoList(state: EditorState, text: string, from = state.selection.main.from, to = state.selection.main.to): TransactionSpec | null {
  const lines = text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd().split("\n").map((l) => l.replace(/^[ \t]+/, (s) => s.replace(/\t/g, "    ")));
  const firstIsItem = PASTED.test(lines[0]!);
  if (!lines.some((l) => PASTED.test(l)) || lines.some((l) => /^ *>/.test(l))) return null;
  const doc = state.doc;
  const place = codeAt(state, from);
  if (place === "code") return null;

  const first = doc.lineAt(from);
  const last = doc.lineAt(to);
  const n = first.number - 1;
  const before = first.text.slice(0, from - first.from);
  const after = last.text.slice(to - last.from);
  const old = docLines(doc);

  let target: Target | null;
  /** What goes before the items, and after them, and whether the first one takes the target's place. */
  let head = "";
  let tail = "";
  let start = first.from;
  let step = 0;
  let fills = false;
  if (START.test(before.trimEnd() + " ")) {
    // At the start of an item's text.
    target = targetOf(before.trimEnd() + " ", n)!;
    fills = !after.trim();
    if (!fills) {
      if (!firstIsItem) return null;
      tail = `\n${before}${after.trimStart()}`;
    }
  } else if (nestLine(before).marker) {
    // In an item's text: only at its end. One item after a space may be text (`Temperature: ` and `- 5`).
    if (after.trim() || (firstIsItem && lines.length === 1 && /\s$/.test(before))) return null;
    target = targetOf(before, n)!;
    start = from;
    if (firstIsItem) {
      head = "\n";
      step = 1;
    }
  } else if (/^(?:[ \t]*>)*[ \t]*$/.test(before) && firstIsItem) {
    const whole = before + after;
    target = targetOf(whole, n);
    if (target) tail = `\n${whole}`;
    else {
      if (after.trim()) return null;
      const here = nestLine(before);
      const beside = (i: number, by: number): Target | null => {
        for (; i >= 0 && i < old.length; i += by) {
          const line = nestLine(old[i]!);
          if (line.blank || line.quote.trimEnd() !== here.quote.trimEnd() || line.indent < here.indent) return null;
          if (line.indent === here.indent && line.marker) return targetOf(old[i]!, i);
        }
        return null;
      };
      target = beside(n - 1, -1);
      if (target) step = 1;
      else target = beside(last.number, 1);
    }
  } else return null;
  if (!target) return null;
  const { quote, indent, box } = target;

  // Numbers go on from the target's; a list written with one number for every item keeps it.
  const numbered = /^\d/.test(target.marker);
  const list = numbered ? listOf(old, target.line).map((i) => Number.parseInt(nestLine(old[i]!).marker!, 10)) : [];
  const same = list.length > 1 && list.every((x) => x === list[0]);
  const inSequence = list.every((x, i) => x === list[0]! + i);
  let number = Number.parseInt(target.marker, 10) + (same ? 0 : step);
  const nextMarker = () => {
    if (!numbered) return target.marker;
    const marker = `${number}${target.marker.slice(-1)}`;
    if (!same) number++;
    return marker;
  };

  /** The items around the current line: their indentation as pasted, and the column of their text, as pasted and now. */
  const around: { was: number; wasText: number; text: number }[] = [];
  const out: string[] = [];
  let fence: string | null = null;
  let verbatim = false;
  const least = Math.min(...lines.map((l) => PASTED.exec(l)?.[1]!.length ?? Infinity));
  lines.forEach((line, i) => {
    const item = fence || verbatim ? null : PASTED.exec(line);
    if (item || i === 0) {
      const was = item ? item[1]!.length : least;
      while (around.length && around.at(-1)!.was >= was) around.pop();
      const parent = place === "list" ? undefined : around.at(-1);
      const marker = parent ? item![2]!.replace(/[•◦▪‣⁃●○]/, "*") : item || fills ? nextMarker() : "";
      const own = item?.[3] ? `${item[3].trim()} ` : "";
      const at = parent ? parent.text : indent;
      const content = item ? item[4]! : line.trimStart();
      // The rest of a text begun in the item: joined to it.
      if (!item && !fills) out.push(content);
      else out.push(`${quote}${" ".repeat(at)}${marker} ${own || (parent ? "" : i === 0 && fills ? box : box && "[ ] ")}${content}`);
      const width = marker ? marker.length + 1 : target.marker.length + 1;
      around.push({ was, wasText: item ? item[1]!.length + item[2]!.length + 1 : was + 2, text: at + width });
      fence = item ? (FENCE.exec(content)?.[1] ?? null) : null;
      return;
    }
    if (!line.trim()) {
      out.push(quote.trimEnd());
      // Text of its own after the list: from here on as it is.
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (!fence && next && !/^ /.test(next) && !PASTED.test(next)) verbatim = true;
      return;
    }
    if (verbatim) return void out.push(quote + line);
    const spaces = /^ */.exec(line)![0].length;
    const parent = around.findLast((a) => a.was < spaces) ?? around.at(-1)!;
    out.push(quote + " ".repeat(parent.text + Math.max(0, spaces - parent.wasText)) + line.slice(spaces));
    const mark = FENCE.exec(line)?.[1];
    if (mark) fence = !fence ? mark : mark[0] === fence[0] && mark.length >= fence.length ? null : fence;
  });
  if (verbatim && tail) return null;

  const body = out.join("\n");
  const pasted = state.changes({ from: start, to: last.to, insert: head + body + tail });
  let changes = pasted;
  let cursor = start + head.length + body.length;
  // The items after them, numbered on.
  if (numbered && inSequence) {
    const next = pasted.apply(doc);
    const now = docLines(next);
    const fixed = [...now];
    renumber(fixed, listOf(fixed, next.lineAt(start + head.length).number - 1), list[0]!);
    const extra = ChangeSet.of(lineChanges(next, now, fixed), next.length);
    changes = pasted.compose(extra);
    cursor = extra.mapPos(cursor, 1);
  }
  return { changes, selection: { anchor: cursor }, scrollIntoView: true, userEvent: "input.paste" };
}
