/**
 * Mermaid diagrams in view mode (Requirements: 46): each ```` ```mermaid ```` code block is replaced by
 * the diagram Mermaid draws from it, while `mermaid.enabled` is on (diagram-switch.ts). Loaded on
 * demand with Mermaid, only for a note with a diagram; Mermaid loads each diagram type's code the
 * first time it is drawn. A block Mermaid cannot read stays code, with its message under it;
 * offline, without this chunk, every block stays code.
 *
 * Nothing in a diagram may put styles, scripts or requests of its own into the page (decisions.md,
 * "Mermaid diagrams"): `securityLevel: "strict"` (no scripts, no `javascript:` links); labels in
 * HTML, which Font Awesome icons need (shared/icons.ts), but sanitized by Mermaid's DOMPurify with
 * our allowlist (LABEL_HTML: a few formatting tags and an icon's SVG paths; no `style`, `src` or
 * `href`); and the settings a diagram could change with `%%{init}%%` or `config:` locked
 * (`secure`): labels, sanitizing, CSS, theme and font are Markling's. The SVG Mermaid answers is
 * sanitized by Mermaid itself, as nowhere else in the app; the note's own HTML never reaches the
 * page but through that allowlist.
 *
 * The colours are the app's, read from styles.css for the theme in use, and the font is the one
 * font, loaded before drawing since Mermaid measures text to size its boxes. A diagram is shown at
 * its own size, shrunk to the column when wider, and opens full screen to zoom and pan (zoom.ts).
 */
import DOMPurify from "dompurify";
import mermaid from "mermaid";
import { blockLanguage } from "./code-highlight";
import { diagramError, isDiagramFence } from "../shared/diagrams";
import { diagramSource, ICON_PREFIXES, iconSet } from "../shared/icons";
import { diagramRedrawn, zoomableDiagram } from "./zoom";

/** Settings a diagram cannot change: Mermaid's own list, then those that would let it restyle the page or carry HTML. */
const SECURE = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "suppressErrorRendering",
  "maxEdges",
  "htmlLabels",
  "dompurifyConfig",
  "flowchart",
  "themeCSS",
  "themeVariables",
  "fontFamily",
  "altFontFamily",
  "theme",
  "darkMode",
];

/**
 * What a label may hold (DOMPurify's settings, given to Mermaid): the formatting tags notes may use
 * (shared/html-tags.ts), those Mermaid's own Markdown labels make (`strong`, `em`, `p`), its line
 * breaks and wrappers, and an icon (an `svg` of `path`s). Any other tag is removed, its text kept;
 * no `style` (CSS could load addresses), `src`, `href` or event attribute.
 */
/** In the label allowlists, so the hooks below know a label is being sanitized; as a tag or an attribute it does nothing. */
const LABEL_MARK = "markling-label";

const LABEL_HTML = {
  ALLOWED_TAGS: ["b", "strong", "i", "em", "u", "ins", "s", "del", "small", "sub", "sup", "kbd", "code", "br", "p", "span", "div", "svg", "path", LABEL_MARK],
  ALLOWED_ATTR: ["class", "xmlns", "width", "height", "viewBox", "d", "fill", LABEL_MARK],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

const FONT = '"Monaspace Argon", ui-monospace, monospace';

/*
 * What the allowlist cannot say, as DOMPurify's hooks, for labels only (LABEL_MARK): Mermaid also
 * sanitizes its whole SVG, whose classes and `url(#marker)` arrows must stay. Mermaid's copy of
 * DOMPurify is the one imported here, which nothing else in the app uses. In a label: `class` only
 * as Mermaid's icons carry it (a label could otherwise take the app's classes); no value with
 * `url(` (a fill could name another document); and an `svg` without a size gets the text's, as
 * icons have (the browser's default is 300 by 150 pixels).
 */
DOMPurify.addHook("uponSanitizeElement", (node, data) => {
  if (!data.allowedTags[LABEL_MARK] || data.tagName !== "svg" || !(node instanceof Element)) return;
  if (!node.getAttribute("width")) node.setAttribute("width", "1em");
  if (!node.getAttribute("height")) node.setAttribute("height", "1em");
});
DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
  if (!data.allowedAttributes[LABEL_MARK]) return;
  if ((data.attrName === "class" && data.attrValue !== "label-icon") || /url\s*\(/i.test(data.attrValue)) data.keepAttr = false;
});

// Font Awesome Free, each set loaded the first time a diagram names one of its icons (`icon:car`
// is rewritten to `fa:fa-car` before drawing, svgFor).
mermaid.registerIconPacks(ICON_PREFIXES.map((name) => ({ name, loader: () => iconSet(name) })));

/** The app's colours (styles.css), resolved for the theme in use: `light-dark()` read through an element. */
function colours() {
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.append(probe);
  const read = (name: string) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  const c = {
    bg: read("--bg"),
    fg: read("--fg"),
    heading: read("--heading"),
    muted: read("--muted"),
    border: read("--border"),
    accent: read("--accent"),
    accentFg: read("--accent-fg"),
    type: read("--code-type"),
    keyword: read("--code-keyword"),
    string: read("--code-string"),
    number: read("--code-number"),
    property: read("--code-property"),
    surface: read("--surface"),
    codeBg: read("--code-bg"),
    tagBg: read("--tag-bg"),
    headBg: read("--table-head-bg"),
    danger: read("--danger"),
  };
  probe.remove();
  return c;
}

/** Whether a colour (`rgb(…)`) is dark. */
function isDark(rgb: string): boolean {
  const [r = 255, g = 255, b = 255] = (rgb.match(/[\d.]+/g) ?? []).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

/** Mermaid set up for the colours in use; the key tells when they changed (another theme). */
let configured = "";

/** Each `name0`, `name1`… up to `count`, with the colours in turn. */
function scale(name: string, count: number, colours: string[]): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`${name}${i}`, colours[i % colours.length]!]));
}

function configure(): string {
  const c = colours();
  const key = Object.values(c).join();
  if (key === configured) return key;
  configured = key;
  /**
   * The colours of sections, branches and slices (mind maps, timelines, git graphs, pies, …):
   * the accent and the code colours, which keep 4.5:1 with --accent-fg on them in both themes.
   */
  const series = [c.accent, c.type, c.keyword, c.string, c.number, c.property];
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    htmlLabels: true,
    flowchart: { htmlLabels: true },
    dompurifyConfig: LABEL_HTML,
    suppressErrorRendering: true,
    secure: SECURE,
    theme: "base",
    // Flat boxes, without the shadows of Mermaid's "neo" look.
    look: "classic",
    darkMode: isDark(c.bg),
    fontFamily: FONT,
    themeVariables: {
      darkMode: isDark(c.bg),
      fontFamily: FONT,
      fontSize: "14px",
      background: c.bg,
      textColor: c.fg,
      titleColor: c.heading,
      lineColor: c.muted,
      primaryColor: c.surface,
      primaryTextColor: c.fg,
      primaryBorderColor: c.accent,
      secondaryColor: c.tagBg,
      secondaryTextColor: c.fg,
      secondaryBorderColor: c.muted,
      tertiaryColor: c.codeBg,
      tertiaryTextColor: c.fg,
      tertiaryBorderColor: c.border,
      mainBkg: c.surface,
      nodeBorder: c.accent,
      clusterBkg: c.codeBg,
      clusterBorder: c.border,
      edgeLabelBackground: c.bg,
      noteBkgColor: c.headBg,
      noteTextColor: c.fg,
      noteBorderColor: c.border,
      actorBkg: c.surface,
      actorBorder: c.accent,
      actorTextColor: c.fg,
      actorLineColor: c.muted,
      signalColor: c.fg,
      signalTextColor: c.fg,
      labelBoxBkgColor: c.surface,
      labelBoxBorderColor: c.accent,
      labelTextColor: c.fg,
      loopTextColor: c.fg,
      errorBkgColor: c.bg,
      errorTextColor: c.danger,
      ...scale("cScale", 12, series),
      ...scale("cScalePeer", 12, series),
      ...scale("cScaleLabel", 12, [c.accentFg]),
      ...scale("git", 8, series),
      ...scale("gitBranchLabel", 8, [c.accentFg]),
      ...Object.fromEntries(series.concat(series).map((colour, i) => [`pie${i + 1}`, colour])),
      pieStrokeColor: c.bg,
      pieOuterStrokeColor: c.border,
      pieTitleTextColor: c.heading,
      pieSectionTextColor: c.accentFg,
      pieLegendTextColor: c.fg,
      // Gantt: tasks in the accent, active ones in the next colour, done ones muted, critical ones red.
      taskBkgColor: c.accent,
      taskBorderColor: c.accent,
      taskTextColor: c.accentFg,
      taskTextLightColor: c.accentFg,
      // The labels of done and active tasks, on their bars.
      taskTextDarkColor: c.accentFg,
      taskTextOutsideColor: c.fg,
      taskTextClickableColor: c.accent,
      activeTaskBkgColor: c.type,
      activeTaskBorderColor: c.type,
      doneTaskBkgColor: c.muted,
      doneTaskBorderColor: c.muted,
      critBkgColor: c.danger,
      critBorderColor: c.danger,
      sectionBkgColor: c.surface,
      sectionBkgColor2: c.codeBg,
      altSectionBkgColor: c.bg,
      excludeBkgColor: c.surface,
      gridColor: c.border,
      todayLineColor: c.danger,
    },
  });
  return key;
}

/** The font, both weights, before measuring; drawn anyway if it cannot load. */
let fontsReady: Promise<unknown> | null = null;

/** Mermaid draws one diagram at a time (it keeps the diagram's state while drawing). */
let queue: Promise<unknown> = Promise.resolve();

/** SVG already drawn, by colours and source: a note drawn again (a tick, its server copy) does not wait for Mermaid. */
const drawn = new Map<string, string>();
const MAX_KEPT = 50;

let count = 0;

/** What each diagram on the page was drawn from, to draw it again in another theme. */
const sources = new WeakMap<HTMLElement, string>();

async function svgFor(source: string): Promise<string> {
  fontsReady ??= Promise.all([document.fonts.load(`400 1em ${FONT}`), document.fonts.load(`600 1em ${FONT}`)]).catch(() => {});
  await fontsReady;
  const run = queue.then(async () => {
    const key = `${configure()}\n${source}`;
    const kept = drawn.get(key);
    if (kept !== undefined) return kept;
    // Markling's `icon:` written in Mermaid's own syntax (shared/icons.ts).
    const { svg } = await mermaid.render(`markling-diagram-${++count}`, diagramSource(source));
    if (drawn.size >= MAX_KEPT) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, svg);
    return svg;
  });
  queue = run.catch(() => {});
  return run;
}

/**
 * Puts the SVG in the figure, in place of the one drawn before (the Zoom button stays), at its own
 * size: Mermaid makes it fill the width up to its size; styles.css shrinks it to the column.
 */
function fill(figure: HTMLElement, svg: string): void {
  // Mermaid's output, sanitized by it, from labels that are text (see the top of this file).
  figure.querySelector(":scope > svg")?.remove();
  figure.insertAdjacentHTML("afterbegin", svg);
  const el = figure.querySelector<SVGSVGElement>(":scope > svg");
  if (!el) return;
  const width = el.style.maxWidth;
  if (width) {
    el.style.maxWidth = "";
    el.style.width = width;
    el.removeAttribute("width");
  }
}

/** Replaces each diagram's code block under `root` with the diagram, or adds why it cannot be drawn. */
export async function drawDiagrams(root: HTMLElement): Promise<void> {
  watchTheme();
  const blocks = [...root.querySelectorAll<HTMLElement>("pre > code")].filter((code) => isDiagramFence(blockLanguage(code) ?? ""));
  for (const code of blocks) {
    const pre = code.parentElement!;
    // The block with its Copy button (code-copy.ts), when it has one.
    const block = pre.parentElement?.classList.contains("code-block") ? pre.parentElement : pre;
    const source = code.textContent ?? "";
    let svg: string;
    try {
      svg = await svgFor(source);
    } catch (err) {
      // Drawn again meanwhile (the block is gone), or already said.
      if (!block.parentNode || block.nextElementSibling?.classList.contains("diagram-error")) continue;
      const p = document.createElement("p");
      p.className = "diagram-error error";
      p.textContent = `Diagram not drawn: ${diagramError(err, true)}`;
      block.after(p);
      continue;
    }
    if (!block.parentNode) continue;
    const figure = document.createElement("figure");
    figure.className = "diagram";
    // The fence's line, so a link to it and the place kept when editing still find it.
    if (code.dataset.line) figure.dataset.line = code.dataset.line;
    fill(figure, svg);
    sources.set(figure, source);
    block.replaceWith(figure);
    zoomableDiagram(figure);
  }
}

let watching = false;

/** Draws the diagrams on the page again when the theme changes (chosen in the menu, or the system's). */
function watchTheme(): void {
  if (watching) return;
  watching = true;
  const redraw = () => {
    for (const figure of document.querySelectorAll<HTMLElement>("figure.diagram")) {
      const source = sources.get(figure);
      if (source !== undefined) void svgFor(source).then(
          (svg) => {
            if (!figure.isConnected) return;
            fill(figure, svg);
            diagramRedrawn(figure);
          },
          () => {},
        );
    }
  };
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
}
