/**
 * Mermaid diagrams in view mode (Requirements: 46): each ```` ```mermaid ```` code block is replaced by
 * the diagram Mermaid draws from it, while `mermaid.enabled` is on (diagram-switch.ts). Loaded on
 * demand with Mermaid, only for a note with a diagram; Mermaid loads each diagram type's code the
 * first time it is drawn. A block Mermaid cannot read stays code, with its message under it;
 * offline, without this chunk, every block stays code.
 *
 * Nothing in a diagram may put styles, scripts or requests of its own into the page (decisions.md,
 * "Mermaid diagrams", "Mermaid 13"): Mermaid 13 draws labels as SVG text only, safe by
 * construction (`<b>`, `<i>`, `<u>`, `<s>`, `<sub>`, `<sup>`, `<br>` and Markdown strings as
 * `tspan`s; any other tag shown as written), with no HTML labels plugin, so no note HTML reaches
 * the page; icons are drawn by its icons plugin as plain SVG shapes. `securityLevel: "strict"`,
 * and the settings a diagram could change with `%%{init}%%` or `config:` locked (`secure`):
 * theme, colours and font are Helium Notes'.
 *
 * The colours are the app's, read from styles.css for the theme in use, and the font is the one
 * font, loaded before drawing since Mermaid measures text (canvas) to size its boxes. A diagram is
 * shown at its own size, shrunk to the column when wider, and opens full screen to zoom and pan
 * (zoom.ts).
 */
import { own } from "./embed-scope";
import { t } from "../shared/i18n";
import { icons } from "@mermaid-js/plugin-icons";
import mermaid from "mermaid";
import { blockLanguage } from "./code-highlight";
import { diagramError, isDiagramFence } from "../shared/diagrams";
import { diagramSource, ICON_PREFIXES, iconSet } from "../shared/icons";
import { diagramRedrawn, zoomableDiagram } from "./zoom";

/** Settings a diagram cannot change: Mermaid's own list, then those that would let it restyle the page. */
const SECURE = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "suppressErrorRendering",
  "maxEdges",
  "imageLabels",
  "flowchart",
  "themeVariables",
  "fontFamily",
  "altFontFamily",
  "fontSize",
  "theme",
  "darkMode",
];

/** The app's font in use (--font-mono, styles.css: the one chosen in Settings, appearance.ts). */
const appFont = () => getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "monospace";

// Font Awesome Free, each set loaded the first time a diagram names one of its icons (`icon:car`
// is rewritten to `fa:fa-car` before drawing, svgFor), drawn by Mermaid's icons plugin.
const ready = mermaid.registerPlugins([icons]).then(() => mermaid.registerIconPacks(ICON_PREFIXES.map((name) => ({ name, loader: () => iconSet(name) }))));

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
  const FONT = appFont();
  const key = `${Object.values(c).join()}\n${FONT}`;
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
    suppressErrorRendering: true,
    secure: SECURE,
    theme: "base",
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
const fontsReady = new Map<string, Promise<void>>();

/** Mermaid draws one diagram at a time (it keeps the diagram's state while drawing). */
let queue: Promise<unknown> = Promise.resolve();

/** SVG already drawn, by colours and source: a note drawn again (a tick, its server copy) does not wait for Mermaid. */
const drawn = new Map<string, string>();
const MAX_KEPT = 50;

let count = 0;

/** What each diagram on the page was drawn from, to draw it again in another theme. */
const sources = new WeakMap<HTMLElement, string>();

/**
 * The width a gantt chart is drawn to (the column's, `availableWidth`), as Mermaid 12 drew it to
 * the page's; undefined for other diagrams, which keep their own size (given a width, Mermaid 13
 * also tightens other layouts and may turn them top to bottom). Read past a front matter block
 * and `%%` lines.
 */
function ganttWidth(source: string, el: Element): number | undefined {
  const body = source.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  const first = body.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("%%"));
  if (!first || !/^gantt\b/.test(first)) return undefined;
  return Math.round(el.getBoundingClientRect().width) || undefined;
}

async function svgFor(source: string, availableWidth?: number): Promise<string> {
  // Labels are measured in the font, so both weights are loaded first (once per font).
  const font = appFont();
  if (!fontsReady.has(font)) fontsReady.set(font, Promise.all([document.fonts.load(`400 1em ${font}`), document.fonts.load(`600 1em ${font}`)]).then(() => {}, () => {}));
  await fontsReady.get(font);
  await ready;
  const run = queue.then(async () => {
    const key = `${configure()}\n${availableWidth ?? ""}\n${source}`;
    const kept = drawn.get(key);
    if (kept !== undefined) return kept;
    // Helium Notes' `icon:` written in Mermaid's own syntax (shared/icons.ts).
    const { svg } = await mermaid.render(`helium-diagram-${++count}`, diagramSource(source), { availableWidth });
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
  // Mermaid's output: labels drawn as SVG text, safe by construction (see the top of this file).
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
  const blocks = own(root, "pre > code").filter((code) => isDiagramFence(blockLanguage(code) ?? ""));
  for (const code of blocks) {
    const pre = code.parentElement!;
    // The block with its Copy button (code-copy.ts), when it has one.
    const block = pre.parentElement?.classList.contains("code-block") ? pre.parentElement : pre;
    const source = code.textContent ?? "";
    let svg: string;
    try {
      svg = await svgFor(source, ganttWidth(source, block));
    } catch (err) {
      // Drawn again meanwhile (the block is gone), or already said.
      if (!block.parentNode || block.nextElementSibling?.classList.contains("diagram-error")) continue;
      const p = document.createElement("p");
      p.className = "diagram-error error";
      p.textContent = t("diagram.notDrawn", { error: diagramError(err) });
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

/** Draws the diagrams on the page again when the theme changes (chosen in the menu, or the system's), or the palette, or the font. */
function watchTheme(): void {
  if (watching) return;
  watching = true;
  const redraw = () => {
    for (const figure of document.querySelectorAll<HTMLElement>("figure.diagram")) {
      const source = sources.get(figure);
      if (source !== undefined) void svgFor(source, ganttWidth(source, figure)).then(
          (svg) => {
            if (!figure.isConnected) return;
            fill(figure, svg);
            diagramRedrawn(figure);
          },
          () => {},
        );
    }
  };
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette", "data-font"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
}
