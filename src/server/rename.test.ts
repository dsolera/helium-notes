import { describe, expect, test } from "bun:test";
import { createParser, extractNote } from "../shared/markdown-parse";
import { shortestWikilink } from "../shared/links";
import { codeSpans, relativeHref, rewriteFileLinks, rewriteLinks, validNotePath, type Rename } from "./rename";

const md = createParser();

/** Rewrites `content` (the note at `path`) for `rename`, reading the lines the parser finds links on. */
function rewrite(content: string, path: string, rename: Rename, before: string[]): string | null {
  const after = [...before.filter((p) => p !== rename.from), rename.to];
  const lines = new Set(extractNote(md, content, path).links.map((l) => l.line));
  return rewriteLinks(content, path, lines, rename, before, after);
}

const NOTES = ["Welcome", "projects/Garden plan", "projects/Ideas", "work/Ideas", "journal/2026-11-25"];

describe("links to the renamed note", () => {
  const rename = { from: "projects/Garden plan", to: "projects/Vegetable garden" };

  test("wikilinks keep their heading and display text", () => {
    const text = "See [[Garden plan]], [[Garden plan#Layout|the beds]], [[projects/Garden plan]] and [[garden PLAN.md]].\n";
    expect(rewrite(text, "Welcome", rename, NOTES)).toBe(
      "See [[Vegetable garden]], [[Vegetable garden#Layout|the beds]], [[Vegetable garden]] and [[Vegetable garden]].\n",
    );
  });

  test("relative Markdown links, from any folder, with spaces escaped", () => {
    expect(rewrite("[plan](projects/Garden%20plan.md) [same](<projects/Garden plan.md#Layout>)\n", "Welcome", rename, NOTES)).toBe(
      "[plan](projects/Vegetable%20garden.md) [same](<projects/Vegetable%20garden.md#Layout>)\n",
    );
    expect(rewrite("[plan](../projects/Garden%20plan.md \"The plan\")\n", "journal/2026-11-25", rename, NOTES)).toBe(
      '[plan](../projects/Vegetable%20garden.md "The plan")\n',
    );
  });

  test("links in a list block's items, but not their code, nor other blocks'", () => {
    const text = (n: string) =>
      `# Shop\n\n\`\`\`list title="A"\n* [ ] Paint for [[${n}]]\n* [x] \`[[Garden plan]]\` and [[${n}|it]]\n\n* [plan](projects/${n.replace(" ", "%20")}.md)\n\`\`\`\n\n\`\`\`\n[[Garden plan]]\n\`\`\`\n\nThen \`[[Garden plan]]\` and [[${n}]].\n`;
    expect(rewrite(text("Garden plan"), "Welcome", rename, NOTES)).toBe(text("Vegetable garden"));
    // CRLF, in a quote, left open.
    expect(rewrite("> ~~~list\r\n> * [ ] [[Garden plan]]\r\n", "Welcome", rename, NOTES)).toBe("> ~~~list\r\n> * [ ] [[Vegetable garden]]\r\n");
  });

  test("nothing else changes: other links, code, line endings", () => {
    const text = "# Title\r\n\r\n[[Ideas]] and [[Garden plan]]\r\n\r\n```\r\n[[Garden plan]]\r\n```\r\n\r\n`[[Garden plan]]` alone\r\n";
    expect(rewrite(text, "projects/Ideas", rename, NOTES)).toBe(
      "# Title\r\n\r\n[[Ideas]] and [[Vegetable garden]]\r\n\r\n```\r\n[[Garden plan]]\r\n```\r\n\r\n`[[Garden plan]]` alone\r\n",
    );
    expect(rewrite("[[Ideas]] and [[Reading list]]\n", "Welcome", rename, NOTES)).toBeNull();
  });

  test("moved to another folder: the folder goes in the link when the name is not enough", () => {
    const toWork = { from: "projects/Ideas", to: "work/Ideas 2" };
    expect(rewrite("[[Ideas]]\n", "projects/Garden plan", toWork, NOTES)).toBe("[[Ideas 2]]\n");
    // Three notes called Ideas: from Welcome the name alone reaches the first one nearest the
    // top (projects/Ideas), so the link needs the folder.
    const shared = { from: "projects/Garden plan", to: "zeta/Ideas" };
    expect(rewrite("[[Garden plan]]\n", "Welcome", shared, NOTES)).toBe("[[zeta/Ideas]]\n");
    // Where it is the first one, the name is enough.
    expect(rewrite("[[Garden plan]]\n", "Welcome", { from: "projects/Garden plan", to: "archive/Ideas" }, NOTES)).toBe("[[Ideas]]\n");
  });
});

describe("code is never rewritten", () => {
  const rename = { from: "projects/Garden plan", to: "projects/Beds" };

  test("inline code beside a real link, with one or two backticks, or spanning two lines", () => {
    const text =
      "Use `[[Garden plan]]` or ``[[Garden plan]] and `x` `` for [[Garden plan]].\n" +
      "Link with `[plan](projects/Garden%20plan.md)`: [plan](projects/Garden%20plan.md)\n" +
      "A span `starting [[Garden plan]]\non two lines` then [[Garden plan]]\n";
    expect(rewrite(text, "Welcome", rename, NOTES)).toBe(
      "Use `[[Garden plan]]` or ``[[Garden plan]] and `x` `` for [[Beds]].\n" +
        "Link with `[plan](projects/Garden%20plan.md)`: [plan](projects/Beds.md)\n" +
        "A span `starting [[Garden plan]]\non two lines` then [[Beds]]\n",
    );
  });

  test("a lone or escaped backtick is text: the link after it still changes", () => {
    expect(rewrite("A lone ` then [[Garden plan]]\n", "Welcome", rename, NOTES)).toBe("A lone ` then [[Beds]]\n");
    expect(rewrite("Escaped \\` [[Garden plan]] \\`\n", "Welcome", rename, NOTES)).toBe("Escaped \\` [[Beds]] \\`\n");
  });

  test("code spans: matching runs, not across a blank line", () => {
    const spans = (t: string) => codeSpans(t).map(([a, b]) => t.slice(a, b));
    expect(spans("a `b` c ``d ` e`` f")).toEqual(["`b`", "``d ` e``"]);
    expect(spans("`open\n\nclosed`")).toEqual([]);
    expect(spans("\\`not` `yes`")).toEqual(["` `"]);
  });
});

describe("links that would change by accident", () => {
  test("a new name shared with another note: links to that one keep their target", () => {
    // Renaming Welcome to "Ideas" in projects/ would steal [[Ideas]] from work/Ideas in work/.
    const before = ["Welcome", "work/Ideas", "work/Standup", "projects/Plan"];
    const rename = { from: "Welcome", to: "projects/Ideas" };
    expect(rewrite("See [[Ideas]].\n", "work/Standup", rename, before)).toBeNull(); // Same folder wins: unchanged.
    expect(rewrite("See [[Ideas]].\n", "projects/Plan", rename, before)).toBe("See [[work/Ideas]].\n");
  });

  test("a link to a missing note stays, even if the new name now completes it", () => {
    expect(rewrite("[[Reading list]]\n", "Welcome", { from: "work/Ideas", to: "Reading list" }, NOTES)).toBeNull();
  });
});

describe("the moved note itself", () => {
  test("its relative links still reach the same files from the new folder", () => {
    const text = "![Beds](attachments/garden-layout.svg)\n\n[seeds](attachments/seed%20list.txt) [home](../Welcome.md) [web](https://example.com/a.md)\n";
    expect(rewrite(text, "projects/Garden plan", { from: "projects/Garden plan", to: "archive/2026/Garden plan" }, NOTES)).toBe(
      "![Beds](../../projects/attachments/garden-layout.svg)\n\n[seeds](../../projects/attachments/seed%20list.txt) [home](../../Welcome.md) [web](https://example.com/a.md)\n",
    );
  });

  test("renamed in its folder: its relative links are left as written", () => {
    const text = "![](./attachments/a%20b.png) [[Ideas]]\n";
    expect(rewrite(text, "projects/Garden plan", { from: "projects/Garden plan", to: "projects/Beds" }, NOTES)).toBeNull();
  });

  test("its wikilinks follow the folder preference of the new folder", () => {
    // From projects/, [[Ideas]] meant projects/Ideas; from work/, it would mean work/Ideas.
    const text = "[[Ideas]] and [[Garden plan]] and [[#Layout]]\n";
    expect(rewrite(text, "projects/Garden plan", { from: "projects/Garden plan", to: "work/Garden plan" }, NOTES)).toBe(
      "[[projects/Ideas]] and [[Garden plan]] and [[#Layout]]\n",
    );
  });

  test("links to itself follow it", () => {
    expect(rewrite("[me](Garden%20plan.md) [[Garden plan]]\n", "projects/Garden plan", { from: "projects/Garden plan", to: "projects/Beds" }, NOTES)).toBe(
      "[me](Beds.md) [[Beds]]\n",
    );
  });
});

test("shortest wikilink and relative address", () => {
  expect(shortestWikilink("work/Ideas", "Welcome", NOTES)).toBe("work/Ideas");
  expect(shortestWikilink("work/Ideas", "work/Standup", NOTES)).toBe("Ideas");
  expect(shortestWikilink("journal/2026-11-25", "Welcome", NOTES)).toBe("2026-11-25");
  expect(relativeHref("projects/Plan", "projects/attachments/a b (1).png")).toBe("attachments/a%20b%20%281%29.png");
  expect(relativeHref("a/b/Note", "c/Other.md")).toBe("../../c/Other.md");
  expect(relativeHref("Note", "Other.md")).toBe("Other.md");
  expect(relativeHref("a/Note", "a/Other#1.md")).toBe("Other%231.md");
});

test("names a note may have", () => {
  for (const ok of ["Plan", "projects/New plan", "a/b/c", "Café 2026", "Settings"]) expect(validNotePath(ok)).toBe(true);
  for (const bad of ["", "/Plan", "Plan/", "a//b", ".hidden", "a/.git/b", "..", "a/../b", " Plan", "Plan ", "a\\b", "a\0b"]) {
    expect(validNotePath(bad)).toBe(false);
  }
});

describe("embeds, ![[file]]", () => {
  const FILES = ["projects/attachments/seedlings.png", "journal/attachments/seedlings.png", "projects/attachments/seed list.txt", "photos/hills.jpg"];

  /** Rewrites `content` (the note at `path`) for an attachment moved from `from` to `to`. */
  function moveFile(content: string, path: string, from: string, to: string): string | null {
    const after = [...FILES.filter((f) => f !== from), to];
    const lines = new Set(extractNote(md, content, path).links.map((l) => l.line));
    return rewriteFileLinks(content, path, lines, from, to, FILES, after);
  }

  test("an attachment renamed or moved: its embeds follow, keeping their text", () => {
    const text = "![[seed list.txt]] ![[attachments/seed list.txt|the list]] ![[seedlings.png]]\n";
    expect(moveFile(text, "projects/Plan", "projects/attachments/seed list.txt", "projects/attachments/seeds.txt")).toBe(
      "![[seeds.txt]] ![[seeds.txt|the list]] ![[seedlings.png]]\n",
    );
    // To a name another file has: as many folders go in as it takes.
    expect(moveFile("![[hills.jpg|300]]\n", "Welcome", "photos/hills.jpg", "zoo/x/seed list.txt")).toBe("![[x/seed list.txt|300]]\n");
  });

  test("a new shared name: embeds of the other file keep it; code and missing files stay", () => {
    // From journal/, ![[seedlings.png]] meant journal/attachments/; a file of that name in journal/ would take it over.
    expect(moveFile("![[seedlings.png]] `![[seedlings.png]]` ![[gone.png]]\n", "journal/2026-11-25", "photos/hills.jpg", "journal/seedlings.png")).toBe(
      "![[attachments/seedlings.png]] `![[seedlings.png]]` ![[gone.png]]\n",
    );
  });

  test("wikilinks to files follow too; a wikilink to a note is not touched", () => {
    expect(
      moveFile("[[seed list.txt]] [[seed list.txt|the list]] [seeds](attachments/seed%20list.txt) [[Plan]]\n", "projects/Plan", "projects/attachments/seed list.txt", "projects/seeds.txt"),
    ).toBe("[[seeds.txt]] [[seeds.txt|the list]] [seeds](seeds.txt) [[Plan]]\n");
    // A new shared name takes nothing over: the link gets a folder to keep its file.
    expect(moveFile("[[seedlings.png]]\n", "journal/2026-11-25", "photos/hills.jpg", "journal/seedlings.png")).toBe(
      "[[attachments/seedlings.png]]\n",
    );
    // A note named like a file: unchanged when the file goes, the link is to the note then.
    expect(moveFile("[[gone.png]]\n", "Welcome", "photos/hills.jpg", "photos/x.jpg")).toBeNull();
  });

  test("a note renamed: wikilinks to files are left alone, and its new link never names a file", () => {
    const lines = (t: string, p: string) => new Set(extractNote(md, t, p).links.map((l) => l.line));
    const text = "[[seed list.txt]] [[Garden plan]]\n";
    const rename = { from: "projects/Garden plan", to: "projects/seed list.txt" };
    const after = NOTES.map((n) => (n === rename.from ? rename.to : n));
    expect(rewriteLinks(text, "Welcome", lines(text, "Welcome"), rename, NOTES, after, FILES)).toBe(
      "[[seed list.txt]] [[projects/seed list.txt]]\n",
    );
  });

  test("an embed that names a note follows it, as a wikilink does; one that reaches a file does not", () => {
    const rename = { from: "projects/Garden plan", to: "projects/Beds" };
    expect(rewrite("![[Garden plan]] ![[Garden plan#Soil|the soil]] [[Garden plan]] ![[Gone]] `![[Garden plan]]`\n", "Welcome", rename, NOTES)).toBe(
      "![[Beds]] ![[Beds#Soil|the soil]] [[Beds]] ![[Gone]] `![[Garden plan]]`\n",
    );
    const text = "![[Garden plan]] [[Garden plan]]\n";
    const after = NOTES.map((n) => (n === rename.from ? rename.to : n));
    const lines = new Set(extractNote(md, text, "Welcome").links.map((l) => l.line));
    expect(rewriteLinks(text, "Welcome", lines, rename, NOTES, after, ["photos/Garden plan"])).toBe("![[Garden plan]] [[Beds]]\n");
  });

  test("the moved note: its embeds and wikilinks to files still reach the same files from the new folder", () => {
    const lines = (t: string) => new Set(extractNote(md, t, "projects/Plan").links.map((l) => l.line));
    const text = "![[seedlings.png]] ![[seed list.txt]] [[seedlings.png|photo]]\n";
    const rename = { from: "projects/Plan", to: "journal/Plan" };
    expect(rewriteLinks(text, "projects/Plan", lines(text), rename, ["projects/Plan"], ["journal/Plan"], FILES)).toBe(
      "![[projects/attachments/seedlings.png]] ![[seed list.txt]] [[projects/attachments/seedlings.png|photo]]\n",
    );
  });
});

test("a link to a search is left alone, whatever it holds", () => {
  const before = ["Welcome", "Ideas", "?Ideas"];
  expect(rewrite("[[Ideas]] and [[?Ideas]] and [[?Ideas|Ideas]]\n", "Welcome", { from: "Ideas", to: "Plans" }, before)).toBe("[[Plans]] and [[?Ideas]] and [[?Ideas|Ideas]]\n");
  expect(rewrite("[[Welcome]] [[?Ideas]]\n", "Welcome", { from: "?Ideas", to: "Plans" }, before)).toBeNull();
});
