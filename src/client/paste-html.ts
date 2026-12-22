/**
 * Rich text pasted into the editor (Requirements: 9), from a web page, Word or Google Docs:
 * the HTML on the clipboard becomes Markdown (Turndown), so bold, italics, links, headings,
 * lists, quotes, code and tables come through instead of only the words. Fonts, colours and
 * sizes are dropped. The result is Markdown text, which the app renders without raw HTML, so
 * nothing in the pasted HTML can run.
 */
import TurndownService from "turndown";

/**
 * Elements and styles that carry formatting worth keeping. HTML with none of them (the coloured
 * spans of a code editor, a plain line from a chat app) is pasted as the plain text beside it.
 */
const FORMATTING = /<(?:a\s[^>]*href|b|strong|i|em|h[1-6]|ul|ol|table|blockquote|pre|code|s|del|strike|img|hr)[\s>/]/i;
const STYLED = /font-weight:\s*(?:bold|[6-9]00)|font-style:\s*italic|text-decoration[^;"]*line-through/i;
/** Code copied from an editor (VS Code and the like): whitespace kept as it is, so it is code, not prose. */
const PREFORMATTED = /white-space:\s*pre\b/i;

/** The Markdown for pasted HTML, or null to paste the plain text instead. */
export function htmlToMarkdown(html: string): string | null {
  if (!html.trim() || PREFORMATTED.test(html) || !(FORMATTING.test(html) || STYLED.test(html))) return null;
  const markdown = service()
    .turndown(html)
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return markdown || null;
}

let instance: TurndownService | null = null;

function service(): TurndownService {
  if (instance) return instance;
  const s = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    strongDelimiter: "**",
    linkStyle: "inlined",
  });
  s.escape = escapeMarkdown;
  s.remove(["script", "style", "meta", "title", "head", "noscript", "template"]);

  // Google Docs wraps everything in <b style="font-weight:normal">: not bold.
  s.addRule("notBold", {
    filter: (node) => (node.nodeName === "B" || node.nodeName === "STRONG") && /font-weight:\s*(?:normal|[1-4]00)/i.test(styleOf(node)),
    replacement: (content) => content,
  });
  // Google Docs and others mark bold, italic and strikethrough with styles on spans.
  s.addRule("styledSpan", {
    filter: (node) => node.nodeName === "SPAN" && STYLED.test(styleOf(node)),
    replacement: (content, node) => {
      if (!content.trim()) return content;
      const style = styleOf(node as HTMLElement);
      let text = content;
      if (/text-decoration[^;]*line-through/i.test(style)) text = `~~${text}~~`;
      if (/font-style:\s*italic/i.test(style)) text = `*${text}*`;
      if (/font-weight:\s*(?:bold|[6-9]00)/i.test(style)) text = `**${text}**`;
      return text;
    },
  });
  s.addRule("strikethrough", {
    filter: ["del", "s", "strike"] as (keyof HTMLElementTagNameMap)[],
    replacement: (content) => (content.trim() ? `~~${content}~~` : content),
  });
  // Links only to addresses that work from a note; a relative one (`/about`) keeps its text.
  s.addRule("link", {
    filter: (node) => node.nodeName === "A" && !!(node as HTMLElement).getAttribute("href"),
    replacement: (content, node) => {
      const href = (node as HTMLElement).getAttribute("href")!.trim();
      if (!/^(?:https?:|mailto:)/i.test(href) || !content.trim()) return content;
      return `[${content}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
    },
  });
  // Images by address; one inside the clipboard itself (`data:`) would be a huge line of text.
  s.addRule("image", {
    filter: "img",
    replacement: (_content, node) => {
      const src = (node as HTMLElement).getAttribute("src")?.trim() ?? "";
      if (!/^https?:/i.test(src)) return "";
      const alt = ((node as HTMLElement).getAttribute("alt") ?? "").replace(/[[\]\n]/g, " ").trim();
      return `![${alt}](${src.replace(/[()\s]/g, encodeURIComponent)})`;
    },
  });
  // List items as the app writes them: "- " and "1. ", continuation lines under the text.
  s.addRule("listItem", {
    filter: "li",
    replacement: (content, node) => {
      const parent = node.parentNode as HTMLElement | null;
      let prefix = "- ";
      if (parent?.nodeName === "OL") {
        const start = Number(parent.getAttribute("start") ?? 1) || 1;
        prefix = `${start + Array.from(parent.children).indexOf(node as HTMLElement)}. `;
      }
      // An item that is a single paragraph (Google Docs writes them so) stays a tight list item.
      const single = node.childNodes.length === 1 && node.firstChild?.nodeName === "P";
      const paragraph = !single && /\n$/.test(content);
      const body = content.replace(/^\n+|\n+$/g, "") + (paragraph ? "\n" : "");
      return prefix + body.replace(/\n/g, "\n" + " ".repeat(prefix.length)) + (node.nextSibling ? "\n" : "");
    },
  });
  // Task list checkboxes (GitHub and the like): `[ ]` and `[x]`.
  s.addRule("taskCheckbox", {
    filter: (node) => node.nodeName === "INPUT" && (node as HTMLInputElement).getAttribute("type") === "checkbox",
    // The space after it comes from the text that follows.
    replacement: (_content, node) => ((node as HTMLElement).hasAttribute("checked") ? "[x]" : "[ ]"),
  });
  s.addRule("table", {
    filter: "table",
    replacement: (_content, node) => table(s, node as HTMLElement),
  });
  instance = s;
  return s;
}

/* Collections are spread with Array.from: the DOM Turndown uses outside a browser (tests) has no iterators. */
function styleOf(node: Node): string {
  return (node as HTMLElement).getAttribute?.("style") ?? "";
}

/**
 * A table as a Markdown table: its first row is the header. Each cell on one line, `|` escaped.
 * Rows of nested tables are not taken apart.
 */
function table(s: TurndownService, node: HTMLElement): string {
  const rows = Array.from(node.querySelectorAll("tr")).filter((tr) => tr.closest("table") === node);
  const cells = rows
    .map((tr) => Array.from(tr.children).filter((c) => c.nodeName === "TD" || c.nodeName === "TH"))
    .filter((r) => r.length)
    .map((r) => r.map((c) => s.turndown((c as HTMLElement).innerHTML).replace(/\s*\n+\s*/g, " ").replace(/\|/g, "\\|").trim()));
  if (!cells.length) return "";
  const width = Math.max(...cells.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
  return `\n\n${[line(cells[0]!), line(Array(width).fill("---")), ...cells.slice(1).map(line)].join("\n")}\n\n`;
}

/**
 * Turndown's escaping, without what Helium Notes' notes use as text: `[` and `]` (attributes,
 * `[due: …]`) and `_` inside words (`snake_case`, addresses), which Markdown does not read as
 * emphasis anyway.
 */
function escapeMarkdown(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\*/g, "\\*")
    .replace(/`/g, "\\`")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    .replace(/^-(?=\s)/, "\\-")
    .replace(/^\+ /, "\\+ ")
    .replace(/^(=+)/, "\\$1")
    .replace(/^(#{1,6}) /, "\\$1 ")
    .replace(/^~~~/, "\\~~~")
    .replace(/^>/, "\\>")
    .replace(/^(\d+)\. /, "$1\\. ");
}
