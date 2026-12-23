import { expect, test } from "bun:test";
import { htmlToMarkdown } from "./paste-html";

test("formatting becomes Markdown: bold, italics, links, headings, lists, quotes, code", () => {
  expect(htmlToMarkdown('<p>Some <b>bold</b>, <em>italic</em> and <a href="https://example.com/a b">a link</a>.</p>')).toBe(
    "Some **bold**, *italic* and [a link](https://example.com/a%20b).",
  );
  expect(htmlToMarkdown("<h2>Title</h2><p>Text</p>")).toBe("## Title\n\nText");
  expect(htmlToMarkdown("<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul>")).toBe("* one\n* two\n  * nested");
  expect(htmlToMarkdown('<ol start="3"><li>c</li><li>d</li></ol>')).toBe("3. c\n4. d");
  expect(htmlToMarkdown("<blockquote><p>Quoted</p></blockquote>")).toBe("> Quoted");
  expect(htmlToMarkdown("<p>Run <code>ls</code></p><pre><code>a\nb</code></pre>")).toBe("Run `ls`\n\n```\na\nb\n```");
  expect(htmlToMarkdown("<p><del>gone</del></p>")).toBe("~~gone~~");
});

test("Google Docs: the wrapping <b> is not bold; styled spans are", () => {
  const html =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700;">Bold</span><span style="font-weight:400;"> and </span><span style="font-style:italic;font-weight:400;">italic</span></p><ul><li dir="ltr"><p dir="ltr" role="presentation"><span>first</span></p></li><li dir="ltr"><p dir="ltr" role="presentation"><span>second</span></p></li></ul></b>';
  expect(htmlToMarkdown(html)).toBe("**Bold** and *italic*\n\n* first\n* second");
});

test("tables, with the first row as header and | escaped", () => {
  expect(htmlToMarkdown("<table><tr><th>A</th><th>B</th></tr><tr><td>1 | 2</td><td><b>x</b></td></tr></table>")).toBe(
    "| A | B |\n| --- | --- |\n| 1 \\| 2 | **x** |",
  );
});

test("plain text instead: no formatting, code from an editor, empty", () => {
  expect(htmlToMarkdown('<div><span style="color:#333">just text</span></div>')).toBeNull();
  expect(htmlToMarkdown('<div style="font-family: Consolas; white-space: pre;"><div><span style="color: #569cd6;">const</span> a = <b>1</b>;</div></div>')).toBeNull();
  expect(htmlToMarkdown("")).toBeNull();
});

test("what notes use as text is not escaped; what would change the meaning is", () => {
  expect(htmlToMarkdown("<p><b>Pay</b> [due: 2026-12-03] for snake_case #tag</p>")).toBe("**Pay** [due: 2026-12-03] for snake_case #tag");
  expect(htmlToMarkdown("<p><i>a</i> 2 * 3 and _x_</p>")).toBe("*a* 2 \\* 3 and \\_x\\_");
});

test("links and images only to addresses that work from a note", () => {
  expect(htmlToMarkdown('<p><b>x</b> <a href="/about">About</a> <a href="mailto:a@b.c">mail</a></p>')).toBe("**x** About [mail](mailto:a@b.c)");
  expect(htmlToMarkdown('<p><img src="https://e.com/p.png" alt="P"><img src="data:image/png;base64,AAAA"></p>')).toBe("![P](https://e.com/p.png)");
});

test("task list checkboxes", () => {
  expect(htmlToMarkdown('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> todo</li></ul>')).toBe("* [x] done\n* [ ] todo");
});
