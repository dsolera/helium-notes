/**
 * Find and replace in the editor (Requirements: 9, 41). The matching, the highlighting of every
 * match, the moves between matches and the replacing are CodeMirror's own (@codemirror/search);
 * this module adds the Find bar drawn in the app's style, in a place of its own outside the note
 * (toolbar.ts gives it), and "In selection", the match count and the option rules below.
 *
 * - Plain text is searched as typed: `\n` is a backslash and an n (`literal`). In a regular
 *   expression, `\n` is a line break, and the replacement takes `$1`, `$&` and `\n`.
 * - An invalid regular expression finds nothing and says why; nothing is thrown.
 * - Replace all is one change: one Undo puts every match back.
 * - Typing in the field goes to the first match from where the cursor was when Find opened.
 */
import { t } from "../shared/i18n";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  searchPanelOpen,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { EditorSelection, Prec, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, panels, ViewPlugin, type DecorationSet, type Panel, type ViewUpdate } from "@codemirror/view";
import { h } from "./dom";
import { icon } from "./header";
import { showToast } from "./toast";

/** Matches counted at most; more reads "1000+". */
export const COUNT_LIMIT = 1000;

/** The longest selection that fills the find field when Find opens. */
const PREFILL_MAX = 200;

/** The Find bar's options, as its buttons show them. */
export interface FindOptions {
  search: string;
  replace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
  /** Only the part of the note selected when Find opened (findScope). */
  inSelection: boolean;
}

/** A part of the note: where "In selection" searches. */
export interface Scope {
  from: number;
  to: number;
}

const setScope = StateEffect.define<Scope | null>();

/**
 * The text selected when Find opened, followed through every edit (the replacements too): "In
 * selection" searches only there. Its start keeps text inserted at it inside, as its end does,
 * so a match replaced at either edge stays in.
 */
export const findScope = StateField.define<Scope | null>({
  create: () => null,
  update(scope, tr) {
    for (const effect of tr.effects) if (effect.is(setScope)) return effect.value;
    if (!scope || !tr.docChanged) return scope;
    return { from: tr.changes.mapPos(scope.from, -1), to: tr.changes.mapPos(scope.to, 1) };
  },
});

/** The match filter of "In selection": inside the scope. One function, so queries compare equal. */
function inScope(_match: string, state: EditorState, from: number, to: number): boolean {
  const scope = state.field(findScope, false);
  return !scope || (from >= scope.from && to <= scope.to);
}

/** The query for these options. */
export function findQuery(options: FindOptions): SearchQuery {
  return new SearchQuery({
    search: options.search,
    replace: options.replace,
    caseSensitive: options.caseSensitive,
    wholeWord: options.wholeWord,
    regexp: options.regexp,
    // Plain text as typed; escapes (\n, \t) only in regular expressions and their replacement.
    literal: !options.regexp,
    test: options.inSelection ? inScope : undefined,
  });
}

/** The options of a query, as findQuery made it. */
export function findOptions(query: SearchQuery): FindOptions {
  return {
    search: query.search,
    replace: query.replace,
    caseSensitive: query.caseSensitive,
    wholeWord: query.wholeWord,
    regexp: query.regexp,
    inSelection: query.test === inScope,
  };
}

/** Why a regular expression is not valid, from the browser's message; null when it is. */
export function patternError(options: FindOptions): string | null {
  if (!options.regexp || !options.search) return null;
  try {
    new RegExp(options.search, "gm");
    return null;
  } catch (err) {
    // "Invalid regular expression: /(/: Unterminated group" → "Unterminated group".
    const message = err instanceof Error ? err.message : String(err);
    return message.split(": ").pop() || message;
  }
}

export interface MatchCount {
  /** Matches found, at most `COUNT_LIMIT`. */
  count: number;
  /** Whether there are more than `count`. */
  more: boolean;
  /** Which one (from 1) is selected, or 0 when the selection is not a match. */
  current: number;
}

/** Counts the matches of the query in the note (up to `limit`), and which one is selected. */
export function countMatches(state: EditorState, query: SearchQuery, limit = COUNT_LIMIT): MatchCount {
  const result: MatchCount = { count: 0, more: false, current: 0 };
  if (!query.valid) return result;
  const { from, to } = state.selection.main;
  const cursor = query.getCursor(state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    if (result.count === limit) return { ...result, more: true };
    result.count++;
    if (next.value.from === from && next.value.to === to) result.current = result.count;
  }
  return result;
}

/** The count as the Find bar shows it. */
export function countLabel({ count, more, current }: MatchCount): string {
  if (!count) return t("find.none");
  if (current) return more ? t("find.currentOfMore", { current, total: count }) : t("find.currentOf", { current, total: count });
  return more ? t("find.more", { count }) : t("find.matches", { count });
}

/** Text written as a regular expression that matches it exactly. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The first match at or after `from`, wrapping around to the start; null when there is none. */
export function firstMatchFrom(state: EditorState, query: SearchQuery, from: number): Scope | null {
  if (!query.valid) return null;
  for (const [start, end] of [[from, state.doc.length], [0, from]]) {
    const next = query.getCursor(state, start, end).next();
    if (!next.done) return next.value;
  }
  return null;
}

/**
 * What opening Find does to the query, from the selection: text selected on one line fills the
 * field (escaped in a regular expression); a selection over several lines turns "In selection" on
 * and keeps the last search. Any selection becomes the scope; with none, "In selection" is off.
 */
export function openingQuery(state: EditorState): { query: SearchQuery; scope: Scope | null } {
  const previous = findOptions(getSearchQuery(state));
  const { from, to, empty } = state.selection.main;
  const text = state.sliceDoc(from, to);
  const multiLine = text.includes("\n");
  const options: FindOptions = { ...previous, inSelection: multiLine };
  if (!empty && !multiLine && text.length <= PREFILL_MAX) options.search = previous.regexp ? escapeRegExp(text) : text;
  return { query: findQuery(options), scope: empty ? null : { from, to } };
}

/** The effects of opening Find: the query and the scope the selection gives (openingQuery). */
export function openingEffects(state: EditorState): StateEffect<unknown>[] {
  const { query, scope } = openingQuery(state);
  return [setSearchQuery.of(query), setScope.of(scope)];
}

/** Opens Find (or, open, moves to its field), with the query the selection gives. */
export function openFind(view: EditorView): void {
  const effects = openingEffects(view.state);
  if (!searchPanelOpen(view.state)) openSearchPanel(view);
  view.dispatch({ effects });
  const field = findField(view);
  field?.focus();
  field?.select();
}

/** Closes Find; the cursor goes back to the note, on the match last selected. */
export function closeFind(view: EditorView): boolean {
  if (!searchPanelOpen(view.state)) return false;
  closeSearchPanel(view);
  view.focus();
  return true;
}

/** The find field of the open bar. */
function findField(view: EditorView): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(`.find-bar[data-editor="${editorId(view)}"] [main-field]`);
}

/** Tells the bars of two editors apart (only one is open at a time, but no harm in being sure). */
const ids = new WeakMap<EditorView, string>();
function editorId(view: EditorView): string {
  let id = ids.get(view);
  if (!id) ids.set(view, (id = Math.random().toString(36).slice(2)));
  return id;
}

/** The scope, drawn while "In selection" is on and Find is open. */
const scopeMark = Decoration.mark({ class: "cm-findScope" });
const scopeHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.draw(view.state);
    }
    update(update: ViewUpdate) {
      this.decorations = this.draw(update.state);
    }
    draw(state: EditorState): DecorationSet {
      const scope = state.field(findScope, false);
      if (!scope || scope.from === scope.to || !searchPanelOpen(state) || !findOptions(getSearchQuery(state)).inSelection) return Decoration.none;
      return Decoration.set([scopeMark.range(scope.from, scope.to)]);
    }
  },
  { decorations: (v) => v.decorations },
);

const CHEVRON_UP =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>';
const CHEVRON_DOWN =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
const CLOSE =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
/** An arrow turning back into a line: replace this with that. */
const REPLACE =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h10a4 4 0 0 1 4 4v8"/><path d="m14 14 4 4 4-4"/></svg>';
/** Lines inside a dashed frame: only in the selection. */
const IN_SELECTION =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="3 3"/><path d="M7 9.5h10M7 14.5h7"/></svg>';

/** Whether the replace row shows, kept while the page is open: on a phone it starts hidden. */
let replaceShown: boolean | null = null;

/** Mod is Ctrl, or ⌘ on a Mac. */
export function isMac(): boolean {
  return /Mac/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent);
}

/**
 * The Find bar: the find field with its match count, previous and next, the options, and the
 * replace row. Its buttons never take the focus, so a phone's keyboard stays open.
 */
class FindPanel implements Panel {
  readonly top = true;
  readonly dom: HTMLElement;
  private readonly find: HTMLInputElement;
  private readonly replace: HTMLInputElement;
  private readonly count: HTMLElement;
  private readonly error: HTMLElement;
  private readonly toggles: Record<"caseSensitive" | "wholeWord" | "regexp" | "inSelection", HTMLButtonElement>;
  private readonly replaceToggle: HTMLButtonElement;
  private readonly actions: HTMLButtonElement[];
  /** Where typing in the field searches from: the cursor when Find opened. */
  private origin: number;

  constructor(private readonly view: EditorView) {
    const mod = isMac() ? "⌘" : "Ctrl+";
    const altEnter = isMac() ? "⌥⌘Enter" : "Ctrl+Alt+Enter";
    this.origin = view.state.selection.main.from;
    replaceShown ??= !matchMedia("(pointer: coarse)").matches;

    const button = (label: string, svg: string | null, text: string | null, run: () => void, cls = "find-button") => {
      const el = h("button", { type: "button", class: cls, title: label, "aria-label": label });
      if (svg) el.append(icon(svg));
      if (text) el.append(h("span", { class: "find-label", "aria-hidden": svg ? "true" : undefined }, text));
      el.addEventListener("click", () => el.getAttribute("aria-disabled") !== "true" && run());
      return el;
    };
    const toggle = (label: string, svg: string | null, text: string | null, key: keyof FindPanel["toggles"]) => {
      const el = button(label, svg, text, () => this.toggleOption(key), `find-button find-option find-${key}`);
      el.setAttribute("aria-pressed", "false");
      return el;
    };

    const countId = `find-count-${editorId(view)}`;
    this.find = h("input", {
      type: "text",
      class: "find-input",
      "main-field": "true",
      placeholder: t("find.find"),
      "aria-label": t("find.find"),
      "aria-describedby": countId,
      autocomplete: "off",
      autocapitalize: "off",
      autocorrect: "off",
      spellcheck: "false",
      enterkeyhint: "search",
    });
    this.replace = h("input", {
      type: "text",
      class: "find-input",
      placeholder: t("find.replaceWith"),
      "aria-label": t("find.replaceWith"),
      autocomplete: "off",
      autocapitalize: "off",
      autocorrect: "off",
      spellcheck: "false",
      enterkeyhint: "go",
    });
    this.count = h("span", { class: "find-count", id: countId });
    this.error = h("p", { class: "find-error", role: "alert" });

    this.toggles = {
      caseSensitive: toggle(t("find.matchCase"), null, "Aa", "caseSensitive"),
      wholeWord: toggle(t("find.wholeWords"), null, "ab", "wholeWord"),
      regexp: toggle(t("find.regexp"), null, ".*", "regexp"),
      inSelection: toggle(t("find.inSelection"), IN_SELECTION, null, "inSelection"),
    };
    this.replaceToggle = button(t("find.replace"), REPLACE, null, () => this.showReplace(!replaceShown), "find-button find-replace-toggle");
    const previous = button(t("find.previous", { keys: "Shift+Enter" }), CHEVRON_UP, null, () => this.move(findPrevious));
    const next = button(t("find.next", { keys: "Enter" }), CHEVRON_DOWN, null, () => this.move(findNext));
    const replaceOne = button(t("find.replaceOne", { keys: "Enter" }), null, t("find.replace"), () => this.replaceOne(), "find-button find-text-button");
    const replaceEvery = button(t("find.replaceAll", { keys: altEnter }), null, t("find.all"), () => this.replaceEvery(), "find-button find-text-button");
    this.actions = [previous, next, replaceOne, replaceEvery];
    const close = button(t("find.close", { keys: "Escape" }), CLOSE, null, () => closeFind(view));

    this.dom = h(
      "div",
      { class: "find-bar", role: "search", "aria-label": t("find.inNote"), "data-editor": editorId(view) },
      h("div", { class: "find-field find-search" }, this.find, this.count),
      h("div", { class: "find-group find-options" }, ...Object.values(this.toggles)),
      h("div", { class: "find-group find-nav" }, previous, next, this.replaceToggle, close),
      h("div", { class: "find-field find-replace" }, this.replace),
      h("div", { class: "find-group find-replace-actions" }, replaceOne, replaceEvery),
      this.error,
    );
    // Buttons never take the focus: a phone's keyboard stays open, and typing goes on in the field.
    for (const el of this.dom.querySelectorAll("button")) {
      el.addEventListener("pointerdown", (e) => e.preventDefault());
      el.addEventListener("mousedown", (e) => e.preventDefault());
    }

    this.find.addEventListener("input", () => this.typed());
    this.replace.addEventListener("input", () => this.setOptions({ replace: this.replace.value }));
    this.dom.addEventListener("keydown", (e) => this.key(e, mod));
    this.showReplace(replaceShown);
    this.refresh(view.state);
  }

  mount(): void {
    this.find.focus();
    this.find.select();
  }

  update(update: ViewUpdate): void {
    const changedQuery = getSearchQuery(update.state) !== getSearchQuery(update.startState);
    const changedScope = update.state.field(findScope, false) !== update.startState.field(findScope, false);
    if (changedQuery || changedScope || update.docChanged || update.selectionSet) this.refresh(update.state);
    // Find opened again (Mod+F) or a selection made in the note: search from there.
    if (update.transactions.some((tr) => tr.effects.some((e) => e.is(setScope)) || tr.isUserEvent("select.pointer"))) {
      this.origin = update.state.selection.main.from;
    }
  }

  private options(): FindOptions {
    return findOptions(getSearchQuery(this.view.state));
  }

  private setOptions(change: Partial<FindOptions>): void {
    this.view.dispatch({ effects: setSearchQuery.of(findQuery({ ...this.options(), ...change })) });
  }

  /** The field changed: the new query, and its first match from where Find opened. */
  private typed(): void {
    this.prefilled = false;
    const query = findQuery({ ...this.options(), search: this.find.value });
    const match = firstMatchFrom(this.view.state, query, this.origin);
    this.view.dispatch({
      effects: [setSearchQuery.of(query), ...(match ? [EditorView.scrollIntoView(match.from, { y: "center" })] : [])],
      selection: match ? EditorSelection.single(match.from, match.to) : undefined,
      userEvent: "select.search",
    });
  }

  private toggleOption(key: keyof FindPanel["toggles"]): void {
    const options = this.options();
    if (key === "inSelection" && !this.view.state.field(findScope, false)) return;
    const change: Partial<FindOptions> = { [key]: !options[key] };
    // The selection's text was put in the field as text: written as a pattern, it means the same.
    if (key === "regexp" && change.regexp && options.search && this.prefilled) change.search = escapeRegExp(options.search);
    this.prefilled = false;
    this.setOptions(change);
  }

  /** Whether the field still holds text put there from the selection, not typed. */
  private prefilled = false;

  private move(command: (view: EditorView) => boolean): void {
    if (!this.options().search || patternError(this.options())) return;
    command(this.view);
  }

  private replaceOne(): void {
    if (!this.options().search || patternError(this.options())) return;
    replaceNext(this.view);
  }

  private replaceEvery(): void {
    const query = getSearchQuery(this.view.state);
    if (!query.valid) return;
    const { count } = countMatches(this.view.state, query, Infinity);
    if (!count) return;
    replaceAll(this.view);
    showToast(t("find.replaced", { count }));
  }

  private showReplace(shown: boolean): void {
    replaceShown = shown;
    this.dom.classList.toggle("with-replace", shown);
    this.replaceToggle.setAttribute("aria-expanded", String(shown));
    this.replaceToggle.setAttribute("aria-pressed", String(shown));
    if (!shown && document.activeElement === this.replace) this.find.focus();
  }

  private key(e: KeyboardEvent, mod: string): void {
    const ctrl = mod === "⌘" ? e.metaKey : e.ctrlKey;
    const inReplace = e.target === this.replace;
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeFind(this.view);
    } else if (e.key === "Enter" && ctrl && e.altKey) {
      e.preventDefault();
      this.replaceEvery();
    } else if (e.key === "Enter" && !ctrl && !e.altKey) {
      e.preventDefault();
      if (inReplace && !e.shiftKey) this.replaceOne();
      else this.move(e.shiftKey ? findPrevious : findNext);
    } else if (e.key === "F3" || (ctrl && !e.altKey && e.key.toLowerCase() === "g")) {
      e.preventDefault();
      this.move(e.shiftKey ? findPrevious : findNext);
    } else if (ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
      // The browser's own find would miss the parts of the note not drawn: this field again.
      e.preventDefault();
      this.find.focus();
      this.find.select();
    }
  }

  /** Shows the state: the fields, the options, the count or the error, what can be pressed. */
  private refresh(state: EditorState): void {
    const query = getSearchQuery(state);
    const options = findOptions(query);
    if (this.find.value !== options.search) {
      this.find.value = options.search;
      this.prefilled = Boolean(options.search);
    }
    if (this.replace.value !== options.replace) this.replace.value = options.replace;
    for (const [key, el] of Object.entries(this.toggles) as [keyof FindPanel["toggles"], HTMLButtonElement][]) {
      el.setAttribute("aria-pressed", String(options[key]));
    }
    const scope = state.field(findScope, false);
    this.toggles.inSelection.setAttribute("aria-disabled", String(!scope || scope.from === scope.to));
    const error = patternError(options);
    this.error.textContent = error ? t("find.invalid", { error }) : "";
    this.find.toggleAttribute("aria-invalid", Boolean(error));
    const counted = options.search && !error ? countMatches(state, query) : null;
    this.count.textContent = counted ? countLabel(counted) : "";
    const none = !counted?.count;
    for (const el of this.actions) el.setAttribute("aria-disabled", String(none || (state.readOnly && el.classList.contains("find-text-button"))));
  }
}

export interface FindConfig {
  /** Where the bar goes: a place in the page outside the note (toolbar.ts). */
  host?: HTMLElement;
  /** The bar opened or closed (the toolbar's Find button shows it). */
  onToggle?: (open: boolean) => void;
}

/** Find and replace for the editor: the search state, the bar and where it goes, the scope. */
export function findExtension(config: FindConfig): Extension {
  return [
    search({
      top: true,
      literal: true,
      createPanel: (view) => new FindPanel(view),
      scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: "center" }),
    }),
    config.host ? panels({ topContainer: config.host }) : [],
    findScope,
    // Lowest: the scope's span wraps the matches', whose tint then shows over it.
    Prec.lowest(scopeHighlighter),
    EditorView.updateListener.of((update) => {
      const open = searchPanelOpen(update.state);
      if (open !== searchPanelOpen(update.startState)) config.onToggle?.(open);
    }),
  ];
}

export { findNext, findPrevious, searchPanelOpen };
