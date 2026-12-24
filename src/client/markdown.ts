import { t } from "../shared/i18n";
import { mapUrl, parseLocation } from "../shared/location";
import { knownMapsUrl } from "./maps";
import { FOLD_CHEVRON_HTML } from "./fold";
import { attributeUrl, fileUrl, headingSlug, isImageName, noteUrl, resolveEmbed, resolveEmbedNote, resolveRelative, resolveWikilink, resolveWikilinkFile, tagUrl, wikilinkHeading, wikilinkPath } from "../shared/links";
import { createItemParser, createParser, type EmbedMeta } from "../shared/markdown-parse";
import { widgetKind } from "../shared/widgets";
import { listBlocks } from "../shared/list-block";
import { isCalcFence } from "../shared/math";
import { isQrFence } from "../shared/qr-block";
import { dueState } from "../shared/values";
import type { Token } from "markdown-it";
import type { InlineTag } from "../shared/html-tags";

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
  /**
   * Every fenced block shown as written, fences and info string included, rather than as a widget,
   * diagram, formula or coloured code: a page that does not draw them (an earlier version).
   */
  fencesAsWritten?: boolean;
}

/** A link by name to a note (`[[Note]]`, or `![[Note]]` that reaches no file), marked when the note is missing. */
function noteLink(md: ReturnType<typeof createParser>, target: string, text: string, path: string, notes: readonly string[]): string {
  const e = md.utils.escapeHtml;
  // With a heading (`[[Note#Heading]]`), the note opens at that section (note-view.ts). A link
  // to a heading of this very note (`[[#Heading]]`) is an in-page link: no navigation.
  const heading = wikilinkHeading(target);
  const hash = heading ? `#${encodeURIComponent(headingSlug(heading))}` : "";
  if (!wikilinkPath(target)) return `<a href="${e(hash || "#")}" class="wikilink">${e(text)}</a>`;
  const link = resolveWikilink(target, path, notes);
  const cls = link.exists ? "wikilink" : "wikilink missing";
  const title = link.exists ? "" : ` title="${e(t("note.missingLink", { name: link.path }))}"`;
  return `<a href="${e(noteUrl(link.path) + hash)}" class="${cls}" data-nav${title}>${e(text)}</a>`;
}

/** How links are written, in notes and in list blocks' items: to notes, to files and to other sites. */
function linkRules(md: ReturnType<typeof createParser>): void {
  // A wikilink to a note, or to an attachment by its name (`[[report.pdf]]`, links.ts): a plain
  // link to the file, never shown in place, even for an image (that is `![[…]]`).
  md.renderer.rules.wikilink = (tokens, idx, _options, env) => {
    const { path, notes, files } = env as unknown as RenderEnv;
    const { target, text } = tokens[idx]!.meta as { target: string; text: string };
    const file = resolveWikilinkFile(target, path, files ?? []);
    if (file) return `<a href="${md.utils.escapeHtml(fileUrl(file))}" class="file-link">${md.utils.escapeHtml(text)}</a>`;
    return noteLink(md, target, text, path, notes);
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
}

/**
 * A list block's item to HTML (list-view.ts): its few inline marks and its links, as in the note.
 * The parser (createItemParser) allows no HTML or other markup, so the output is only those tags.
 */
export function createItemRenderer(): (text: string, env: RenderEnv) => string {
  const md = createItemParser();
  linkRules(md);
  return (text, env) => md.renderInline(text, { ...env });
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
  // A folded section's title: a fold's row like every other in the app (fold.ts), its text in a
  // span (a flex row would drop the spaces around bold or a link in it), the chevron at the right.
  md.renderer.rules.summary_open = (tokens, idx, options, _env, self) => {
    tokens[idx]!.attrJoin("class", "fold-row");
    return self.renderToken(tokens, idx, options) + "<span>";
  };
  md.renderer.rules.summary_close = () => `</span>${FOLD_CHEVRON_HTML}</summary>\n`;
  linkRules(md);

  // An embed (`![[file]]`), resolved by name among the files (links.ts): an image is shown, any
  // other file is a link to it, both through /api/file. A note's name (`![[Note]]`, Obsidian's
  // transclusion, not built) is a link to the note. A missing file is its name, dimmed, and
  // nothing is fetched.
  md.renderer.rules.embed = (tokens, idx, _options, env) => {
    const { path, notes, files } = env as unknown as RenderEnv;
    const { target, alt, width, height } = tokens[idx]!.meta as EmbedMeta;
    const e = md.utils.escapeHtml;
    const file = resolveEmbed(target, path, files ?? []);
    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    const text = alt || name;
    if (resolveEmbedNote(target, path, files ?? [], notes).exists) return noteLink(md, target, alt || target, path, notes);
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

  // An icon (Requirements: 51): an empty place one line high, which icon-draw.ts fills with the
  // icon's SVG once its set is loaded, or with the text as written when it cannot (an unknown
  // name, offline). Empty until then, so the table of contents and the word count leave it out.
  md.renderer.rules.icon = (tokens, idx) => {
    const { name, outline } = tokens[idx]!.meta as { name: string; outline: boolean };
    const label = md.utils.escapeHtml(name.replaceAll("-", " ") + (outline ? " outline" : ""));
    return `<span class="note-icon" data-icon="${md.utils.escapeHtml(name)}"${outline ? ` data-outline=""` : ""} role="img" aria-label="${label}"></span>`;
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

  const defaultImage = md.renderer.rules.image!;
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const local = resolveRelative(String(token.attrGet("src") ?? ""), (env as unknown as RenderEnv).path);
    if (local !== null) token.attrSet("src", fileUrl(local));
    token.attrSet("loading", "lazy");
    return defaultImage(tokens, idx, options, env, self);
  };

  // A ```query, ```tags or ```list block is a widget (widgets.ts): a placeholder carrying its
  // kind, settings and text, filled once the note is on the page (widget-view.ts). Other blocks
  // are code. A list block at the top of the note has its number (list-block.ts, listBlocks), to
  // be changed from view mode; elsewhere it is drawn read only.
  const defaultFence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    if ((env as unknown as RenderEnv).fencesAsWritten) {
      const e = md.utils.escapeHtml;
      return `<pre class="fence-as-written"><code>${e(`${token.markup}${token.info}\n${token.content}${token.markup}`)}</code></pre>\n`;
    }
    const kind = widgetKind(token.info);
    // A calculation's options (```calc precision=2), for math-render.ts, and a QR code's, for
    // qr-block.ts: the class keeps only its first word.
    if (!kind && (isCalcFence(token.info) || isQrFence(token.info))) token.attrSet("data-info", token.info.trim());
    if (!kind) return defaultFence(tokens, idx, options, env, self);
    const e = md.utils.escapeHtml;
    const block = kind === "list" ? listBlocks(tokens).indexOf(token) : -1;
    return (
      `<div class="widget${kind === "list" ? " list-widget" : ""}" data-kind="${kind}" data-line="${e(String(token.attrGet("data-line") ?? ""))}" data-info="${e(token.info.trim())}"` +
      `${block >= 0 ? ` data-block="${block}"` : ""} data-query="${e(token.content)}">${kind === "list" ? "" : '<p class="muted widget-status">Loading…</p>'}</div>\n`
    );
  };

  // An empty item at the end of a list (`- `, `1. `, or `- [ ]` with nothing after it: often what
  // Enter leaves when a note is left mid-list) is not shown; a list of only those, not at all.
  // Only in view: the note keeps the line, and items inside a list stay as written.
  md.core.ruler.push("trailing_empty_items", (state) => dropTrailingEmptyItems(state.tokens));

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

/** Whether the tokens inside a list item show nothing: no text, at most a task's empty box. */
function emptyItem(inside: Token[]): boolean {
  if (!inside.length) return true;
  if (inside.length !== 3 || inside[0]!.type !== "paragraph_open" || inside[1]!.type !== "inline") return false;
  return (inside[1]!.children ?? []).every(
    (c) => (c.type === "text" && !c.content.trim()) || (c.type === "html_inline" && c.content.includes("task-checkbox")) || c.type === "softbreak",
  );
}

/**
 * Takes out the empty items at the end of each list (emptyItem), innermost lists first so a
 * list's last item emptied that way counts too; a list left with no items goes as well.
 */
export function dropTrailingEmptyItems(tokens: Token[]): void {
  // Forward: an inner list closes before the list holding it.
  for (let close = 0; close < tokens.length; close++) {
    const t = tokens[close]!;
    if (t.type !== "bullet_list_close" && t.type !== "ordered_list_close") continue;
    // Its items, from the last: list_item_open … list_item_close at the level below the list.
    let end = close;
    while (tokens[end - 1]?.type === "list_item_close") {
      const itemClose = end - 1;
      let itemOpen = itemClose - 1;
      while (!(tokens[itemOpen]!.type === "list_item_open" && tokens[itemOpen]!.level === tokens[itemClose]!.level)) itemOpen--;
      if (!emptyItem(tokens.slice(itemOpen + 1, itemClose))) break;
      tokens.splice(itemOpen, itemClose - itemOpen + 1);
      end = itemOpen;
    }
    // No item left: the list goes too, and the next token is where it was.
    const open = end - 1;
    if (tokens[open]?.type === "bullet_list_open" || tokens[open]?.type === "ordered_list_open") {
      tokens.splice(open, 2);
      close = open - 1;
    } else close = end;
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
