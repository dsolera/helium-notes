/**
 * The Web link dialog (Requirements: 65), opened by the toolbar's Web link button and Ctrl+K: an
 * address and the text shown, written as `[text](address)`, or `<address>` without a text. It
 * starts from what is selected, an address or the text, or from the link the cursor is in, which
 * it changes or takes away, leaving its text.
 *
 * An address may be typed as it is read (`example.com`, `anna@example.com`): what is missing is
 * added, and what would end the link early is encoded (webAddress).
 */
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { t } from "../shared/i18n";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { tableContext } from "./editor-table";
import { codeAt } from "./link-completion";
import { linkChange } from "./link-insert";

/** A web link as written in the note. */
export interface WebLink {
  address: string;
  /** Its Markdown, "" when only the address is written. */
  text: string;
  /** A title after the address (`"…"`), with the space before it: kept, not shown. */
  title: string;
  /** Written as the address alone, without `<` and `>`. */
  bare: boolean;
}

export interface WebLinkPlace {
  from: number;
  to: number;
  link: WebLink | null;
  /** The text selected, on one line. */
  selected: string;
  /** In a table, `|` is written `\|`. */
  table: boolean;
}

/** `[text](address "title")` (or an image, with its `!`), `<address>`, or an address alone. */
const LINKS = /(!?)\[((?:\\.|[^[\]\\]|\[[^\]]*\])*)\]\((<[^<>]*>|(?:[^\s()<]|\([^\s()]*\))(?:[^\s()]|\([^\s()]*\))*|)(\s+"[^"]*")?\s*\)|<([a-z][a-z0-9+.-]*:[^\s<>]+|[^\s<>@]+@[^\s<>@]+)>|\bhttps?:\/\/[^\s<>]+/gi;

/** An address alone ends before the punctuation after it, and before a bracket it did not open. */
function bareAddress(text: string): string {
  for (;;) {
    const shorter = text.replace(/[.,;:!?'"*_~|\]]+$/, "");
    const next = shorter.endsWith(")") && shorter.split(")").length > shorter.split("(").length ? shorter.slice(0, -1) : shorter;
    if (next === text) return text;
    text = next;
  }
}

/** The web link around the selection, or else the selection itself when it is on one line, or the cursor. */
export function webLinkPlace(state: EditorState): WebLinkPlace {
  const { from, to, head } = state.selection.main;
  const line = state.doc.lineAt(from);
  const table = tableContext(state) !== null;
  if (to > line.to) return { from: head, to: head, link: null, selected: "", table };
  const unescape = (text: string) => (table ? text.replaceAll("\\|", "|") : text);
  if (codeAt(state, head) !== "code") {
    for (const m of line.text.matchAll(LINKS)) {
      const bare = m[2] === undefined && m[5] === undefined;
      const start = line.from + m.index;
      const end = start + (bare ? bareAddress(m[0]) : m[0]).length;
      if (!(from > start && to < end) && !(from === start && to === end && from < to)) continue;
      if (line.text[m.index - 1] === "\\") continue;
      // An image is not a link: a new one goes after it.
      if (m[1]) return { from: end, to: end, link: null, selected: "", table };
      const address = m[2] === undefined ? (bare ? bareAddress(m[0]) : m[5]!) : m[3]!.replace(/^<(.*)>$/, "$1");
      // An address selected whole is one to give a text to, as any other text selected is.
      return { from: start, to: end, link: { address, text: unescape(m[2] ?? ""), title: m[4] ?? "", bare }, selected: "", table };
    }
  }
  return { from, to, link: null, selected: state.sliceDoc(from, to).trim(), table };
}

/** What would end the address before its end: spaces, `<>`, `|` (a table's cell), `\`, brackets without their pair. */
function encoded(address: string): string {
  let depth = 0;
  let paired = true;
  for (const c of address) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) paired = false;
  }
  return address.replace(paired && depth === 0 ? /[\s<>|\\]/g : /[\s<>|\\()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
}

/**
 * The address for what was typed: with `https://` when it starts with a site's name (`http://` for
 * this network's: `localhost`, a number), `mailto:` for an email address. Null for what is no
 * address, or one view mode makes no link of (`javascript:`).
 */
export function webAddress(typed: string): string | null {
  const text = typed.trim();
  if (/^(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#]|$)/i.test(text)) return "http://" + encoded(text);
  if (/^(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{N}-]+(?::\d+)?(?:[/?#]|$)/u.test(text)) return "https://" + encoded(text);
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(text)) return "mailto:" + encoded(text);
  if (/^https?:/i.test(text)) return /^https?:\/\/[^\s/?#]/i.test(text) ? encoded(text) : null;
  return /^[a-z][a-z0-9+.-]*:[^\s]/i.test(text) && !/^(?:javascript|vbscript|file|data):/i.test(text) ? encoded(text) : null;
}

/**
 * The address written for what the field holds: as it was when not changed; a link that was not to
 * the web (`Attachments/list.txt`) may go to another such place.
 */
export function writtenAddress(typed: string, link: WebLink | null): string | null {
  const text = typed.trim();
  if (link && text === link.address) return text || null;
  return webAddress(text) ?? (link && text && link.address && webAddress(link.address) === null && !/^[a-z][a-z0-9+.-]*:/i.test(text) ? encoded(text) : null);
}

/** The text as the field shows it, and as it is written: brackets escaped, so they do not end it. */
export const shownText = (markdown: string) => markdown.replace(/\\([[\]])/g, "$1");
const escapedText = (text: string) => text.replace(/[[\]]/g, "\\$&");

/** The Markdown of a link to `address` with `text` as typed; a link's own text, not changed, stays as it was written. */
export function writeWebLink(address: string, text: string, link: WebLink | null, table = false): string {
  const shown = text.trim();
  if (!shown) {
    if (link?.bare && /^https?:/i.test(address)) return address;
    if (/^mailto:[^?]+$/i.test(address)) return `<${address.slice(7)}>`;
    if (/^[a-z][a-z0-9+.-]+:/i.test(address)) return `<${address}>`;
  }
  const markdown = link && shown && text === shownText(link.text) ? link.text : escapedText(shown || address);
  // An address with a space is held by `<` and `>`, as it was written.
  const target = /[\s]/.test(address) ? `<${address}>` : address;
  return `[${table ? markdown.replaceAll("|", "\\|") : markdown}](${target}${link?.title ?? ""})`;
}

/** The toolbar's Web link button and Ctrl+K: the dialog, its link written at the cursor or in place of the one there. */
export function insertWebLink(view: EditorView): void {
  if (document.querySelector(".web-link-dialog")) return;
  const place = webLinkPlace(view.state);
  const doc = view.state.doc;
  const { link } = place;
  // What is selected is the address, or else the text.
  const selectedAddress = link || /\s/.test(place.selected) ? null : webAddress(place.selected);

  const address = h("input", {
    type: "text",
    inputmode: "url",
    placeholder: "https://example.com",
    autocapitalize: "off",
    autocomplete: "off",
    autocorrect: "off",
    spellcheck: "false",
    enterkeyhint: "done",
    value: link?.address ?? (selectedAddress ? place.selected : ""),
  });
  const invalid = h("small", { class: "muted", role: "status" });
  const text = h("input", { type: "text", autocomplete: "off", enterkeyhint: "done", value: link ? shownText(link.text) : selectedAddress ? "" : place.selected });
  const code = h("code", {});
  const written = h("div", { class: "field link-dialog-written" }, h("span", {}, t("linkDialog.written")), h("pre", {}, code));
  const submit = h("button", { type: "submit", class: "primary" }, link ? t("widgetDialog.update") : t("widgetDialog.insert"));
  const dialog = h(
    "dialog",
    { class: "dialog web-link-dialog", "aria-labelledby": "web-link-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), done()) },
      dialogHead("web-link-title", t("toolbar.link"), () => dialog.close()),
      h("label", { class: "field" }, h("span", {}, t("webLink.address")), address, invalid),
      h("label", { class: "field" }, h("span", {}, t("linkDialog.text")), text),
      written,
      h(
        "div",
        { class: "dialog-actions" },
        // An address without a text would be a link again.
        link?.text ? h("button", { type: "button", class: "dialog-aside", onclick: () => write(place.table ? link.text.replaceAll("|", "\\|") : link.text) }, t("webLink.remove")) : null,
        h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")),
        submit,
      ),
    ),
  );
  dialog.addEventListener("close", () => {
    dialog.remove();
    view.focus();
  });

  function markdown(): string | null {
    const to = writtenAddress(address.value, link);
    return to && writeWebLink(to, text.value, link, place.table);
  }

  function update(): void {
    const now = markdown();
    invalid.textContent = address.value.trim() && !now ? t("webLink.invalid") : "";
    invalid.hidden = !invalid.textContent;
    text.placeholder = address.value.trim();
    code.textContent = now ?? "";
    written.hidden = !now;
    submit.disabled = !now;
  }

  function write(insert: string): void {
    // The note may have changed under the dialog (a save merged, a reload): what is there now.
    const at = view.state.doc.eq(doc) ? place : webLinkPlace(view.state);
    view.dispatch(linkChange(view.state, { from: at.from, to: at.to }, insert, false));
    dialog.close();
  }

  function done(): void {
    const now = markdown();
    if (now) write(now);
  }

  address.addEventListener("input", update);
  text.addEventListener("input", update);
  update();
  document.body.append(dialog);
  dialog.showModal();
  // The field left to fill in; the keyboard is wanted here, on a phone too.
  (selectedAddress ? text : address).focus();
  if (link) address.select();
}
