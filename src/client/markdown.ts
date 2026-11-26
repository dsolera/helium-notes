import { fileUrl, noteUrl, resolveRelative, resolveWikilink, tagUrl } from "../shared/links";
import { createParser } from "../shared/markdown-parse";

/** What the renderer needs to know about the note being rendered. */
export interface RenderEnv {
  /** The note's path. */
  path: string;
  /** Every existing note's path, to resolve wikilinks. */
  notes: readonly string[];
}

/**
 * Markdown to HTML: CommonMark plus GFM (tables, strikethrough, autolinks, task lists), with
 * wikilinks, hashtags (links to their search) and `==highlights==`. A new line inside a
 * paragraph is shown as a line break, as typed (`breaks`), rather than joined into one line as
 * CommonMark does. Raw HTML in notes is shown as text, never inserted into the page, so a note
 * cannot run scripts; markdown-it also refuses `javascript:` and similar link targets.
 */
export function createRenderer(): (source: string, env: RenderEnv) => string {
  const md = createParser();
  md.renderer.rules.wikilink = (tokens, idx, _options, env) => {
    const { path, notes } = env as unknown as RenderEnv;
    const { target, text } = tokens[idx]!.meta as { target: string; text: string };
    const link = resolveWikilink(target, path, notes);
    const cls = link.exists ? "wikilink" : "wikilink missing";
    const title = link.exists ? "" : ` title="${md.utils.escapeHtml(`${link.path} does not exist yet`)}"`;
    return `<a href="${md.utils.escapeHtml(noteUrl(link.path))}" class="${cls}" data-nav${title}>${md.utils.escapeHtml(text)}</a>`;
  };

  // A hashtag is a link to the search for it, shown as a pill (styles.css).
  md.renderer.rules.hashtag = (tokens, idx) => {
    const { tag } = tokens[idx]!.meta as { tag: string };
    return `<a href="${md.utils.escapeHtml(tagUrl(tag))}" class="hashtag" data-nav>#${md.utils.escapeHtml(tag)}</a>`;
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
