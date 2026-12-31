/** What the Web link dialog reads and writes (Requirements: 65). */
import { describe, expect, test } from "bun:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { createRenderer } from "./markdown";
import { shownAs, shownByDefault, shownText, webAddress, webLinkPlace, writeWebLink, writtenAddress, type WebLink } from "./web-link-dialog";

/** What is at the cursor (`‸`) or the selection (`^…^`). */
function at(doc: string) {
  const marks = [...doc.matchAll(/[‸^]/g)].map((m, i) => m.index - i);
  const text = doc.replace(/[‸^]/g, "");
  const state = EditorState.create({ doc: text, selection: { anchor: marks[0]!, head: marks[1] ?? marks[0]! }, extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const place = webLinkPlace(state);
  return { ...place, written: text.slice(place.from, place.to) };
}
const link = (more: Partial<WebLink>): WebLink => ({ address: "https://a.org", text: "", title: "", bare: false, ...more });

describe("the link the cursor is in", () => {
  test("in every form, with its parts", () => {
    expect(at('See [the ‸docs](https://a.org "Docs") now')).toMatchObject({ written: '[the docs](https://a.org "Docs")', link: link({ text: "the docs", title: ' "Docs"' }) });
    expect(at("^[a \\[b\\]](https://a.org/x_(y))^").link).toEqual(link({ address: "https://a.org/x_(y)", text: "a \\[b\\]" }));
    expect(at("[](‸)").link).toEqual(link({ address: "" }));
    expect(at("[list](<My ‸files/a.txt>)").link).toEqual(link({ address: "My files/a.txt", text: "list" }));
    expect(at("<https://a.‸org>").link).toEqual(link({}));
    expect(at("<anna@‸a.org>").link).toEqual(link({ address: "anna@a.org" }));
    expect(at("(see https://a.‸org/x_(y)).")).toMatchObject({ written: "https://a.org/x_(y)", link: link({ address: "https://a.org/x_(y)", bare: true }) });
    expect(at("| a |\n| - |\n| [x\\|y](https://a.‸org) |")).toMatchObject({ table: true, link: link({ text: "x|y" }) });
  });

  test("not beside one, in code, escaped, nor a wikilink; after an image", () => {
    for (const doc of ["[a](https://a.org)‸", "`[a](https://a.‸org)`", "\\[a](re‸l)", "[[No‸te]]", "[ ] ta‸sk (x)"]) expect({ doc, link: at(doc).link }).toEqual({ doc, link: null });
    expect(at("![a](b‸.png) c")).toMatchObject({ from: 11, to: 11, link: null });
  });

  test("an image of another site, or a video, to change", () => {
    expect(at('![A tray](https://a.‸org/t.png "T") c')).toMatchObject({ written: '![A tray](https://a.org/t.png "T")', link: link({ address: "https://a.org/t.png", text: "A tray", title: ' "T"', image: true }) });
    expect(at("![](//a.org/‸t.png)").link).toMatchObject({ image: true });
    // Inside a link, it is the link's text.
    expect(at("[![a](https://a.org/‸t.png)](https://b.org)").link).toMatchObject({ address: "https://b.org" });
  });

  test("what is selected; not over several lines", () => {
    expect(at("see ^the docs^ now")).toMatchObject({ link: null, selected: "the docs" });
    expect(at("^a\nb^")).toMatchObject({ from: 3, to: 3, selected: "" });
  });
});

test("an address as typed is completed, and holds nothing that ends the link", () => {
  const cases: [string, string | null][] = [
    ["example.com", "https://example.com"],
    [" example.com/a b ", "https://example.com/a%20b"],
    ["example.com:8080/x", "https://example.com:8080/x"],
    ["localhost:3000", "http://localhost:3000"],
    ["192.168.1.5/admin", "http://192.168.1.5/admin"],
    ["anna@example.com", "mailto:anna@example.com"],
    ["tel:+39012345", "tel:+39012345"],
    ["https://a.org/x_(y)", "https://a.org/x_(y)"],
    ["https://a.org/x)|", "https://a.org/x%29%7C"],
    ["https://", null],
    ["javascript:alert(1)", null],
    ["just words", null],
    ["word", null],
    ["", null],
  ];
  for (const [typed, address] of cases) expect({ typed, address: webAddress(typed) }).toEqual({ typed, address });
});

test("a link not to the web is kept, or goes to another such place", () => {
  const file = link({ address: "Attachments/a.txt" });
  expect(writtenAddress("Attachments/a.txt", file)).toBe("Attachments/a.txt");
  expect(writtenAddress("Attachments/b c.txt", file)).toBe("Attachments/b%20c.txt");
  expect(writtenAddress("javascript:x", file)).toBeNull();
  expect(writtenAddress("words", link({}))).toBeNull();
  expect(writtenAddress("words", null)).toBeNull();
});

test("what an address can be shown as, and is unless told otherwise", () => {
  const VIDEO = "https://youtu.be/aB3_-xYz901";
  expect([VIDEO, "https://a.org/t.png", "https://a.org/page", "mailto:a@b.c", "Attachments/a.png", null].map((a) => shownAs(a, false))).toEqual(["video", "image", "image", null, null, null]);
  expect([VIDEO, "https://a.org/t.png"].map((a) => shownAs(a, true))).toEqual([null, "image"]);
  expect([VIDEO, "https://a.org/T.JPG?w=1", "https://a.org/page", "https://a.org/?f=t.png"].map(shownByDefault)).toEqual([true, true, false, false]);
});

describe("the Markdown written", () => {
  test("an image, its description optional", () => {
    expect(writeWebLink("https://a.org/t.png", "a [b]", null, false, true)).toBe("![a \\[b\\]](https://a.org/t.png)");
    expect(writeWebLink("https://a.org/t.png", "", null, false, true)).toBe("![](https://a.org/t.png)");
    expect(writeWebLink("https://a.org/t.png", "x|y", null, true, true)).toBe("![x\\|y](https://a.org/t.png)");
    const there = link({ text: "A *tray*", title: ' "T"', image: true });
    expect(writeWebLink("https://a.org/u.png", "A *tray*", there, false, true)).toBe('![A *tray*](https://a.org/u.png "T")');
    expect(writeWebLink("https://a.org/u.png", "A *tray*", there)).toBe('[A *tray*](https://a.org/u.png "T")');
  });

  test("with a text, its brackets escaped; without one, the address alone", () => {
    expect(writeWebLink("https://a.org", "a [b]", null)).toBe("[a \\[b\\]](https://a.org)");
    expect(writeWebLink("https://a.org", "", null)).toBe("<https://a.org>");
    expect(writeWebLink("mailto:anna@a.org", "", null)).toBe("<anna@a.org>");
    expect(writeWebLink("https://b.org", "", link({ bare: true }))).toBe("https://b.org");
    expect(writeWebLink("a.txt", "", link({ address: "b.txt" }))).toBe("[a.txt](a.txt)");
    expect(writeWebLink("https://a.org", "x|y", null, true)).toBe("[x\\|y](https://a.org)");
  });

  test("a link's own text and title stay as written", () => {
    const own = link({ text: "**a** \\[b\\] ![i](i.png)", title: ' "T"' });
    expect(writeWebLink("https://b.org", shownText(own.text), own)).toBe('[**a** \\[b\\] ![i](i.png)](https://b.org "T")');
  });

  test("view mode makes the link of it", () => {
    const render = createRenderer();
    for (const [typed, text] of [["a.org/x)", "a [b]"], ["a.org/a b", ""], ["anna@a.org", ""], ["a.org/x_(y)", "[[z]]"]] as const) {
      const address = webAddress(typed)!;
      expect(render(writeWebLink(address, text, null), { path: "N", notes: [] })).toContain(`href="${address}"`);
    }
  });
});
