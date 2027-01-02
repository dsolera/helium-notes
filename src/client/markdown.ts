import { t } from "../shared/i18n";
import { mapUrl, parseLocation } from "../shared/location";
import { knownMapsUrl } from "./maps";
import { FOLD_CHEVRON_HTML } from "./fold";
import { withThisNote } from "../shared/query";
import { attributeUrl, fileUrl, headingSlug, isExternal, isImageName, noteUrl, resolveEmbed, resolveEmbedNote, resolveRelative, resolveWikilink, resolveWikilinkFile, searchUrl, tagUrl, wikilinkHeading, wikilinkPath } from "../shared/links";
import { createParser, type EmbedMeta } from "../shared/markdown-parse";
import { widgetKind } from "../shared/widgets";
import { checklists, type Checklist } from "../shared/checklist";
import { isCalcFence } from "../shared/math";
import { isQrFence } from "../shared/qr-block";
import { dueState, parseDate } from "../shared/values";
import { parseVideo, VIDEO_SITES, watchUrl, type Video } from "../shared/video";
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
   * diagram, formula or coloured code, and a checklist as the list it is written as: a page that
   * does not draw them (an earlier version).
   */
  fencesAsWritten?: boolean;
  /**
   * The notes being shown, one in the other: the note on the page, then each one embedded down to
   * this one. With it, a note embedded alone on its line is left as a placeholder for
   * note-embeds.ts to fill, and a video is a card to play it (video-embeds.ts); without it (an
   * earlier version), they are links.
   */
  embeddedIn?: readonly string[];
}

/** How many levels of notes embedded in one another are shown; deeper ones are links. */
export const EMBED_DEPTH = 3;

/** What a `note_embed` token carries (embedBlocks): the note, the section after `#`, and its title. */
type NoteEmbedMeta = { path: string; section: string; target: string; title: string };

/** What a `video_embed` token carries (embedBlocks): the video and its title. */
type VideoEmbedMeta = { video: Video; title: string };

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

const PLAY_MARK = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a.5.5 0 0 0 .77.42l10-6.5a.5.5 0 0 0 0-.84l-10-6.5A.5.5 0 0 0 8 5.5z"/></svg>';

const SEARCH_MARK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';

/** How links are written: to notes, to files and to other sites. */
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

  // A link to a search (Requirements: 61), told apart by a magnifier; `this` in a link term is this note, as in a widget.
  md.renderer.rules.search_link = (tokens, idx, _options, env) => {
    const e = md.utils.escapeHtml;
    const { query, text } = tokens[idx]!.meta as { query: string; text: string };
    const title = text === query ? "" : ` title="${e(query)}"`;
    return `<a href="${e(searchUrl(withThisNote(query, (env as unknown as RenderEnv).path)))}" class="search-link" data-nav${title}>${SEARCH_MARK}${e(text)}</a>`;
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
  // other file is a link to it, both through /api/file. A note's name (`![[Note]]`) is a
  // link to the note where its text is not shown in place (embedBlocks, below). A missing file is its name, dimmed, and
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

  // A note embedded alone on its line: its place, with the link to it as its title, which
  // note-embeds.ts fills with its text.
  md.renderer.rules.note_embed = (tokens, idx, _options, env) => {
    const { path: from, notes } = env as unknown as RenderEnv;
    const token = tokens[idx]!;
    const { path, section, target, title } = token.meta as NoteEmbedMeta;
    const e = md.utils.escapeHtml;
    return (
      `<section class="note-embed" data-line="${token.map?.[0] ?? ""}" data-path="${e(path)}"${section ? ` data-section="${e(section)}"` : ""} aria-label="${e(title)}">` +
      `<p class="note-embed-title">${noteLink(md, target, title, from, notes)}</p></section>\n`
    );
  };

  // A video alone on its line (Requirements: 68): a card, which asks nothing of the site until
  // tapped (video-embeds.ts), and a link to it, its address built from the parts read.
  md.renderer.rules.video_embed = (tokens, idx) => {
    const token = tokens[idx]!;
    const { video, title } = token.meta as VideoEmbedMeta;
    const e = md.utils.escapeHtml;
    const site = VIDEO_SITES[video.site];
    return (
      `<div class="video-embed" data-line="${token.map?.[0] ?? ""}">` +
      `<button type="button" class="video-embed-play" aria-label="${e(t("video.play", { title, site }))}">${PLAY_MARK}<span class="video-embed-title">${e(title)}</span><span class="video-embed-site">${site}</span></button>` +
      `<a href="${e(watchUrl(video))}" target="_blank" rel="noopener noreferrer" class="video-embed-open">${e(t("video.open", { site }))}</a></div>\n`
    );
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
    const date = name.toLowerCase() === "due" ? parseDate(value) : null;
    const due = date && dueState(date, (env as unknown as RenderEnv).now ?? new Date());
    // A short value (a date, a number, a word or two) stays on one line: `2026-12-10` must not
    // break after a hyphen. A long one may wrap, so it never overflows a phone screen.
    const short = value.length <= 24 ? ' class="attribute-value"' : "";
    return `<a href="${e(attributeUrl(name, value))}" class="attribute${due ? ` due-${due}` : ""}${touchClasses(sides)}"${date ? ` data-due-date="${date}"` : ""} data-nav><span class="attribute-name">${e(name)}:</span> <span${short}>${e(value)}</span></a>`;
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
    // A video beside other text: a link to it, never asked for as an image.
    const video = parseVideo(String(token.attrGet("src") ?? ""));
    if (video) {
      const title = md.utils.escapeHtml(videoTitle(token, video));
      // Inside a link (`[![…](…)](…)`), which is what a tap follows, its text alone.
      if (token.level > 0 && insideLink(tokens, idx)) return title;
      return `<a href="${md.utils.escapeHtml(watchUrl(video))}" target="_blank" rel="noopener noreferrer">${title}</a>`;
    }
    const src = String(token.attrGet("src") ?? "");
    const local = resolveRelative(src, (env as unknown as RenderEnv).path);
    if (local !== null) token.attrSet("src", fileUrl(local));
    // Of another site: without a source, so nothing is asked of it until external-images.ts gives it one.
    else if (isExternal(src)) token.attrs = [["data-external", src], ...token.attrs!.filter(([name]) => name !== "src")];
    token.attrSet("loading", "lazy");
    return defaultImage(tokens, idx, options, env, self);
  };

  // A ```query, ```tags or ```map block is a widget (widgets.ts): a placeholder carrying its
  // kind, settings and text, filled once the note is on the page (widget-view.ts). Other blocks
  // are code.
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
    return (
      `<div class="widget" data-kind="${kind}" data-line="${e(String(token.attrGet("data-line") ?? ""))}" data-info="${e(token.info.trim())}"` +
      ` data-query="${e(token.content)}"><p class="muted widget-status">Loading…</p></div>\n`
    );
  };

  // A checklist (Requirements: 49, checklist.ts): its lists as any other, in a box carrying its
  // number, its marker's line and its options, which list-view.ts turns into a list to use.
  md.renderer.rules.checklist_open = (tokens, idx) => {
    const list = tokens[idx]!.meta as Checklist;
    const e = md.utils.escapeHtml;
    const block = checklists(tokens).indexOf(list);
    return `<div class="widget list-widget" data-kind="list" data-line="${list.items[0]?.line ?? list.line}" data-block="${block}" data-head="${e(list.head)}" data-options="${e(list.options)}">\n`;
  };
  md.renderer.rules.checklist_close = () => "</div>\n";
  md.renderer.rules.checklist_marker = () => "";

  // An empty item at the end of a list (`- `, `1. `, or `- [ ]` with nothing after it: often what
  // Enter leaves when a note is left mid-list) is not shown; a list of only those, not at all.
  // Only in view: the note keeps the line, and items inside a list stay as written.
  md.core.ruler.push("trailing_empty_items", (state) => dropTrailingEmptyItems(state.tokens));

  md.core.ruler.push("note_embeds", (state) => embedBlocks(state.tokens, state.env as unknown as RenderEnv));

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

/** A video's title: the text in its brackets, without the width Obsidian writes there (`|400`). */
function videoTitle(image: Token, video: Video): string {
  return inlineText(image.children ?? []).replace(/\|\s*\d+(?:x\d+)?$/, "").trim() || t("video.untitled", { site: VIDEO_SITES[video.site] });
}

function insideLink(tokens: readonly Token[], idx: number): boolean {
  let open = 0;
  for (const token of tokens.slice(0, idx)) open += token.type === "link_open" ? 1 : token.type === "link_close" ? -1 : 0;
  return open > 0;
}

/**
 * Notes embedded alone on a line of a paragraph (`![[Note]]`, `![[Note#Heading]]`) and videos
 * (`![Title](https://youtu.be/…)`) become blocks of their own (`note_embed`, `video_embed`), the
 * lines around them paragraphs. Not one with text beside it, nor a note already being shown around
 * this one (a loop) or too deep: those stay links.
 */
function embedBlocks(tokens: Token[], env: RenderEnv): void {
  const around = env.embeddedIn;
  if (!around) return;
  type Block = { type: "note_embed"; tag: string; meta: NoteEmbedMeta } | { type: "video_embed"; tag: string; meta: VideoEmbedMeta };
  const embedOf = (line: readonly Token[]): Block | null => {
    const shown = line.filter((c) => c.type !== "text" || c.content.trim());
    if (shown.length !== 1 || shown[0]!.level !== 0) return null;
    if (shown[0]!.type === "image") {
      const video = parseVideo(String(shown[0]!.attrGet("src") ?? ""));
      return video && { type: "video_embed", tag: "div", meta: { video, title: videoTitle(shown[0]!, video) } };
    }
    if (shown[0]!.type !== "embed" || around.length > EMBED_DEPTH) return null;
    const { target, alt } = shown[0]!.meta as EmbedMeta;
    const note = resolveEmbedNote(target, env.path, env.files ?? [], env.notes);
    if (!note.exists || around.includes(note.path)) return null;
    const section = wikilinkHeading(target);
    const name = note.path.slice(note.path.lastIndexOf("/") + 1);
    return { type: "note_embed", tag: "section", meta: { path: note.path, section, target, title: alt || (section ? `${name} › ${section}` : name) } };
  };
  for (let i = 0; i + 2 < tokens.length; i++) {
    const [open, inline, close] = [tokens[i]!, tokens[i + 1]!, tokens[i + 2]!];
    if (open.type !== "paragraph_open" || inline.type !== "inline" || !inline.children?.some((c) => c.type === "embed" || c.type === "image")) continue;
    // The paragraph's lines, split only where no mark (bold, a link, an HTML tag) is open.
    const lines: Token[][] = [[]];
    let tags = 0;
    for (const child of inline.children) {
      if (child.type === "html_tag" && (child.meta as InlineTag).name !== "br") tags += (child.meta as InlineTag).closing ? -1 : 1;
      if ((child.type === "softbreak" || child.type === "hardbreak") && child.level === 0 && tags === 0) lines.push([]);
      else lines[lines.length - 1]!.push(child);
    }
    const embeds = lines.map(embedOf);
    if (!embeds.some(Boolean)) continue;
    const first = open.map?.[0] ?? 0;
    const out: Token[] = [];
    let text: Token[] = [];
    let start = 0;
    const flush = (end: number) => {
      if (text.length) {
        const [o, t, c] = [open, inline, close].map((token) => Object.assign(Object.create(Object.getPrototypeOf(token) as object) as Token, token));
        o!.map = t!.map = [first + start, first + end];
        if (open.attrs) o!.attrs = open.attrs.map(([k, v]) => [k, v]);
        t!.children = text;
        out.push(o!, t!, c!);
      }
      text = [];
    };
    lines.forEach((line, n) => {
      const block = embeds[n];
      if (block) {
        flush(n);
        const token: Token = Object.assign(Object.create(Object.getPrototypeOf(open) as object) as Token, open);
        Object.assign(token, { ...block, nesting: 0, attrs: null, hidden: false, map: [first + n, first + n + 1] });
        out.push(token);
        return;
      }
      if (text.length) text.push(inline.children!.find((c) => c.type === "softbreak" || c.type === "hardbreak")!);
      else start = n;
      text.push(...line);
    });
    flush(lines.length);
    tokens.splice(i, 3, ...out);
    i += out.length - 1;
  }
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
    else if (t.type === "wikilink" || t.type === "search_link") text += (t.meta as { text: string }).text;
    else if (t.type === "hashtag") text += `#${(t.meta as { tag: string }).tag}`;
    else if (t.type === "attribute") text += (t.meta as { value: string }).value;
    else if (t.type === "image") text += inlineText(t.children ?? []);
  }
  return text;
}
