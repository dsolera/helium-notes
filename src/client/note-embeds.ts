/**
 * Note embedding (Requirements: 12): in view mode, each
 * placeholder the renderer leaves for `![[Note]]` or `![[Note#Heading]]` alone on its line
 * (markdown.ts) gets that note's text, or that section's, under a link to it.
 *
 * - Read only: its tasks and checklists are changed in the note itself, a tap on the title away.
 * - Drawn at once from the copy kept on this device (offline-notes.ts), then as the server has it,
 *   again only when it changed; offline, from the copy alone.
 * - An embedded note may embed others, EMBED_DEPTH levels deep; one already open around it (a
 *   loop), or deeper, stays a link.
 * - Its text is its own: links, images and queries as in the note itself, its headings neither in
 *   the table of contents nor sections of the note around it.
 */
import { t } from "../shared/i18n";
import { headingSlug, noteName, noteUrl } from "../shared/links";
import { createParser, type Parser } from "../shared/markdown-parse";
import { api, errorMessage } from "./api";
import { h } from "./dom";
import { own } from "./embed-scope";
import { loadListOutbox, queuedListOps, withQueuedListOps } from "./list-outbox";
import { createRenderer } from "./markdown";
import { hasMath } from "./math-switch";
import { decorateNote } from "./note-decorate";
import { keepNote, keptNote, keptNoteNow } from "./offline-notes";
import { keptWidgetsLoaded, loadKeptWidgets } from "./widget-cache";
import { drawListWidget, fillWidgets, type WidgetOptions } from "./widget-view";

/** The most embedded notes one page draws: a few notes embedding many others add up quickly. */
const MAX_EMBEDS = 50;

/** A name longer than this leaves too little of a phone's line for the text beside it: it gets a row of its own there (styles.css). */
const LONG_NAME = 24;

export interface EmbedOptions {
  /** The notes the embeds are in: the note on the page, then each one embedded down to these. */
  chain: readonly string[];
  /** What links and embeds can reach. */
  targets: () => { notes: readonly string[]; files: readonly string[] };
  /** Called after a task was ticked in a widget of an embedded note (widget-view.ts). */
  onNoteChanged: (path: string) => void;
  /** Offline: the kept copies only. */
  offline?: boolean;
  /** The kept copy of the note, drawn while the server is asked: nothing fetched yet. */
  keptOnly?: boolean;
}

interface Source {
  content: string;
  version: string;
  modified?: number;
}

/** One drawing of a page's embeds: each note is asked for once, and only so many are drawn. */
interface Round {
  asked: Map<string, Promise<Source>>;
  left: number;
}

let render: ReturnType<typeof createRenderer> | null = null;
let parser: Parser | null = null;

/** Fills every embed under `root`; one already filled is brought up to date in place. */
export function fillEmbeds(root: HTMLElement, options: EmbedOptions): void {
  fillAll(root, options, { asked: new Map(), left: MAX_EMBEDS });
}

function fillAll(root: HTMLElement, options: EmbedOptions, round: Round): void {
  for (const el of own(root, ".note-embed")) {
    if (round.left-- <= 0) return; // The rest stay links.
    void fill(el, options, round);
  }
}

async function fill(el: HTMLElement, options: EmbedOptions, round: Round): Promise<void> {
  const path = el.dataset.path!;
  el.classList.toggle("long-name", (el.querySelector(":scope > .note-embed-title")?.textContent?.length ?? 0) > LONG_NAME);
  const now = keptNoteNow(path);
  const shown = bodyOf(el);
  // Filled before: its widgets and embeds are brought up to date too.
  if (shown) fillInside(shown, path, options, round);
  else if (now && keptWidgetsLoaded(path)) draw(el, now, options, round);
  else {
    const [kept] = await Promise.all([keptNote(path).catch(() => null), loadKeptWidgets(path).catch(() => {}), loadListOutbox()]);
    if (kept && !bodyOf(el)) draw(el, kept, options, round);
  }
  if (options.offline) {
    if (!bodyOf(el)) say(el, t("widgets.notOffline"));
    return;
  }
  if (options.keptOnly) return;
  let asked = round.asked.get(path);
  if (!asked) {
    asked = api<Source>("GET", `/api/note?path=${encodeURIComponent(path)}`);
    round.asked.set(path, asked);
    void asked.then((source) => keepNote(path, source)).catch(() => {});
  }
  try {
    draw(el, await asked, options, round);
  } catch (err) {
    // The copy drawn stays; the page itself says when the server is out of reach.
    if (!bodyOf(el)) say(el, errorMessage(err), true);
  }
}

function bodyOf(el: HTMLElement): HTMLElement | null {
  return el.querySelector<HTMLElement>(":scope > .note-embed-body");
}

/** A line under the title instead of the text. */
function say(el: HTMLElement, text: string, error = false): void {
  el.querySelector(":scope > .note-embed-status")?.remove();
  el.append(h("p", { class: `note-embed-status ${error ? "error" : "muted"}` }, text));
}

/** Draws the note's text, or its section, unless it is what the embed already shows. */
function draw(el: HTMLElement, source: Source, options: EmbedOptions, round: Round): void {
  const path = el.dataset.path!;
  // With the list changes made on this device and not sent yet, as the note itself shows them.
  const content = queuedListOps(path) ? withQueuedListOps((parser ??= createParser()), path, source.content) : source.content;
  if (shownText.get(el) === content) return;
  shownText.set(el, content);
  render ??= createRenderer();
  const body = h("div", { class: "note-embed-body markdown" });
  // Safe: the renderer escapes all text and drops raw HTML from the note (markdown.ts).
  body.innerHTML = render(content, { path, ...options.targets(), embeddedIn: [...options.chain, path] });
  el.querySelector(":scope > .note-embed-status")?.remove();
  bodyOf(el)?.remove();
  const section = el.dataset.section;
  if (section) {
    if (!keepSection(body, headingSlug(section))) return say(el, t("note.noSection", { section, note: noteName(path) }));
  } else dropTitle(body, noteName(path));
  makeInert(body, path);
  el.append(body);
  decorateNote(body);
  fillInside(body, path, options, round);
}

/** A checklist of the note on the page drawn again after a change to it, with what its items hold: icons, math, widgets, notes. */
export function drawChecklistAgain(el: HTMLElement, options: WidgetOptions, embeds: EmbedOptions): void {
  drawListWidget(el, options);
  // `embedded`: the results kept of the note's other widgets stay.
  fillWidgets(el, { ...options, embedded: true });
  decorateNote(el);
  fillEmbeds(el, embeds);
}

/** The note's text each embed shows: the same text is not drawn again. */
const shownText = new WeakMap<HTMLElement, string>();

function fillInside(body: HTMLElement, path: string, options: EmbedOptions, round: Round): void {
  const { offline, keptOnly, onNoteChanged } = options;
  fillWidgets(body, { path, onNoteChanged, offline, keptOnly, embedded: true });
  fillAll(body, { ...options, chain: [...options.chain, path] }, round);
}

/** Takes out the note's first heading when it only repeats its name, which the embed's title says. */
function dropTitle(body: HTMLElement, name: string): void {
  const first = body.querySelector(":scope > :not(.frontmatter)");
  if (first?.tagName === "H1" && first.textContent?.trim().toLowerCase() === name.toLowerCase()) first.remove();
}

/**
 * Leaves only the section of the heading with this anchor: what follows it, up to the next
 * heading of its level or above. The heading goes too, as the embed's title names it. False when
 * the note has no such heading.
 */
function keepSection(body: HTMLElement, anchor: string): boolean {
  const heading = body.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`);
  if (!heading) return false;
  const level = Number(heading.tagName[1]);
  const section: Element[] = [];
  for (let el = heading.nextElementSibling; el; el = el.nextElementSibling) {
    if (/^H[1-6]$/.test(el.tagName) && Number(el.tagName[1]) <= level) break;
    section.push(el);
  }
  const kept = h("div", {});
  // What the section's calculations use from the rest of the note: its numeric attributes and its
  // other calculations, not shown, in their order (math-render.ts).
  const before: Element[] = [];
  const after: Element[] = [];
  for (const el of body.querySelectorAll("a.attribute, pre")) {
    if (section.some((s) => s.contains(el))) continue;
    if (el.tagName === "PRE" && !el.querySelector(":scope > code[class~='language-calc' i]")) continue;
    (heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING ? after : before).push(el);
  }
  kept.append(...section);
  if (hasMath(kept)) {
    if (before.length) kept.prepend(h("div", { hidden: true }, ...before));
    if (after.length) kept.append(h("div", { hidden: true }, ...after));
  }
  body.replaceChildren(...kept.childNodes);
  return true;
}

/** An embedded note is read only, and its sections and lines are not the page's. */
function makeInert(body: HTMLElement, path: string): void {
  for (const box of body.querySelectorAll<HTMLInputElement>(".task-checkbox")) box.disabled = true;
  for (const el of body.querySelectorAll<HTMLElement>("[data-anchor]")) delete el.dataset.anchor;
  for (const el of body.querySelectorAll<HTMLElement>("[data-block]")) delete el.dataset.block;
  // A link to a section of the embedded note opens that note there.
  for (const link of body.querySelectorAll("a[href^='#']")) {
    link.setAttribute("href", noteUrl(path) + link.getAttribute("href")!);
    link.setAttribute("data-nav", "");
  }
}
