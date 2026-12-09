import { expect, test } from "bun:test";
import { GFM, parser } from "@lezer/markdown";
import { createParser, extractNote } from "../shared/markdown-parse";
import { getStyleTags, tags } from "@lezer/highlight";
import { Attribute, Embed, Hashtag, Highlight, PlainCodeBlocks, TaskStates } from "./markdown-syntax";

const md = parser.configure([GFM, Highlight, Hashtag, Attribute, Embed, TaskStates]);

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

/** What the editor marks as a link (`[x]` inside `[[x]]` or `![[x]]`), and its marks. */
function editorLinks(src: string): string[] {
  const found: string[] = [];
  md.parse(src).iterate({
    enter(node) {
      if (node.name === "Link" || node.name === "Image") found.push(`${node.name} ${src.slice(node.from, node.to)}`);
    },
  });
  return found;
}

test("the editor marks embeds the way it marks wikilinks, where view mode finds them", () => {
  expect(editorLinks("[[Ideas]] ![[seedlings.png]] ![[seed list.txt|the list]]")).toEqual([
    "Link [Ideas]",
    "Link [seedlings.png]",
    "Link [seed list.txt|the list]",
  ]);
  const cases = ["![[a.png]] and ![[b c.pdf|x]]", "`![[code.png]]`", "![[|x]] ![[a\nb.png]]", "- [ ] ![[task.png]]", "| ![[cell.png]] |\n| - |"];
  // An embed: a link right after `![` that is not inside an image (lezer's own reading of `![[…]]`).
  const embeds = (src: string) => {
    const found: string[] = [];
    let image = -1;
    md.parse(src).iterate({
      enter(node) {
        if (node.name === "Image") image = node.to;
        else if (node.name === "Link" && node.from >= image && src.slice(node.from - 2, node.from) === "![") {
          found.push(src.slice(node.from + 1, node.to - 1).split("|")[0]!.trim());
        }
      },
    });
    return found;
  };
  const viewEmbeds = (src: string) => extractNote(viewParser, src, "Note").links.filter((l) => l.kind === "embed").map((l) => l.target);
  for (const src of cases) expect(embeds(src)).toEqual(viewEmbeds(src));
  expect(editorLinks("![alt](x.png)")).toEqual(["Image ![alt](x.png)"]);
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
