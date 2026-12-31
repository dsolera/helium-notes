/**
 * A tap (or click) on a due date, a repeat rule or a widget setting's value opens its suggestions,
 * to change it (Requirements: 21). From the `click` event, not from the cursor's move: CodeMirror
 * knows a move as a tap only when the browser reports it within 50 ms, which phones often miss,
 * and a tap where the cursor already is moves nothing (decisions.md, "Suggestions on a tap").
 *
 * On a touch screen all of `[due: …]` counts, its name and brackets too: a finger is not that
 * precise. The cursor then goes to the value's end. With a mouse, only the value does, so the
 * name can still be edited with a click.
 */
import { startCompletion } from "@codemirror/autocomplete";
import { CHECKLIST_ATTRIBUTE } from "../shared/checklist";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { attributeAround, dueValueAt, type AttributeAround } from "./due-completion";
import { checklistValueAt } from "./checklist-completion";
import { repeatValueAt } from "./repeat-completion";
import { widgetValueAt } from "./widget-completion";

/** How far beside the brackets a finger still counts as on them, in pixels. */
const SLACK = 6;

/** Whether `pos` is in a value to change. One without its `]` would reach to wherever the tap is, so only right after its colon. */
function inValue(state: EditorState, pos: number): boolean {
  const value = dueValueAt(state, pos) ?? repeatValueAt(state, pos) ?? checklistValueAt(state, pos);
  return value ? value.closed || value.from === pos : Boolean(widgetValueAt(state, pos));
}

export function suggestOnTap(event: MouseEvent, view: EditorView): void {
  // Not a double tap, which selects a word, nor a click with a key held.
  if (event.button !== 0 || event.detail > 1 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
  const touch = matchMedia("(pointer: coarse)").matches;
  let pos = touch ? domCursor(view) : view.state.selection.main.empty ? view.state.selection.main.head : null;
  if (pos === null) return;
  if (!inValue(view.state, pos)) {
    const tapped = touch ? attributeUnder(event, view) : null;
    if (!tapped) return;
    pos = tapped.value.to;
    // The browser's own cursor too: CodeMirror, not told of its move yet, would take it for in
    // place when its state already has this position (the name tapped again).
    const { node, offset } = view.domAtPos(pos);
    document.getSelection()?.collapse(node, offset);
  }
  // The cursor first, as the browser may not have told CodeMirror yet: its move, arriving after
  // the suggestions, would close them.
  view.dispatch({ selection: { anchor: pos }, userEvent: "select.pointer" });
  startCompletion(view);
}

/** Where the browser has the cursor, which the editor's state may not know yet; null for a selection. */
function domCursor(view: EditorView): number | null {
  const selection = document.getSelection();
  if (!selection?.isCollapsed || !selection.focusNode || !view.contentDOM.contains(selection.focusNode)) return null;
  return view.posAtDOM(selection.focusNode, selection.focusOffset);
}

/** The due date or repeat rule under the finger, brackets included; not the empty space after it. */
function attributeUnder(event: MouseEvent, view: EditorView): AttributeAround | null {
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return null;
  for (const name of ["due", "repeat", CHECKLIST_ATTRIBUTE]) {
    // Another `[list: …]`, such as `[list: groceries]`, has no suggestions.
    if (name === CHECKLIST_ATTRIBUTE && !checklistValueAt(view.state, attributeAround(view.state, pos, name)?.value.to ?? pos)) continue;
    const found = attributeAround(view.state, pos, name);
    if (!found) continue;
    if (pos === found.from && event.clientX < (view.coordsAtPos(pos, 1)?.left ?? 0) - SLACK) continue;
    if (pos === found.to && event.clientX > (view.coordsAtPos(pos, -1)?.right ?? Infinity) + SLACK) continue;
    return found;
  }
  return null;
}
