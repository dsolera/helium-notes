/**
 * Every palette's text stays readable (docs/decisions.md, "Palettes and text size"): read from
 * styles.css, the default `:root` block (Slate) and each `:root[data-palette="…"]` block over it,
 * every pair of a text colour and the background it is drawn on is checked at 4.5:1 or more, in
 * the light and the dark theme. See-through backgrounds are laid over the page first.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PALETTES } from "../shared/config-options";

const css = readFileSync(join(import.meta.dir, "styles.css"), "utf8");

/** The custom properties set in a block starting with `selector {` (the first such block). */
function block(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`No ${selector} block in styles.css`);
  const body = css.slice(start, css.indexOf("\n}", start));
  const vars = new Map<string, string>();
  for (const m of body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars.set(m[1]!, m[2]!.trim());
  return vars;
}

type RGBA = [number, number, number, number];

/** A colour as written in styles.css (`#rrggbb`, `rgb(r g b / a)`), split on light-dark() and through var(). */
function resolve(vars: Map<string, string>, name: string, dark: boolean): RGBA {
  const value = vars.get(name);
  if (value === undefined) throw new Error(`${name} is not set`);
  const v = /^var\((--[\w-]+)\)$/.exec(value);
  if (v) return resolve(vars, v[1]!, dark);
  const pair = /^light-dark\((.+)\)$/.exec(value);
  const parts = pair ? pair[1]!.split(/,(?![^(]*\))/).map((s) => s.trim()) : [value];
  return parse(parts[dark && parts.length > 1 ? 1 : 0]!);
}

function parse(colour: string): RGBA {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as RGBA;
  const rgb = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(colour);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error(`Cannot read the colour ${colour}`);
}

/** A see-through colour laid over another. */
const over = (top: RGBA, under: RGBA): RGBA => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as RGBA;

function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a: RGBA, b: RGBA): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Text colours and what they are drawn on. */
const PAIRS: [string, string][] = [
  ["--fg", "--bg"],
  ["--fg", "--surface"],
  ["--fg", "--hover-bg"],
  ["--fg", "--code-bg"],
  ["--fg", "--attr-bg"],
  ["--fg", "--mark-bg"],
  ["--bold", "--bg"],
  ["--heading", "--bg"],
  ["--heading", "--bar-bg"],
  ["--icon", "--bar-bg"],
  ["--muted", "--bg"],
  ["--muted", "--surface"],
  ["--muted", "--code-bg"],
  ["--accent", "--bg"],
  ["--accent", "--surface"],
  ["--accent-fg", "--accent"],
  ["--toast-action", "--fg"],
  ["--bg", "--fg"],
  ["--danger", "--bg"],
  ["--tag-fg", "--tag-bg"],
  ["--attr-name", "--attr-bg"],
  ...(["overdue", "today", "tomorrow", "soon"] as const).flatMap((d): [string, string][] => [
    [`--due-${d}-fg`, `--due-${d}-bg`],
    [`--due-${d}-fg`, "--bg"],
  ]),
  ...["keyword", "string", "number", "comment", "type", "definition", "property", "tag"].map((c): [string, string] => [`--code-${c}`, "--code-bg"]),
];

const base = block(":root");

describe.each(PALETTES.map((p) => [p]))("%s palette", (palette) => {
  const vars = palette === "slate" ? base : new Map([...base, ...block(`:root[data-palette="${palette}"]`)]);
  for (const dark of [false, true]) {
    test(`${dark ? "dark" : "light"}: text 4.5:1 or more`, () => {
      const page = resolve(vars, "--bg", dark);
      const low = PAIRS.flatMap(([fg, bg]) => {
        const ground = over(resolve(vars, bg, dark), page);
        const r = ratio(over(resolve(vars, fg, dark), ground), ground);
        return r < 4.5 ? [`${fg} on ${bg}: ${r.toFixed(2)}`] : [];
      });
      expect(low).toEqual([]);
    });
  }
});

test("each palette block sets only colours the default sets", () => {
  for (const palette of PALETTES.filter((p) => p !== "slate")) {
    const extra = [...block(`:root[data-palette="${palette}"]`).keys()].filter((k) => !base.has(k));
    expect(extra).toEqual([]);
  }
});
