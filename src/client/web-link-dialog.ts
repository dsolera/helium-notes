/**
 * The Web link dialog (Requirements: 65), opened by the toolbar's Web link button and Ctrl+K: an
 * address and the text shown, written as `[text](address)`, or `<address>` without a text; or an
 * image of another site, or a video (shared/video.ts), shown in the note: `![text](address)`. It
 * starts from what is selected, an address or the text, or from the link the cursor is in, which
 * it changes or takes away, leaving its text.
 *
 * An address may be typed as it is read (`example.com`, `anna@example.com`): what is missing is
 * added, and what would end the link early is encoded (webAddress).
 */
import { isExternal, isImageName } from "../shared/links";
import { parseVideo, VIDEO_SITES } from "../shared/video";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { t, tNodes } from "../shared/i18n";
import { isDemo } from "./demo";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { knownExternalImages } from "./external-images";
import { settingUrl } from "./settings-index";
import { tableContext } from "./editor-table";
import { inCode } from "./link-completion";
import { linkChange } from "./link-insert";

/** A web link as written in the note. */
export interface WebLink {
  address: string;
  /** Its Markdown, "" when only the address is written. */
  text: string;
  /** A title after the address (`"…"`), with the space before it: kept, not shown. */
  title: string;
  /** An image or a video shown in the note (`![…](…)`). */
  image?: true;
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
  if (!inCode(state, head)) {
    for (const m of line.text.matchAll(LINKS)) {
      const bare = m[2] === undefined && m[5] === undefined;
      const start = line.from + m.index;
      const end = start + (bare ? bareAddress(m[0]) : m[0]).length;
      if (!(from > start && to < end) && !(from === start && to === end && from < to)) continue;
      if (line.text[m.index - 1] === "\\") continue;
      // An image of the notes is not a web link: a new one goes after it.
      if (m[1] && !isExternal(m[3]!.replace(/^<(.*)>$/, "$1"))) return { from: end, to: end, link: null, selected: "", table };
      const address = m[2] === undefined ? (bare ? bareAddress(m[0]) : m[5]!) : m[3]!.replace(/^<(.*)>$/, "$1");
      // An address selected whole is one to give a text to, as any other text selected is.
      return { from: start, to: end, link: { address, text: unescape(m[2] ?? ""), title: m[4] ?? "", bare, ...(m[1] ? { image: true } : {}) }, selected: "", table };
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
export function writeWebLink(address: string, text: string, link: WebLink | null, table = false, image = false): string {
  const shown = text.trim();
  if (!shown && !image) {
    if (link?.bare && /^https?:/i.test(address)) return address;
    if (/^mailto:[^?]+$/i.test(address)) return `<${address.slice(7)}>`;
    if (/^[a-z][a-z0-9+.-]+:/i.test(address)) return `<${address}>`;
  }
  const markdown = link && shown && text === shownText(link.text) ? link.text : escapedText(shown || (image ? "" : address));
  // An address with a space is held by `<` and `>`, as it was written.
  const target = /[\s]/.test(address) ? `<${address}>` : address;
  return `${image ? "!" : ""}[${table ? markdown.replaceAll("|", "\\|") : markdown}](${target}${link?.title ?? ""})`;
}

/** What an address can be shown as in the note, instead of a link: a video, or an image; null for what is not on the web. */
export function shownAs(address: string | null, table: boolean): "video" | "image" | null {
  if (!address || !isExternal(address)) return null;
  // A video is a card alone on its line, or else a link: nothing to choose in a table.
  if (parseVideo(address)) return table ? null : "video";
  return "image";
}

/** Whether an address is shown unless told otherwise: a video, or a file that is an image by its name. */
export function shownByDefault(address: string): boolean {
  return parseVideo(address) !== null || isImageName(new URL(address).pathname);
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
  const textLabel = h("span", {}, t("linkDialog.text"));
  /** Link or shown in the note, once chosen here or by the link there. */
  let picked: boolean | null = link ? link.image === true : null;
  const pick = (image: boolean) => {
    picked = image;
    update();
  };
  const asLink = h("button", { type: "button", onclick: () => pick(false) }, t("linkDialog.asLink"));
  const asShown = h("button", { type: "button", onclick: () => pick(true) });
  const asHint = h("small", { class: "muted", role: "status" });
  const asField = h(
    "div",
    { class: "field" },
    h("span", { id: "web-link-as" }, t("linkDialog.insertAs")),
    h("div", { class: "segmented", role: "group", "aria-labelledby": "web-link-as" }, asLink, asShown),
    asHint,
  );
  const submit = h("button", { type: "submit", class: "primary" }, link ? t("widgetDialog.update") : t("widgetDialog.insert"));
  const dialog = h(
    "dialog",
    { class: "dialog insert-dialog web-link-dialog", "aria-labelledby": "web-link-title" },
    h(
      "form",
      { class: "form", onsubmit: (e: Event) => (e.preventDefault(), done()) },
      dialogHead("web-link-title", t("toolbar.link"), () => dialog.close()),
      h("label", { class: "field" }, h("span", {}, t("webLink.address")), address, invalid),
      asField,
      h("label", { class: "field" }, textLabel, text),
      // An address without a text would be a link again.
      link?.text && !link.image ? h("button", { type: "button", class: "link-button", onclick: () => write(place.table ? link.text.replaceAll("|", "\\|") : link.text) }, t("webLink.remove")) : null,
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")),
        submit,
      ),
    ),
  );
  /** Closed by the link to Settings: the focus does not go back to the editor. */
  let leaving = false;
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (!leaving) view.focus();
  });

  /** What the address is written as: a video or an image shown in the note, or null, a link. */
  function shown(to: string | null): "video" | "image" | null {
    const as = shownAs(to, place.table);
    return as && (picked ?? shownByDefault(to!)) ? as : null;
  }

  function markdown(): string | null {
    const to = writtenAddress(address.value, link);
    // An image or video there already stays one where there is nothing to choose (a video in a table).
    const image = shown(to) !== null || (link?.image === true && shownAs(to, place.table) === null);
    return to && writeWebLink(to, text.value, link, place.table, image);
  }

  /** When what is shown is loaded, and from where: the setting's state (`external-images`). */
  function loadedWhen(to: string, as: "video" | "image"): (string | Node)[] {
    const video = as === "video" ? parseVideo(to) : null;
    if (video) return [t("webLink.videoHint", { site: VIDEO_SITES[video.site] })];
    const site = new URL(to).host;
    if (isDemo()) return [t("webLink.imageDemoHint", { site })];
    const when = knownExternalImages();
    if (!when) return [];
    // Followed as any link in the app (main.ts), the dialog out of the way; the note's edits are saved on leaving it.
    const leave = () => {
      leaving = true;
      dialog.close();
    };
    const settings = h("a", { href: settingUrl("external-images"), "data-nav": true, onclick: leave }, t("menu.settings"));
    return when === "tap" ? tNodes("webLink.imageTapHint", { site, settings }) : tNodes("webLink.imageShowHint", { site, settings });
  }

  function update(): void {
    const now = markdown();
    invalid.textContent = address.value.trim() && !now ? t("webLink.invalid") : "";
    invalid.hidden = !invalid.textContent;
    const to = writtenAddress(address.value, link);
    const can = shownAs(to, place.table);
    const as = shown(to);
    asField.hidden = !can;
    asShown.textContent = can === "video" ? t("webLink.asVideo") : t("linkDialog.asImage");
    asLink.setAttribute("aria-pressed", String(!as));
    asShown.setAttribute("aria-pressed", String(Boolean(as)));
    asHint.replaceChildren(...(as ? loadedWhen(to!, as) : []));
    asHint.hidden = !asHint.textContent;
    textLabel.textContent = as === "video" ? t("webLink.title") : as ? t("webLink.description") : t("linkDialog.text");
    text.placeholder = as ? "" : address.value.trim();
    submit.disabled = !now;
  }

  function write(insert: string, block = false): void {
    // The note may have changed under the dialog (a save merged, a reload): what is there now.
    const at = view.state.doc.eq(doc) ? place : webLinkPlace(view.state);
    view.dispatch(linkChange(view.state, { from: at.from, to: at.to }, insert, block));
    dialog.close();
  }

  function done(): void {
    const now = markdown();
    // A video plays only alone on its line.
    if (now) write(now, shown(writtenAddress(address.value, link)) === "video");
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
