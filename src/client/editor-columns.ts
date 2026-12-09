/**
 * Column selection on a computer (Requirements: 9): Alt-drag selects a rectangle as it is on
 * screen, one selection per row between the two sides of the drag. CodeMirror's own
 * `rectangularSelection` counts lines and characters instead, so a paragraph wrapped over several
 * rows is one line to it, and dragging down inside it selected a single stretch of text; on
 * headings (larger text) its columns were not where the mouse was either.
 *
 * The rows are found from the editor's layout (`posAtCoords`, `coordsAtPos`): each row the drag
 * crosses, wrapped or not, gets a selection from the anchor's x to the mouse's x. A row shorter
 * than the left side gets a cursor at its end. Rows not drawn yet (far outside the screen) are
 * not reached: a drag only covers what is on screen, scrolling as it goes.
 */
import { EditorSelection, type SelectionRange } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

export interface Point {
  x: number;
  y: number;
}

/** What screenRows needs from the view: its layout, in window coordinates. */
export interface Layout {
  posAtCoords(coords: Point, precise: false): number;
  coordsAtPos(pos: number, side?: -1 | 1): { top: number; bottom: number } | null;
  /** The left edge of the text: x there finds the start of a row. */
  left: number;
}

/**
 * The selections, from top to bottom, of a rectangle dragged from `anchor` to `head`: one per row
 * on screen between them, from the anchor's x to the head's.
 */
export function screenRows(layout: Layout, anchor: Point, head: Point): SelectionRange[] {
  const top = Math.min(anchor.y, head.y);
  const bottom = Math.max(anchor.y, head.y);
  const ranges: SelectionRange[] = [];
  let lastTop = -Infinity;
  // y walks down the rows; in a gap between them (spacing), the nearest row comes back, maybe
  // one already taken: then a small step on.
  for (let y = top, steps = 0; y <= bottom && steps < 100_000; steps++) {
    const rowStart = layout.posAtCoords({ x: layout.left, y }, false);
    const box = layout.coordsAtPos(rowStart, 1);
    if (!box) break;
    if (box.top <= lastTop) {
      y += 2;
      continue;
    }
    if (box.top > bottom) break;
    const middle = (box.top + box.bottom) / 2;
    const from = layout.posAtCoords({ x: anchor.x, y: middle }, false);
    const to = layout.posAtCoords({ x: head.x, y: middle }, false);
    ranges.push(EditorSelection.range(from, to));
    lastTop = box.top;
    y = Math.max(y + 1, box.bottom + 0.5);
  }
  return ranges;
}

/** Alt-drag (Option on a Mac), with the left button: Alt+Shift too, as Alt-drag moves windows on some Linux desktops. */
const isColumnDrag = (event: MouseEvent) => event.altKey && event.button === 0;

/** The drag: rows on screen, the main selection on the row where the mouse is. */
export const screenColumnSelection = EditorView.mouseSelectionStyle.of((view, event) => {
  if (!isColumnDrag(event)) return null;
  const startSelection = view.state.selection;
  // Where the drag started, in the document: the page may scroll while dragging.
  const start = { x: event.clientX - view.contentDOM.getBoundingClientRect().left, y: event.clientY - view.documentTop };
  return {
    update() {},
    get(current, _extend, multiple) {
      const left = view.contentDOM.getBoundingClientRect().left;
      const layout: Layout = {
        posAtCoords: (coords) => view.posAtCoords(coords, false),
        coordsAtPos: (pos, side) => view.coordsAtPos(pos, side),
        left: left + 1,
      };
      const anchor = { x: start.x + left, y: start.y + view.documentTop };
      const head = { x: current.clientX, y: current.clientY };
      const ranges = screenRows(layout, anchor, head);
      if (!ranges.length) return startSelection;
      const main = head.y >= anchor.y ? ranges.length - 1 : 0;
      if (multiple) return EditorSelection.create([...ranges, ...startSelection.ranges], main);
      return EditorSelection.create(ranges, main);
    },
  };
});
