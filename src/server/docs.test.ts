/** The docs keep in step with the repository: links lead somewhere, and the README lists the options as they are. */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { parse as parseYaml } from "yaml";
import { EXTERNAL_IMAGES, CONFIG_OPTIONS, FONTS, PALETTES } from "../shared/config-options";
import { DATE_FORMATS, NUMBER_FORMATS } from "../shared/format";
import { LANGUAGES } from "../shared/i18n/languages";

const ROOT = join(import.meta.dir, "../..");
const read = (path: string) => Bun.file(join(ROOT, path)).text();

/** Every committed Markdown doc; the samples are notes, with links of their own kind. */
function docs(): string[] {
  return ["*.md", "docs/**/*.md", ".claude/**/*.md"]
    .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT, dot: true })])
    .filter((path) => !path.endsWith(".local.md"));
}

/** The text without fenced blocks: a fence closes with the same mark, at least as long. */
function withoutFences(text: string): string {
  let fence = "";
  return text
    .split("\n")
    .filter((line) => {
      const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (!fence) {
        if (mark) fence = mark[1]!;
        return !mark;
      }
      if (mark && mark[1]!.startsWith(fence) && !mark[2]!.trim()) fence = "";
      return false;
    })
    .join("\n");
}

/** The anchors GitHub gives a page's headings. */
function anchors(text: string): Set<string> {
  const found = new Set<string>();
  for (const [, heading] of withoutFences(text).matchAll(/^#{1,6} (.+)$/gm)) {
    const slug = heading!
      .replace(/\]\([^)]*\)/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "")
      .replaceAll(" ", "-");
    let name = slug;
    for (let n = 1; found.has(name); n++) name = `${slug}-${n}`;
    found.add(name);
  }
  return found;
}

test("links between the docs lead to a file, and to a heading in it", async () => {
  const pages = docs();
  expect(pages).toContain("docs/manual/README.md");
  const broken: string[] = [];
  let checked = 0;
  for (const page of pages) {
    // Inline code holds examples of links, not links.
    const text = withoutFences(await read(page)).replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, "");
    for (const [, target] of text.matchAll(/(?:\]\(|<img src=")([^)\s"]+)/g)) {
      if (/^[a-z]+:/i.test(target!)) continue;
      checked++;
      const [path, anchor] = target!.split("#") as [string, string?];
      const file = path ? relative(ROOT, join(ROOT, dirname(page), decodeURIComponent(path))) : page;
      if (!existsSync(join(ROOT, file))) broken.push(`${page}: ${target} (no such file)`);
      else if (anchor && !anchors(await read(file)).has(anchor)) broken.push(`${page}: ${target} (no such heading)`);
    }
  }
  expect(broken).toEqual([]);
  expect(checked).toBeGreaterThan(100);
});

test("links to the repository on GitHub, in the docs, Help and a new Home, lead to a file or folder", async () => {
  const sources = [...docs(), "samples/notes/Home.md", "src/client/help.ts", ...LANGUAGES.map((language) => `src/shared/i18n/${language}.ts`)];
  const broken: string[] = [];
  for (const source of sources) {
    for (const [, path] of (await read(source)).matchAll(/dsolera\/helium-notes\/(?:(?:tree|blob)\/)?main\/([\w./-]+)/g)) {
      if (!existsSync(join(ROOT, path!))) broken.push(`${source}: ${path}`);
    }
  }
  expect(broken).toEqual([]);
});

/** Defaults the README gives in words. */
const IN_WORDS: Record<string, string> = {
  "journal.folder": "*(off)*",
  "instance.name": "*(its address)*",
  maps: "Google Maps",
};
/** Options whose values are a fixed list. */
const CHOICES: Record<string, readonly string[]> = {
  "appearance.palette": PALETTES,
  "appearance.font": FONTS,
  "appearance.dates": DATE_FORMATS,
  "appearance.numbers": NUMBER_FORMATS,
  "external-images": EXTERNAL_IMAGES,
};

test("the README's table has every config.yaml option, with its default and values", async () => {
  const section = (await read("README.md")).split("### Options in config.yaml")[1]!.split("\n### ")[0]!;
  const rows = new Map(
    [...section.matchAll(/^\| `([^`]+)` \| (.+?) \| (.+?) \| .+ \|$/gm)].map((m) => [m[1]!, { given: m[2]!, values: m[3]! }]),
  );
  expect([...rows.keys()].sort()).toEqual(CONFIG_OPTIONS.map((option) => option.key as string).sort());
  for (const option of CONFIG_OPTIONS) {
    const { given, values } = rows.get(option.key)!;
    const at = `${option.key}: `;
    if (IN_WORDS[option.key]) expect(at + given).toBe(at + IN_WORDS[option.key]);
    else expect([option.key, option.parse(parseYaml(given.replaceAll("`", "")))]).toEqual([option.key, option.default]);

    const quoted = [...values.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    const choices = CHOICES[option.key];
    if (choices) expect([option.key, ...quoted]).toEqual([option.key, ...choices]);
    if (option.key === "appearance.language") expect(quoted).toEqual(expect.arrayContaining([...LANGUAGES]));
    if (typeof option.default === "boolean") expect([option.key, ...quoted]).toEqual([option.key, "true", "false"]);

    const range = values.match(/(\d+) to (\d+)/);
    if (typeof option.default === "number") expect([option.key, range !== null]).toEqual([option.key, true]);
    if (range) {
      const [min, max] = [Number(range[1]), Number(range[2])];
      const taken = [min - 1, min, max, max + 1].map((n) => option.parse(n) !== null);
      expect([option.key, ...taken]).toEqual([option.key, false, true, true, false]);
    }
  }
});
