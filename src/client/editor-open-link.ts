/**
 * Ctrl+click (⌘+click on a Mac) on the address or text of an external link opens it in a new tab
 * while editing (Requirements: 10). The links are those the Web link dialog finds, so none in code.
 * Anywhere else Ctrl+click keeps adding a cursor, as CodeMirror does.
 */
import type { EditorState } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { isExternal } from "../shared/links";
import { isMac } from "./editor-find";
import { webLinkPlace } from "./web-link-dialog";

/** The external link around `pos`, its first and last character included: where it is, and its address. */
export function externalLinkAt(state: EditorState, pos: number): { from: number; to: number; address: string } | null {
  for (const at of [pos, pos + 1, pos - 1]) {
    if (at < 0 || at > state.doc.length) continue;
    const { from, to, link } = webLinkPlace(state.update({ selection: { anchor: at } }).state);
    if (link && pos >= from && pos <= to) return isExternal(link.address) ? { from, to, address: link.address } : null;
  }
  return null;
}

/** The address under the mouse; not in the empty space beside the link. */
function addressUnder(view: EditorView, x: number, y: number): string | null {
  const pos = view.posAtCoords({ x, y });
  const link = pos === null ? null : externalLinkAt(view.state, pos);
  if (!link) return null;
  if (pos === link.from && x < (view.coordsAtPos(pos, 1)?.left ?? 0)) return null;
  if (pos === link.to && x > (view.coordsAtPos(pos, -1)?.right ?? Infinity)) return null;
  return link.address;
}

/** Ctrl held, or ⌘ on a Mac (where Ctrl+click is the right button), and no other key. */
const held = (e: MouseEvent | KeyboardEvent) => (isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey;

/** The hand over a link while the key is held. */
const hand = ViewPlugin.fromClass(
  class {
    mouse: { x: number; y: number } | null = null;
    constructor(readonly view: EditorView) {}
    show(on: boolean): void {
      this.view.contentDOM.style.cursor = on && this.mouse && addressUnder(this.view, this.mouse.x, this.mouse.y) ? "pointer" : "";
    }
  },
  {
    eventObservers: {
      mousemove(e) {
        this.mouse = { x: e.clientX, y: e.clientY };
        this.show(held(e));
      },
      mouseleave() {
        this.mouse = null;
        this.show(false);
      },
      keydown(e) {
        this.show(held(e));
      },
      keyup(e) {
        this.show(held(e));
      },
    },
  },
);

export const openLinks = [
  hand,
  EditorView.domEventHandlers({
    // Kept from CodeMirror, which would add a cursor; opened by the click that follows.
    mousedown(e, view) {
      if (e.button !== 0 || !held(e) || !addressUnder(view, e.clientX, e.clientY)) return false;
      e.preventDefault();
      return true;
    },
    click(e, view) {
      const address = e.button === 0 && held(e) ? addressUnder(view, e.clientX, e.clientY) : null;
      if (!address) return false;
      e.preventDefault();
      window.open(address, "_blank", "noopener,noreferrer");
      return true;
    },
  }),
];
