import MarkdownIt, { type Delimiter, type StateCore, type StateInline, type Token } from "markdown-it";
import { fileUrl, noteUrl, resolveRelative, resolveWikilink } from "./links";

/** What the renderer needs to know about the note being rendered. */
export interface RenderEnv {
  /** The note's path. */
  path: string;
  /** Every existing note's path, to resolve wikilinks. */
  notes: readonly string[];
}

/**
 * Markdown to HTML: CommonMark plus GFM (tables, strikethrough, autolinks, task lists), with
 * wikilinks and `==highlights==`. A new line inside a paragraph is shown as a line break, as
 * typed (`breaks`), rather than joined into one line as CommonMark does. Raw HTML in notes is
 * shown as text, never inserted into the page, so a note cannot run scripts; markdown-it also
 * refuses `javascript:` and similar link targets.
 */
export function createRenderer(): (source: string, env: RenderEnv) => string {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
  md.inline.ruler.before("link", "wikilink", wikilinkRule);
  md.inline.ruler.before("emphasis", "mark", markTokenize);
  md.inline.ruler2.before("emphasis", "mark", markPostProcess);
  md.core.ruler.after("inline", "task_list", taskListRule);
  md.renderer.rules.wikilink = (tokens, idx, _options, env) => {
    const { path, notes } = env as unknown as RenderEnv;
    const { target, text } = tokens[idx]!.meta as { target: string; text: string };
    const link = resolveWikilink(target, path, notes);
    const cls = link.exists ? "wikilink" : "wikilink missing";
    const title = link.exists ? "" : ` title="${md.utils.escapeHtml(`${link.path} does not exist yet`)}"`;
    return `<a href="${md.utils.escapeHtml(noteUrl(link.path))}" class="${cls}" data-nav${title}>${md.utils.escapeHtml(text)}</a>`;
  };

  const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const href = String(token.attrGet("href") ?? "");
    const local = resolveRelative(href, (env as unknown as RenderEnv).path);
    if (local !== null) {
      if (local.toLowerCase().endsWith(".md")) {
        token.attrSet("href", noteUrl(local.slice(0, -3)));
        token.attrSet("data-nav", "");
      } else token.attrSet("href", fileUrl(local));
    } else if (/^https?:/i.test(href)) {
      token.attrSet("target", "_blank");
      token.attrSet("rel", "noopener noreferrer");
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  const defaultImage = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const local = resolveRelative(String(token.attrGet("src") ?? ""), (env as unknown as RenderEnv).path);
    if (local !== null) token.attrSet("src", fileUrl(local));
    token.attrSet("loading", "lazy");
    return defaultImage(tokens, idx, options, env, self);
  };

  return (source, env) => md.render(source, { ...env });
}

const EQUALS = 0x3d;

/**
 * `==highlight==`, rendered as `<mark>`. The same delimiter rules as GFM strikethrough (`~~`),
 * which markdown-it implements: this is its algorithm with `=` as the marker, so highlights nest
 * with emphasis and links the same way.
 */
function markTokenize(state: StateInline, silent: boolean): boolean {
  if (silent || state.src.charCodeAt(state.pos) !== EQUALS) return false;
  const scanned = state.scanDelims(state.pos, true);
  let len = scanned.length;
  if (len < 2) return false;
  if (len % 2) {
    state.push("text", "", 0).content = "=";
    len--;
  }
  for (let i = 0; i < len; i += 2) {
    state.push("text", "", 0).content = "==";
    state.delimiters.push({
      marker: EQUALS,
      length: 0,
      token: state.tokens.length - 1,
      end: -1,
      open: scanned.can_open,
      close: scanned.can_close,
    } as Delimiter);
  }
  state.pos += scanned.length;
  return true;
}

function markDelimiters(state: StateInline, delimiters: Delimiter[]): void {
  const loneMarkers: number[] = [];
  for (const start of delimiters) {
    if (start.marker !== EQUALS || start.end === -1) continue;
    const end = delimiters[start.end]!;
    Object.assign(state.tokens[start.token]!, { type: "mark_open", tag: "mark", nesting: 1, markup: "==", content: "" });
    Object.assign(state.tokens[end.token]!, { type: "mark_close", tag: "mark", nesting: -1, markup: "==", content: "" });
    const before = state.tokens[end.token - 1]!;
    if (before.type === "text" && before.content === "=") loneMarkers.push(end.token - 1);
  }
  // A lone `=` left next to a closing marker belongs outside the highlight (`===a==` is `=` + mark).
  while (loneMarkers.length) {
    const i = loneMarkers.pop()!;
    let j = i + 1;
    while (j < state.tokens.length && state.tokens[j]!.type === "mark_close") j++;
    j--;
    if (i !== j) [state.tokens[i], state.tokens[j]] = [state.tokens[j]!, state.tokens[i]!];
  }
}

function markPostProcess(state: StateInline): boolean {
  markDelimiters(state, state.delimiters);
  for (const meta of state.tokens_meta) if (meta?.delimiters) markDelimiters(state, meta.delimiters);
  return true;
}

/** `[[target]]` and `[[target|text]]`, on one line. */
function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x5b || state.src.charCodeAt(start + 1) !== 0x5b) return false;
  const end = state.src.indexOf("]]", start + 2);
  if (end < 0) return false;
  const inner = state.src.slice(start + 2, end);
  if (!inner.trim() || /[\n[\]]/.test(inner)) return false;
  if (!silent) {
    const bar = inner.indexOf("|");
    const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
    const text = (bar < 0 ? inner : inner.slice(bar + 1)).trim() || target;
    const token = state.push("wikilink", "", 0);
    token.meta = { target, text };
  }
  state.pos = end + 2;
  return true;
}

/**
 * GFM task list items: `- [ ]`, `* [x]`, `1. [ ]`. The checkbox carries the item's source line
 * (`data-line`), so checking it in view mode changes that line of the note (tasks.ts).
 */
function taskListRule(state: StateCore): void {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]!;
    if (inline.type !== "inline" || tokens[i - 1]!.type !== "paragraph_open" || tokens[i - 2]!.type !== "list_item_open") {
      continue;
    }
    const first = inline.children?.[0];
    const match = first?.type === "text" ? /^\[([ xX])\](?: |$)/.exec(first.content) : null;
    if (!first || !match) continue;
    first.content = first.content.slice(match[0].length);
    const box = new state.Token("html_inline", "", 0);
    const line = tokens[i - 2]!.map?.[0] ?? -1;
    box.content = `<input type="checkbox" class="task-checkbox" data-line="${line}"${match[1] === " " ? "" : " checked"}> `;
    inline.children!.unshift(box);
    addClass(tokens[i - 2]!, "task-list-item");
    for (let j = i - 3; j >= 0; j--) {
      const t = tokens[j]!;
      if ((t.type === "bullet_list_open" || t.type === "ordered_list_open") && t.level === tokens[i - 2]!.level - 1) {
        addClass(t, "contains-task-list");
        break;
      }
    }
  }
}

function addClass(token: Token, cls: string): void {
  const current = token.attrGet("class") === null ? null : String(token.attrGet("class"));
  if (!current?.split(" ").includes(cls)) token.attrSet("class", current ? `${current} ${cls}` : cls);
}
