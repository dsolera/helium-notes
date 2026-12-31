/**
 * Checklists while editing (Requirements: 49): the toolbar's Checklist button, which marks a list as
 * one (`[list: checklist]`, shared/checklist.ts), takes the marker away, or starts a new one; and
 * the suggestions in the marker, `checklist` and then, after a comma, its options.
 */
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { CHECKLIST, CHECKLIST_ATTRIBUTE, CHECKLIST_MARKER, CHECKLIST_OPTIONS, checklists, MARKER_PATTERN } from "../shared/checklist";
import { t } from "../shared/i18n";
import { createParser, type Parser } from "../shared/markdown-parse";
import { attributeValueAt, type DueValue } from "./due-completion";

/** The value of the `[list: …]` the cursor at `pos` is in, when it is a checklist's or may become one; or null. */
export function checklistValueAt(state: EditorState, pos: number): DueValue | null {
  const value = attributeValueAt(state, pos, CHECKLIST_ATTRIBUTE);
  if (!value) return null;
  const first = state.sliceDoc(value.from, value.to).split(",")[0]!.trim().toLowerCase();
  return CHECKLIST.startsWith(first) ? value : null;
}

/** An option without its number: `fold done 3` is the option suggested as `fold done 5`. */
const anyNumber = (option: string) => option.replace(/\d+$/, "#");

export function checklistCompletion(context: CompletionContext): CompletionResult | null {
  const { state, pos } = context;
  const value = checklistValueAt(state, pos);
  if (!value) return null;
  const text = state.sliceDoc(value.from, value.to);
  const at = pos - value.from;
  // The part between commas the cursor is in: `checklist` first, then the options.
  const start = text.lastIndexOf(",", at - 1) + 1;
  const comma = text.indexOf(",", at);
  const end = comma < 0 ? text.length : comma;
  const part = text.slice(start, end);
  const from = value.from + start + (part.length - part.trimStart().length);
  if (pos < from) return null;
  const to = Math.max(from, value.from + start + part.trimEnd().length);
  const typed = state.sliceDoc(from, Math.max(from, pos)).toLowerCase();
  const others = text.split(",").map((p) => anyNumber(p.trim().toLowerCase()));
  const whole = part.trim().toLowerCase();
  const offered = start === 0 ? [{ value: CHECKLIST, help: () => t("list.marker") }] : CHECKLIST_OPTIONS.filter((o) => !others.includes(anyNumber(o.value)));
  // A word already whole offers nothing, unless asked for.
  if (!context.explicit && (whole === CHECKLIST || CHECKLIST_OPTIONS.some((o) => o.value === whole))) return null;
  const options = offered
    .filter((o) => o.value.startsWith(typed))
    .map((o, i) => ({
      label: o.value,
      detail: o.help(),
      type: "list",
      boost: -i,
      apply: (view: EditorView, _: unknown, a: number, b: number) => {
        // `[list:` or a comma typed without a space gets it; a marker left open is closed.
        const space = /[:,]/.test(view.state.sliceDoc(a - 1, a)) ? " " : "";
        const insert = space + o.value + (value.closed ? "" : "]");
        // A number is left selected, to type another over it.
        const number = /\d+$/.exec(o.value)?.[0].length ?? 0;
        const end = a + space.length + o.value.length;
        const selection = number ? { anchor: end - number, head: end } : { anchor: a + insert.length };
        view.dispatch({ changes: { from: a, to: b, insert }, selection, scrollIntoView: true, userEvent: "input.complete" });
      },
    }));
  return options.length ? { from, to, options, filter: false } : null;
}

let parser: Parser | null = null;

/**
 * The toolbar's Checklist button. In a checklist, or on its marker: the marker goes, and its items
 * are tasks again. On a heading: it is marked. In a bulleted list: the heading right above it is
 * marked, or a line of its own is added over it. On any other text, or an empty line: a new
 * checklist under it, its first item ready to be written. Nothing in code, a quote, a table or a
 * numbered list, where there is no place for one.
 */
export function toggleChecklist(state: EditorState): TransactionSpec {
  const { doc } = state;
  const cursor = doc.lineAt(state.selection.main.head);
  const at = cursor.number - 1;
  const tokens = (parser ??= createParser()).parse(doc.toString(), {});
  const event = { userEvent: "input", scrollIntoView: true };

  const current = checklists(tokens).find((c) => (at >= c.line && at < c.after) || (c.items.length > 0 && at >= c.items[0]!.line && at < c.items.at(-1)!.end));
  if (current) {
    const line = doc.line(current.line + 1);
    const m = MARKER_PATTERN.exec(line.text);
    if (!m) return {};
    const alone = m[0].trim() === line.text.trim();
    // On a line of its own: the line goes, and the blank one after it.
    let to = Math.min(doc.length, line.to + 1);
    if (alone && line.number < doc.lines && !doc.line(line.number + 1).text.trim()) to = Math.min(doc.length, doc.line(line.number + 1).to + 1);
    return { ...event, changes: alone ? { from: line.from, to } : { from: line.from + m.index, to: line.from + m.index + m[0].length } };
  }

  const blocks = tokens.filter((token) => token.level === 0 && token.nesting >= 0 && token.map && token.type !== "inline");
  const index = blocks.findIndex((token) => at >= token.map![0] && at < token.map![1]);
  const block = blocks[index];
  /** Marks the heading at line `n`, before its closing `#`s if it has them. */
  const markHeading = (n: number) => {
    const line = doc.line(n + 1);
    const text = line.text.replace(/[ \t]+#*[ \t]*$/, "");
    return { ...event, changes: { from: line.from + text.length, insert: ` ${CHECKLIST_MARKER}` } };
  };
  if (cursor.text.trim() && block) {
    if (block.type === "heading_open") return markHeading(block.map![0]);
    if (block.type === "bullet_list_open") {
      // The lists a blank line sets apart are one checklist: its marker goes over the first.
      let first = index;
      while (blocks[first - 1]?.type === "bullet_list_open") first--;
      const above = blocks[first - 1];
      if (above?.type === "heading_open") return markHeading(above.map![0]);
      const line = doc.line(blocks[first]!.map![0] + 1);
      const gap = line.number > 1 && doc.line(line.number - 1).text.trim() ? "\n" : "";
      return { ...event, changes: { from: line.from, insert: `${gap}${CHECKLIST_MARKER}\n\n` } };
    }
    if (block.type !== "paragraph_open") return {};
  }
  // A new one: in place of an empty line, or under the paragraph the cursor is in.
  const under = cursor.text.trim() ? doc.line(block ? block.map![1] : cursor.number) : cursor;
  const empty = !under.text.trim();
  const before = empty ? (under.number > 1 && doc.line(under.number - 1).text.trim() ? "\n" : "") : "\n\n";
  const after = under.number < doc.lines && doc.line(under.number + 1).text.trim() ? "\n" : "";
  const written = `${before}${CHECKLIST_MARKER}\n\n* [ ] `;
  const from = empty ? under.from : under.to;
  return { ...event, changes: { from, to: under.to, insert: written + after }, selection: { anchor: from + written.length } };
}
