import { expect, test } from "bun:test";
import { GFM, parser } from "@lezer/markdown";
import { createParser, extractNote } from "../shared/markdown-parse";
import { getStyleTags, tags } from "@lezer/highlight";
import { Attribute, Embed, Frontmatter, Hashtag, Highlight, HtmlTags, Icon, PlainCodeBlocks, TaskStates, Wikilink } from "./markdown-syntax";

const md = parser.configure([GFM, Frontmatter, Highlight, Hashtag, Attribute, Wikilink, Embed, TaskStates, HtmlTags]);

/** The text of every Highlight node, as the editor would style it. */
function highlights(src: string): string[] {
  const found: string[] = [];
  md.parse(src).iterate({
    enter(node) {
      if (node.name === "Highlight") found.push(src.slice(node.from, node.to));
    },
  });
  return found;
}

test("the editor parses ==highlight== like view mode", () => {
  expect(highlights("a ==marked== b")).toEqual(["==marked=="]);
  expect(highlights("==**bold** and *italic*==")).toEqual(["==**bold** and *italic*=="]);
  expect(highlights("**==both==**")).toEqual(["==both=="]);
  expect(highlights("one ==a== two ==b==")).toEqual(["==a==", "==b=="]);
});

test("== stays plain in code, with spaces, alone or unclosed", () => {
  expect(highlights("`==code==`")).toEqual([]);
  expect(highlights("```\n==x==\n```")).toEqual([]);
  expect(highlights("a == b == c")).toEqual([]);
  expect(highlights("==open only")).toEqual([]);
  expect(highlights("x = 1")).toEqual([]);
});

/** The tags the editor colours, without `#`. */
function editorTags(src: string): string[] {
  const found: string[] = [];
  md.parse(src).iterate({
    enter(node) {
      if (node.name === "Hashtag") found.push(src.slice(node.from + 1, node.to));
    },
  });
  return found;
}

const viewParser = createParser();
/** The tags view mode links (and the index stores, lowercased). */
const viewTags = (src: string) => extractNote(viewParser, src, "Note").tags.map((t) => t.tag);

test("the editor finds the same hashtags as view mode", () => {
  const cases = [
    "Plan #Garden/veg, and **#work**.",
    "#a at the start, #b-c- and #d/ at the end",
    "## Heading #todo",
    "| #cell |\n| - |",
    "- [ ] buy #milk",
    "issue #12, c#sharp, https://a.b/#frag, ##double, a&#x",
    "\\#escaped &#35;entity `#code`",
    "```\n#fenced\n```",
    "[#label](https://a.b) and [[Ideas|#x]]",
    "a [note] #after a closed bracket",
    "#über #日本 #snake_case",
  ];
  for (const src of cases) expect(editorTags(src).map((t) => t.toLowerCase())).toEqual(viewTags(src));
  expect(editorTags("Plan #Garden/veg")).toEqual(["Garden/veg"]);
});

/** The attributes the editor marks, as `name: value`. */
function editorAttributes(src: string): string[] {
  const found: string[] = [];
  md.parse(src).iterate({
    enter(node) {
      if (node.name === "Attribute") {
        const m = /^\[([^:]+):([^\]]*)\]$/.exec(src.slice(node.from, node.to))!;
        found.push(`${m[1]!.toLowerCase()}: ${m[2]!.trim()}`);
      }
    },
  });
  return found;
}

const viewAttributes = (src: string) => extractNote(viewParser, src, "Note").attributes.map((a) => `${a.name}: ${a.value}`);

test("the editor finds the same attributes as view mode", () => {
  const cases = [
    "[status: active]\n[Due: 2027-03-15]",
    "Met [with: Anna B] today, [prio: 1].",
    "- [ ] Buy compost [due: 2027-02-01]\n- [x] done",
    "| [a: 1] |\n| - |",
    "## Heading [h: 1]",
    "[a: b](https://x.y) [c: d][ref] [[e: f]] `[g: h]` [i: ] [1a: b] [j :k]",
    "```\n[code: x]\n```",
    "[#label: x] [x: #tag]",
  ];
  for (const src of cases) expect(editorAttributes(src)).toEqual(viewAttributes(src));
});

/** What the editor marks as a link or an image, with its marks in brackets. */
function editorLinks(src: string): string[] {
  const found: string[] = [];
  md.parse(src).iterate({
    enter(node) {
      if (node.name === "Link" || node.name === "Image") found.push(`${node.name} ${src.slice(node.from, node.to)}`);
      if (node.name === "LinkMark") found.push(`(${src.slice(node.from, node.to)})`);
    },
  });
  return found;
}

test("the editor marks a wikilink's and an embed's brackets as one pair", () => {
  expect(editorLinks("[[Ideas]] ![[seedlings.png]] [[Garden plan#Seeds|seed #list]]")).toEqual([
    "Link [[Ideas]]",
    "([[)",
    "(]])",
    "Image ![[seedlings.png]]",
    "(![[)",
    "(]])",
    "Link [[Garden plan#Seeds|seed #list]]",
    "([[)",
    "(]])",
  ]);
  // Not a tag inside, as in view mode.
  expect(editorTags("[[Ideas|#x]]")).toEqual([]);
  expect(editorLinks("![alt](x.png) [text](https://a.b)")).toEqual(["Image ![alt](x.png)", "(![)", "(])", "(()", "())", "Link [text](https://a.b)", "([)", "(])", "(()", "())"]);
});

test("the editor finds wikilinks and embeds where view mode does", () => {
  const cases = [
    "![[a.png]] and ![[b c.pdf|x]] and [[Note]] and [[Folder/Note|text]]",
    "[[?]] and [[?|text]] and ![[?]]",
    "`![[code.png]]` `[[Code]]`",
    "![[|x]] ![[a\nb.png]] [[a\nb]] [[]] [[ ]] [[|x]] [[a [b] c]]",
    "- [ ] ![[task.png]] [[Task note]]",
    "| ![[cell.png]] | [[Cell]] |\n| - | - |",
    "[[Unclosed and [[Closed]]",
  ];
  const editor = (src: string) => {
    const found: string[] = [];
    md.parse(src).iterate({
      enter(node) {
        // Lezer's own reading of what is left (`![[|x]]`, an image of `[|x]`) has a one-bracket mark.
        const mark = node.node.firstChild;
        const open = mark?.name === "LinkMark" ? src.slice(mark.from, mark.to) : "";
        const text = src.slice(node.from, node.to);
        if (node.name === "Image" && open === "![[") found.push(`embed ${text.slice(3, -2).split("|")[0]!.trim()}`);
        else if (node.name === "Link" && open === "[[") found.push(`wikilink ${text.slice(2, -2).split("|")[0]!.trim()}`);
      },
    });
    // View mode reads `[[|x]]` as a wikilink too, but extractNote leaves out a link to no target.
    return found.filter((f) => !f.endsWith(" "));
  };
  const view = (src: string) =>
    extractNote(viewParser, src, "Note")
      .links.filter((l) => l.kind === "embed" || l.kind === "wiki")
      .map((l) => `${l.kind === "wiki" ? "wikilink" : "embed"} ${l.target}`);
  for (const src of cases) expect(editor(src)).toEqual(view(src));
});

test("tasks in progress and cancelled have task markers, like [ ] and [x]", () => {
  const markers: string[] = [];
  const doc = "- [/] half\n- [-] gone\n- [x] done\n- [?] not\n";
  md.parse(doc).iterate({
    enter(node) {
      if (node.name === "TaskMarker") markers.push(doc.slice(node.from, node.to));
    },
  });
  expect(markers).toEqual(["[/]", "[-]", "[x]"]);
});

test("a code block's text is plain content, inline code stays monospace", () => {
  const styled = parser.configure([GFM, PlainCodeBlocks]);
  const tagsOf = (src: string, name: string) => {
    const found: string[] = [];
    styled.parse(src).iterate({
      enter(node) {
        if (node.name !== name) return;
        found.push(getStyleTags(node.node)?.tags.map((tag) => (tag === tags.monospace ? "monospace" : tag === tags.content ? "content" : "other")).join() ?? "none");
      },
    });
    return found;
  };
  expect(tagsOf("```query\n#garden\n```", "CodeText")).toEqual(["content"]);
  expect(tagsOf("    indented code", "CodeText")).toEqual(["content"]);
  expect(tagsOf("a `code` b", "InlineCode")).toEqual(["monospace"]);
});

/** The editor's HTML nodes, as `name:text`. */
function editorHtml(src: string): string[] {
  const found: string[] = [];
  md.parse(src).iterate({
    enter(node) {
      if (/HTML|Comment|AllowedTag|ProcessingInstruction/.test(node.name) && node.name !== "HTMLPair") found.push(`${node.name}:${src.slice(node.from, node.to)}`);
    },
  });
  return found;
}

/** The inline tags view mode renders (html_tag tokens), as written. */
function viewHtmlTags(src: string): string[] {
  return viewParser
    .parse(src, {})
    .flatMap((t) => t.children ?? [])
    .filter((t) => t.type === "html_tag")
    .map((t) => `AllowedTag:${t.content}`);
}

test("the editor marks the same inline tags as view mode renders", () => {
  const cases = [
    "Press <kbd>Ctrl</kbd>+<KBD>K</kbd>, H<sub>2</sub>O and a<br>b<br/>c",
    '<abbr title="HyperText">HTML</abbr> <u>open only',
    "</kbd> stray, <u>a <kbd>b</u> c</kbd>",
    "**<sup>1</sup>** <small>x</small> <s>y</s> <del>z</del> <ins>w</ins>",
    "`<kbd>code</kbd>` \\<kbd>escaped</kbd>",
    "<u>first\n\nsecond</u>",
    '<kbd class="x">k</kbd> <abbr title=\'x\'>a</abbr>',
  ];
  for (const src of cases) {
    expect({ src, tags: editorHtml(src).filter((n) => n.startsWith("AllowedTag")) }).toEqual({ src, tags: viewHtmlTags(src) });
  }
});

test("other HTML gets no HTML node in the editor, so it is not coloured", () => {
  for (const src of [
    "<span style=\"color: red\">x</span> <b>y</b> <img src=x>",
    "<div>\n**bold**\n</div>",
    "<script>\nalert(1)\n</script>",
    "<?php echo 1; ?> <![CDATA[x]]> <!DOCTYPE html>",
    "<details ontoggle=x>\n</detail>",
  ]) {
    expect({ src, nodes: editorHtml(src) }).toEqual({ src, nodes: [] });
  }
});

test("the editor marks comments, autolinks stay links, and a section's lines are marked", () => {
  expect(editorHtml("a <!-- note --> b")).toEqual(["Comment:<!-- note -->"]);
  expect(editorHtml("<https://a.b>").length).toBe(0);
  const nodes: string[] = [];
  md.parse("<https://a.b>").iterate({ enter: (n) => void nodes.push(n.name) });
  expect(nodes).toContain("Autolink");
  expect(editorHtml("<details open>\n<summary>Sum **b**</summary>\n\nx\n</details>")).toEqual([
    "AllowedTag:<details open>",
    "AllowedTag:<summary>",
    "AllowedTag:</summary>",
    "AllowedTag:</details>",
  ]);
  expect(editorHtml("<details><summary>S</summary>")).toEqual(["AllowedTag:<details>", "AllowedTag:<summary>", "AllowedTag:</summary>"]);
});

test("the editor finds the same frontmatter as view mode, its marks and keys dimmed", () => {
  const view = createParser();
  const cases = [
    "---\ntitle: Plan\ntags: [a, b]\n\nauthor:\n  name: Anna\n---\n# Plan",
    "---\n---\ntext",
    "---\na: b\n...\n",
    "---\n\nSome text\n\n---\n",
    "---\na: b: c\n---",
    "---\ntitle: Plan\nsta\n---\n# Plan",
    "---\ntitle: Plan\nrooms: [Kitchen\n---",
    "---\nSome text\n---",
    "Intro\n---\na: b\n---",
    "> ---\n> a: b\n> ---",
    "---\na: b",
  ];
  for (const src of cases) {
    const tokens = view.parse(src, {});
    // Lines it takes in view mode: the map of its tokens, or of the first block after an empty one.
    const front = tokens.find((t) => t.type === "frontmatter");
    const first = tokens[0]?.map?.[0] ?? 0;
    const viewLines = front ? front.map![1] : first > 0 ? first : 0;
    let editorLines = 0;
    md.parse(src).iterate({
      enter(node) {
        if (node.name === "Frontmatter") editorLines = src.slice(0, node.to).split("\n").length;
      },
    });
    expect({ src, lines: editorLines }).toEqual({ src, lines: viewLines });
  }
  const marks: string[] = [];
  const src = "---\ntitle: Plan\nlist:\n  - x: y\n---";
  md.parse(src).iterate({
    enter(node) {
      if (node.name.startsWith("Frontmatter") && node.name !== "Frontmatter") marks.push(`${node.name} ${src.slice(node.from, node.to)}`);
    },
  });
  expect(marks).toEqual(["FrontmatterMark ---", "FrontmatterKey title:", "FrontmatterKey list:", "FrontmatterMark ---"]);
});

test("the editor finds the same icons as view mode", () => {
  const withIcon = parser.configure([GFM, Frontmatter, Highlight, Hashtag, Icon, Attribute, Wikilink, Embed, TaskStates, HtmlTags]);
  const editorIcons = (src: string) => {
    const found: string[] = [];
    withIcon.parse(src).iterate({
      enter(node) {
        if (node.name === "Icon") found.push(src.slice(node.from, node.to));
      },
    });
    return found;
  };
  const viewIcons = (src: string) => {
    const found: string[] = [];
    for (const block of createParser().parse(src, {})) {
      for (const t of block.children ?? []) {
        const meta = t.meta as { name: string; outline: boolean } | null;
        if (t.type === "icon") found.push(`icon:${meta!.name}${meta!.outline ? "/outline" : ""}`);
      }
    }
    return found;
  };
  const cases = [
    "Buy icon:cart-shopping and icon:bell/outline.",
    "## icon:seedling Plan",
    "- [ ] icon:car **icon:star** [icon:github x](https://a.b)",
    "favicon:x a/icon:x #icon:x icon:X icon:x- icon:x/bold",
    "`icon:code` icon\\:escaped",
    "```\nicon:fenced\n```",
    "| icon:cell |\n| - |",
  ];
  for (const src of cases) expect(editorIcons(src)).toEqual(viewIcons(src));
  expect(editorIcons("a icon:car b")).toEqual(["icon:car"]);
});

test("a link to a search is a link in the editor, its tags not the note's", () => {
  const src = "[[?is:open #garden|To do]] ![[?is:open]] [[?]]";
  expect(editorLinks(src).filter((l) => !l.startsWith("("))).toEqual(["Link [[?is:open #garden|To do]]", "Link [[?is:open]]", ...editorLinks("[[?]]").filter((l) => !l.startsWith("("))]);
  expect(editorTags(src)).toEqual([]);
});
