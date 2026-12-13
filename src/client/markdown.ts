import { mapUrl, parseLocation } from "../shared/location";
import { knownMapsUrl } from "./maps";
import { attributeUrl, fileUrl, headingSlug, isImageName, noteUrl, resolveEmbed, resolveRelative, resolveWikilink, resolveWikilinkFile, tagUrl, wikilinkHeading, wikilinkPath } from "../shared/links";
import { createParser, type EmbedMeta } from "../shared/markdown-parse";
import { widgetKind } from "../shared/widgets";
import { isCalcFence } from "../shared/math";
import { dueState } from "../shared/values";
import type { Token } from "markdown-it";
import type { InlineTag } from "../shared/html-tags";

/** A token's nesting: 1 opens, -1 closes, 0 neither. */
type Nesting = 1 | 0 | -1;

/** Whether text touches a hashtag's or attribute's pill (markdown-parse.ts, `touching`). */
type Touching = { touchesStart?: boolean; touchesEnd?: boolean };

/**
 * Classes for a pill with text right against it: its background then keeps within its
 * characters on that side (styles.css), rather than painting over the character before it.
 */
function touchClasses({ touchesStart, touchesEnd }: Touching): string {
  return (touchesStart ? " touches-start" : "") + (touchesEnd ? " touches-end" : "");
}

/** What the renderer needs to know about the note being rendered. */
export interface RenderEnv {
  /** The note's path. */
  path: string;
  /** Every existing note's path, to resolve wikilinks. */
  notes: readonly string[];
  /** Every other file in the notes folder, with its extension, to resolve embeds (`![[file]]`) and wikilinks to files. */
  files?: readonly string[];
  /** The time due dates are coloured against (`[due: …]`); now by default. */
  now?: Date;
  /** The address `[location: …]` opens, with `{lat}` and `{lon}`; config.yaml's by default (maps.ts). */
  maps?: string;
}

/**
 * Markdown to HTML: CommonMark plus GFM (tables, strikethrough, autolinks, task lists), with
 * wikilinks, embeds (`![[file]]`), hashtags and attributes (both links to their search) and `==highlights==`. A new
 * line inside a paragraph is shown as a line break, as typed (`breaks`), rather than joined into
 * one line as CommonMark does. Raw HTML in notes is shown as text, never inserted into the page,
 * so a note cannot run scripts, except a few tags without attributes (html-tags.ts), which the
 * renderer writes itself; markdown-it also refuses `javascript:` and similar link targets.
 */
export function createRenderer(): (source: string, env: RenderEnv) => string {
  const md = createParser();
  // A wikilink to a note, or to an attachment by its name (`[[report.pdf]]`, links.ts): a plain
  // link to the file, never shown in place, even for an image (that is `![[…]]`).
  md.renderer.rules.wikilink = (tokens, idx, _options, env) => {
    const { path, notes, files } = env as unknown as RenderEnv;
    const { target, text } = tokens[idx]!.meta as { target: string; text: string };
    const file = resolveWikilinkFile(target, path, files ?? []);
    if (file) return `<a href="${md.utils.escapeHtml(fileUrl(file))}" class="file-link">${md.utils.escapeHtml(text)}</a>`;
    // With a heading (`[[Note#Heading]]`), the note opens at that section (note-view.ts). A link
    // to a heading of this very note (`[[#Heading]]`) is an in-page link: no navigation.
    const heading = wikilinkHeading(target);
    const hash = heading ? `#${encodeURIComponent(headingSlug(heading))}` : "";
    if (!wikilinkPath(target)) {
      return `<a href="${md.utils.escapeHtml(hash || "#")}" class="wikilink">${md.utils.escapeHtml(text)}</a>`;
    }
    const link = resolveWikilink(target, path, notes);
    const cls = link.exists ? "wikilink" : "wikilink missing";
    const title = link.exists ? "" : ` title="${md.utils.escapeHtml(`${link.path} does not exist yet`)}"`;
    return `<a href="${md.utils.escapeHtml(noteUrl(link.path) + hash)}" class="${cls}" data-nav${title}>${md.utils.escapeHtml(text)}</a>`;
  };

  // An embed (`![[file]]`), resolved by name among the files (links.ts): an image is shown, any
  // other file is a link to it, both through /api/file. A missing file is its name, dimmed, and
  // nothing is fetched.
  md.renderer.rules.embed = (tokens, idx, _options, env) => {
    const { path, files } = env as unknown as RenderEnv;
    const { target, alt, width, height } = tokens[idx]!.meta as EmbedMeta;
    const e = md.utils.escapeHtml;
    const file = resolveEmbed(target, path, files ?? []);
    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    const text = alt || name;
    if (!file.exists) return `<span class="embed-missing" title="${e(`${file.path} is not in the notes folder`)}">${e(text)}</span>`;
    const src = e(fileUrl(file.path));
    if (!isImageName(file.path)) return `<a href="${src}">${e(text)}</a>`;
    const size = (width ? ` width="${width}"` : "") + (height ? ` height="${height}"` : "");
    return `<img src="${src}" alt="${e(alt || name.replace(/\.[^.]*$/, ""))}"${size} loading="lazy">`;
  };

  // A hashtag is a link to the search for it, shown as a pill (styles.css).
  md.renderer.rules.hashtag = (tokens, idx) => {
    const { tag, ...sides } = tokens[idx]!.meta as { tag: string } & Touching;
    return `<a href="${md.utils.escapeHtml(tagUrl(tag))}" class="hashtag${touchClasses(sides)}" data-nav>#${md.utils.escapeHtml(tag)}</a>`;
  };

  // Math (Requirements: 48): written as typed, with its TeX for math-render.ts, which typesets it
  // while `math.enabled` is on; off, offline or unreadable, the source stays (styles.css keeps a
  // display formula's lines).
  md.renderer.rules.math_inline = (tokens, idx) => {
    const tex = tokens[idx]!.content;
    return `<span class="math-inline" data-tex="${md.utils.escapeHtml(tex)}">${md.utils.escapeHtml(`$${tex}$`)}</span>`;
  };
  md.renderer.rules.math_block = (tokens, idx) => {
    const token = tokens[idx]!;
    const e = md.utils.escapeHtml;
    return `<div class="math-display" data-line="${token.map?.[0] ?? ""}" data-tex="${e(token.content)}">${e(token.markup)}</div>\n`;
  };

  // An attribute is a link to the search for its value, shown as a pill (styles.css): the
  // name, dimmed, then the value, without the brackets.
  // A due date is coloured by how soon it is (`due-overdue`, `due-today`, `due-tomorrow`,
  // `due-soon`: within a week), on this device's date; styles.css leaves ticked tasks plain.
  // A location opens a map instead (`maps` in config.yaml): a search for the same coordinates
  // would find nothing more.
  md.renderer.rules.attribute = (tokens, idx, _options, env) => {
    const { name, value, ...sides } = tokens[idx]!.meta as { name: string; value: string } & Touching;
    const e = md.utils.escapeHtml;
    const place = name.toLowerCase() === "location" ? parseLocation(value) : null;
    if (place) {
      const url = mapUrl(place, (env as unknown as RenderEnv).maps ?? knownMapsUrl());
      return `<a href="${e(url)}" target="_blank" rel="noopener noreferrer" class="attribute attribute-location${touchClasses(sides)}" title="Open in a map"><span class="attribute-name">${e(name)}:</span> <span class="attribute-value">${e(value)}</span></a>`;
    }
    const due = name.toLowerCase() === "due" ? dueState(value, (env as unknown as RenderEnv).now ?? new Date()) : null;
    // A short value (a date, a number, a word or two) stays on one line: `2026-12-10` must not
    // break after a hyphen. A long one may wrap, so it never overflows a phone screen.
    const short = value.length <= 24 ? ' class="attribute-value"' : "";
    return `<a href="${e(attributeUrl(name, value))}" class="attribute${due ? ` due-${due}` : ""}${touchClasses(sides)}" data-nav><span class="attribute-name">${e(name)}:</span> <span${short}>${e(value)}</span></a>`;
  };

  // The allowed HTML tags (html-tags.ts), written by the renderer from their name: nothing of
  // what the note wrote goes through but `<abbr>`'s title, escaped. Comments are not shown.
  md.renderer.rules.html_tag = (tokens, idx) => {
    const { name, closing, title } = tokens[idx]!.meta as InlineTag;
    if (closing) return `</${name}>`;
    return title === undefined ? `<${name}>` : `<${name} title="${md.utils.escapeHtml(title)}">`;
  };
  md.renderer.rules.html_comment = () => "";
  md.renderer.rules.comment_break = () => "";

  // Bold written with `**` is in full black or white (styles.css); `__` keeps the softer colour.
  md.renderer.rules.strong_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]!;
    if (token.markup === "**") token.attrJoin("class", "bold");
    return self.renderToken(tokens, idx, options);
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

  // A ```query or ```tags block is a widget (widgets.ts): a placeholder carrying its kind,
  // settings and text, filled once the note is on the page (widget-view.ts). Other blocks are code.
  const defaultFence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const kind = widgetKind(token.info);
    // A calculation's options (```calc precision=2), for math-render.ts: the class keeps only its first word.
    if (!kind && isCalcFence(token.info)) token.attrSet("data-info", token.info.trim());
    if (!kind) return defaultFence(tokens, idx, options, env, self);
    const e = md.utils.escapeHtml;
    return (
      `<div class="widget" data-kind="${kind}" data-line="${e(String(token.attrGet("data-line") ?? ""))}" data-info="${e(token.info.trim())}"` +
      ` data-query="${e(token.content)}"><p class="muted widget-status">Loading…</p></div>\n`
    );
  };

  md.core.ruler.push("done_last", (state) => {
    if (hasDoneLast(state.tokens)) doneLast(state.tokens, state.Token);
  });

  // Every block (paragraph, heading, list item, table row, quote, code) carries the source line
  // it starts on, from 0, so a link to a line (`#L23`) can scroll to it (note-view.ts).
  md.core.ruler.push("source_lines", (state) => {
    for (const token of state.tokens) {
      if (token.map && (token.nesting === 1 || token.type === "fence" || token.type === "code_block")) {
        token.attrSet("data-line", String(token.map[0]));
      }
    }
  });

  // Every heading carries its anchor (headingSlug), so the table of contents (toc.ts) and links
  // to a section (`#raised-beds`, `[[Note#Raised beds]]`) can scroll to it. An attribute of its
  // own, not `id`: a heading could otherwise take the id of one of the app's elements.
  md.core.ruler.push("heading_anchors", (state) => {
    const used = new Set<string>();
    state.tokens.forEach((token, i) => {
      if (token.type !== "heading_open") return;
      token.attrSet("data-anchor", uniqueAnchor(headingSlug(inlineText(state.tokens[i + 1]?.children ?? [])), used));
    });
  });

  return (source, env) => md.render(source, { ...env });
}

/**
 * Whether the note has `[tasks: done last]` (Requirements: 45): an attribute of the note, so
 * outside list items (in the text, a heading or its frontmatter), any case, spaces as typed.
 */
function hasDoneLast(tokens: readonly Token[]): boolean {
  let depth = 0;
  for (const token of tokens) {
    if (token.type === "list_item_open") depth++;
    else if (token.type === "list_item_close") depth--;
    else if (depth === 0 && token.type === "inline") {
      for (const child of token.children ?? []) {
        if (child.type !== "attribute") continue;
        const { name, value } = child.meta as { name: string; value: string };
        if (name.toLowerCase() === "tasks" && value.trim().replace(/\s+/g, " ").toLowerCase() === "done last") return true;
      }
    }
  }
  return false;
}

/** How many closed tasks a list shows before folding them (doneLast). */
const DONE_FOLD_MIN = 5;

/**
 * Closed tasks last (Requirements: 45): in every bulleted list, at every depth, the done and
 * cancelled tasks move after the other items, each group keeping the note's order, so an item
 * unticked goes back to its place. An item moves with its sub-items. Numbered lists keep their
 * order, which their numbers tell; lists without tasks are left as they are. Only what is shown changes: each checkbox keeps its source
 * line, so ticking still changes the right line, and the note itself is never reordered. Each
 * list reordered is marked `done-last`, so a tick there draws the note again (note-view.ts).
 *
 * From DONE_FOLD_MIN closed items in a list, they are folded: a last item (`done-fold`, not a
 * list item for the token stream, so the lists around it still pair their items) holding a
 * closed `<details>`, its summary their count (`5 done`), and a list of them inside.
 */
function doneLast(tokens: Token[], TokenClass: new (type: string, tag: string, nesting: Nesting) => Token): void {
  /** The index of the token closing the one opened at `i`. */
  const closing = (i: number) => {
    const type = tokens[i]!.type.replace(/_open$/, "_close");
    let j = i + 1;
    while (!(tokens[j]!.type === type && tokens[j]!.level === tokens[i]!.level)) j++;
    return j;
  };
  const lists = tokens.flatMap((t, i) => (t.type === "bullet_list_open" && String(t.attrGet("class") ?? "").includes("contains-task-list") ? [i] : []));
  // From the last: reordering a list moves only tokens inside it, so the lists before it keep
  // their places, and the lists inside it, already done, move whole.
  for (const start of lists.reverse()) {
    const end = closing(start);
    const open: Token[][] = [];
    const closed: Token[][] = [];
    for (let i = start + 1; i < end; ) {
      const next = closing(i) + 1;
      const box = tokens[i + 1]?.type === "paragraph_open" ? tokens[i + 2]?.children?.[0] : undefined;
      const isClosed = box?.type === "html_inline" && box.content.startsWith('<input type="checkbox" class="task-checkbox"') && box.content.includes(" checked");
      (isClosed ? closed : open).push(tokens.slice(i, next));
      i = next;
    }
    tokens[start]!.attrJoin("class", "done-last");
    if (closed.length >= DONE_FOLD_MIN) {
      const level = tokens[start]!.level;
      const token = (type: string, tag: string, nesting: Nesting, depth: number) =>
        Object.assign(new TokenClass(type, tag, nesting), { level: level + depth, block: true });
      const count = Object.assign(new TokenClass("text", "", 0), { content: `${closed.length} done` });
      const summary = Object.assign(token("inline", "", 0, 4), { content: count.content, children: [count] });
      const fold = token("done_fold_open", "li", 1, 1);
      fold.attrSet("class", "done-fold");
      const list = token("done_fold_list_open", "ul", 1, 3);
      list.attrSet("class", "contains-task-list");
      // The closed items sit two levels deeper, inside the fold's list.
      for (const t of closed.flat()) t.level += 3;
      tokens.splice(start + 1, end - start - 1, ...open.flat(), fold, token("details_open", "details", 1, 2), token("summary_open", "summary", 1, 3), summary,
        token("summary_close", "summary", -1, 3), list, ...closed.flat(), token("done_fold_list_close", "ul", -1, 3), token("details_close", "details", -1, 2), token("done_fold_close", "li", -1, 1));
    } else if (closed.length && open.length) tokens.splice(start + 1, end - start - 1, ...open.flat(), ...closed.flat());
  }
}

/** `slug`, or the first of `slug-1`, `slug-2`… not in `used` (which it joins), as GitHub numbers them. */
export function uniqueAnchor(slug: string, used: Set<string>): string {
  let anchor = slug;
  for (let n = 1; used.has(anchor); n++) anchor = `${slug}-${n}`;
  used.add(anchor);
  return anchor;
}

/** A heading's text as shown: what its tokens display, without Markdown marks. */
function inlineText(tokens: readonly Token[]): string {
  let text = "";
  for (const t of tokens) {
    if (t.type === "text" || t.type === "code_inline" || t.type === "html_inline") text += t.content;
    else if (t.type === "softbreak" || t.type === "hardbreak") text += " ";
    else if (t.type === "wikilink") text += (t.meta as { text: string }).text;
    else if (t.type === "hashtag") text += `#${(t.meta as { tag: string }).tag}`;
    else if (t.type === "attribute") text += (t.meta as { value: string }).value;
    else if (t.type === "image") text += inlineText(t.children ?? []);
  }
  return text;
}
