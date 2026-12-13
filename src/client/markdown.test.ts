import { describe, expect, test } from "bun:test";
import { resolveRelative, resolveWikilink, notePathFromUrl, noteUrl } from "../shared/links";
import { createRenderer } from "./markdown";

const NOTES = ["Welcome", "projects/Garden plan", "projects/Ideas", "work/Ideas", "journal/2026-11-25", "a/b/Deep"];

describe("wikilinks", () => {
  test("by name, by path and by path suffix", () => {
    expect(resolveWikilink("Garden plan", "Welcome", NOTES)).toEqual({ path: "projects/Garden plan", exists: true });
    expect(resolveWikilink("work/Ideas", "Welcome", NOTES)).toEqual({ path: "work/Ideas", exists: true });
    expect(resolveWikilink("b/Deep", "Welcome", NOTES)).toEqual({ path: "a/b/Deep", exists: true });
    expect(resolveWikilink("2026-11-25", "Welcome", NOTES)).toEqual({ path: "journal/2026-11-25", exists: true });
    expect(resolveWikilink("Garden plan.md#Layout", "Welcome", NOTES).path).toBe("projects/Garden plan");
  });

  test("case is ignored only without an exact match", () => {
    expect(resolveWikilink("garden PLAN", "Welcome", NOTES).path).toBe("projects/Garden plan");
  });

  test("a shared name prefers the linking note's folder", () => {
    expect(resolveWikilink("Ideas", "work/Other", NOTES).path).toBe("work/Ideas");
    expect(resolveWikilink("Ideas", "projects/Garden plan", NOTES).path).toBe("projects/Ideas");
  });

  test("a missing note goes in the link's folder or at the top", () => {
    expect(resolveWikilink("Reading list", "projects/Garden plan", NOTES)).toEqual({ path: "Reading list", exists: false });
    expect(resolveWikilink("books/Reading list", "Welcome", NOTES)).toEqual({ path: "books/Reading list", exists: false });
  });
});

describe("relative links", () => {
  test("resolve against the note's folder", () => {
    expect(resolveRelative("attachments/photo.jpg", "projects/Plan")).toBe("projects/attachments/photo.jpg");
    expect(resolveRelative("../Welcome.md", "projects/Plan")).toBe("Welcome.md");
    expect(resolveRelative("./a%20b.png", "Plan")).toBe("a b.png");
  });

  test("other links and escapes are not relative", () => {
    for (const href of ["https://example.com", "mailto:a@b.c", "/api/notes", "#top", "../x.png", ""]) {
      expect(resolveRelative(href, "Plan")).toBeNull();
    }
  });
});

test("note URLs are at the root and round-trip", () => {
  expect(noteUrl("projects/Garden plan")).toBe("/projects/Garden%20plan");
  for (const path of ["Welcome", "projects/Garden plan", "a/ü #?%/b", "Settings", "api/Notes", "settings", "~/x", "fonts"]) {
    expect(notePathFromUrl(new URL(noteUrl(path), "http://x").pathname)).toBe(path);
  }
});

test("reserved first segments use the explicit form, and app pages are not notes", () => {
  expect(noteUrl("api/Notes")).toBe("/~/api/Notes");
  expect(noteUrl("settings")).toBe("/~/settings");
  expect(noteUrl("Settings")).toBe("/Settings");
  expect(noteUrl("search")).toBe("/~/search");
  expect(noteUrl("share")).toBe("/~/share");
  expect(noteUrl("Search")).toBe("/Search");
  expect(noteUrl("calendar/Trip")).toBe("/~/calendar/Trip");
  expect(noteUrl("Calendar")).toBe("/Calendar");
  for (const page of ["/", "/search", "/calendar", "/share", "/settings/account", "/api/notes", "/fonts/x.woff2", "/_bun/client"]) {
    expect(notePathFromUrl(page)).toBeNull();
  }
});

/**
 * The renderer, without the source lines on blocks (`data-line` on everything but the task
 * checkbox), which only "blocks carry the line they start on" checks.
 */
function withoutLines(): ReturnType<typeof createRenderer> {
  const render = createRenderer();
  return (source, env) => render(source, env).replace(/<(?!input\b)([a-z0-9]+)([^>]*?) data-line="\d+"/g, "<$1$2");
}

describe("rendering", () => {
  const render = withoutLines();
  const withLines = createRenderer();
  const env = { path: "projects/Garden plan", notes: NOTES };

  test("images and attachments go through the files API, relative to the note", () => {
    const html = render("![Seedlings](attachments/seedlings.png)\n\n[list](attachments/seed-list.txt)", env);
    expect(html).toContain('src="/api/file?path=projects%2Fattachments%2Fseedlings.png"');
    expect(html).toContain('href="/api/file?path=projects%2Fattachments%2Fseed-list.txt"');
  });

  test("a query block becomes a widget placeholder; other code stays code", () => {
    const html = withLines('Intro\n\n```query title="A <b>" limit=3\nis:open #x\n```\n\n```ts\nconst a = 1;\n```\n', env);
    expect(html).toContain(
      '<div class="widget" data-kind="query" data-line="2" data-info="query title=&quot;A &lt;b&gt;&quot; limit=3" data-query="is:open #x\n"><p class="muted widget-status">Loading…</p></div>',
    );
    expect(html).toContain('class="language-ts">const a = 1;');
  });

  test("relative links to notes open in the app", () => {
    expect(render("[home](../Welcome.md)", env)).toContain('href="/Welcome" data-nav=""');
  });

  test("wikilinks, existing and missing", () => {
    const html = render("[[Ideas|the ideas]] and [[Reading list]]", env);
    expect(html).toContain('<a href="/projects/Ideas" class="wikilink" data-nav>the ideas</a>');
    expect(html).toContain('<a href="/Reading%20list" class="wikilink missing" data-nav');
  });

  test("hashtags link to the search for the tag, as written", () => {
    const html = render("Plan #Garden/veg, and **#work**.", env);
    // The comma touches the tag: its pill keeps within it on that side (styles.css).
    expect(html).toContain('<a href="/search?q=%23Garden%2Fveg" class="hashtag touches-end" data-nav>#Garden/veg</a>,');
    expect(html).toContain('<strong class="bold"><a href="/search?q=%23work" class="hashtag" data-nav>#work</a></strong>');
  });

  test("a pill with text right against it is marked on that side, so it covers none of it", () => {
    const cls = (src: string) => /class="(attribute|hashtag)([^"]*)"/.exec(render(src, env))![2];
    expect(cls("ab[k: v]cd")).toBe(" touches-start touches-end");
    expect(cls("ab[k: v] cd")).toBe(" touches-start");
    expect(cls("[k: v]cd")).toBe(" touches-end");
    expect(cls("a [k: v] b")).toBe("");
    expect(cls("(#tag)")).toBe(" touches-start touches-end");
    expect(cls("==[k: v]==")).toBe("");
  });

  test("not hashtags: headings, numbers, words, URLs, escapes, code and link text", () => {
    const html = render(
      "# Heading\n\nissue #12, c#sharp, https://a.b/#frag \\#escaped &#35;entity `#code` [#label](https://a.b) [[Ideas|#x]]",
      env,
    );
    expect(html).not.toContain('class="hashtag"');
    expect(html).toContain("#escaped");
    expect(html).toContain("#entity");
  });

  test("a tag in a table cell and in a task", () => {
    const html = render("| t |\n| - |\n| #a |\n\n- [ ] buy #b", env);
    expect(html.match(/class="hashtag"/g)?.length).toBe(2);
  });

  test("attributes link to the search for their value, without the brackets", () => {
    expect(render("[status: active]", env)).toContain(
      '<a href="/search?q=status%3Aactive" class="attribute" data-nav><span class="attribute-name">status:</span> <span class="attribute-value">active</span></a>',
    );
    expect(render("Met [With: Anna B] today", env)).toContain('href="/search?q=with%3A%22Anna%20B%22"');
    const task = render("- [ ] Buy [due: 2099-02-01]", env);
    expect(task).toContain('class="task-checkbox"');
    expect(task).toContain('class="attribute"');
    expect(render("[a: b](https://x.y) `[c: d]` [e: <b>]", env)).not.toContain('<span class="attribute-name">a');
    expect(render("[e: <b>]", env)).toContain('<span class="attribute-value">&lt;b&gt;</span></a>');
    expect(render("[note: a value long enough to wrap on a phone]", env)).toContain("<span>a value long enough");
    // A link whose text holds an attribute stays a link, with the attribute as text.
    expect(render("[see [k: l]](https://x.y)", env)).toContain('<a href="https://x.y" target="_blank" rel="noopener noreferrer">see [k: l]</a>');
  });

  test("a location opens the map of config.yaml, Google Maps by default; one it cannot read is an ordinary attribute", () => {
    expect(render("Here [location: 45.46421, 9.19003]", env)).toContain(
      '<a href="https://www.google.com/maps/search/?api=1&amp;query=45.46421,9.19003" target="_blank" rel="noopener noreferrer" class="attribute attribute-location" title="Open in a map">',
    );
    const apple = render("- [ ] Bench [Location: -33.8568,151.2153]", { ...env, maps: "https://maps.apple.com/?ll={lat},{lon}&q={lat},{lon}" });
    expect(apple).toContain('href="https://maps.apple.com/?ll=-33.85680,151.21530&amp;q=-33.85680,151.21530"');
    expect(apple).toContain('<span class="attribute-value">-33.8568,151.2153</span>');
    expect(render("[location: the garden]", env)).toContain('href="/search?q=location%3A%22the%20garden%22"');
  });

  test("a due date is coloured by how soon it is, on the given day", () => {
    const now = new Date(2026, 10, 30, 23, 59);
    const cls = (value: string) => /class="([^"]*)"/.exec(render(`[due: ${value}]`, { ...env, now }))![1];
    expect(["2026-11-29", "2026/11/30 08:00", "2026-12-01", "2026-12-07", "2026-12-08", "someday"].map(cls)).toEqual([
      "attribute due-overdue",
      "attribute due-today",
      "attribute due-tomorrow",
      "attribute due-soon",
      "attribute",
      "attribute",
    ]);
    expect(render("[Due: 2026-11-01] [start: 2026-11-01]", { ...env, now })).toMatch(/class="attribute due-overdue".*class="attribute" /);
  });

  test("blocks carry the line they start on", () => {
    const html = withLines("# Title\n\nText\nmore\n\n- one\n- [ ] two\n\n```ts\nx\n```\n\n| a |\n| - |\n| 1 |\n", env);
    expect(html).toContain('<h1 data-line="0" data-anchor="title">');
    expect(html).toContain('<p data-line="2">Text<br>');
    expect(html).toContain('<li data-line="5">one</li>');
    expect(html).toContain('<li class="task-list-item" data-line="6"><input type="checkbox" class="task-checkbox" data-line="6">');
    expect(html).toContain('<code data-line="8" class="language-ts">');
    expect(html).toContain('<tr data-line="14">\n<td>1</td>');
  });

  test("task lists", () => {
    const html = render("- [ ] open\n- [x] done\n1. [ ] numbered", env);
    expect(html).toContain('<ul class="contains-task-list">');
    expect(html).toContain('<li class="task-list-item"><input type="checkbox" class="task-checkbox" data-line="0"> open</li>');
    expect(html).toContain('data-line="1" checked> done');
    expect(html).toContain('<ol class="contains-task-list">');
  });

  test("tasks in progress and cancelled", () => {
    const html = render("- [/] half\n- [-] dropped [due: 2026-12-01]\n  - [ ] sub\n- [?] not a task", env);
    expect(html).toContain('<li class="task-list-item task-doing"><input type="checkbox" class="task-checkbox" data-line="0" data-state="doing"> half</li>');
    expect(html).toContain('<input type="checkbox" class="task-checkbox" data-line="1" data-state="cancelled" checked> <span class="task-cancelled-text">dropped');
    // The sub-item is not struck through.
    expect(html).toMatch(/<\/span>\n?<ul class="contains-task-list">/);
    expect(html).toContain("<li>[?] not a task</li>");
  });

  describe("closed tasks last, with [tasks: done last]", () => {
    /** The items' text in the order shown, sub-items in brackets. */
    const order = (html: string) => [...html.matchAll(/data-line="\d+"(?: data-state="\w+")?(?: checked)?> (?:<span class="task-cancelled-text">)?([\w ]+)|<li>([\w ]+)|(<ul|<\/ul>)/g)]
      .map((m) => m[1]?.trim() ?? m[2]?.trim() ?? (m[3] === "<ul" ? "(" : ")"))
      .join(" ");

    test("done and cancelled tasks go after the others, each group in the note's order", () => {
      const html = render("# Groceries [tasks: done last]\n\n- [x] Milk\n- [ ] Bread\n- [-] Eggs\n- [/] Apples\n- Plain item\n- [X] Tea", env);
      expect(order(html)).toBe("( Bread Apples Plain item Milk Eggs Tea )");
      expect(html).toContain('<ul class="contains-task-list done-last">');
      // Each checkbox keeps its own line, so ticking changes the right one.
      expect(html).toContain('data-line="2" checked> Milk');
    });

    test("without it, or on a task, the note's order stays", () => {
      const source = "- [x] Milk\n- [ ] Bread";
      expect(order(render(source, env))).toBe("( Milk Bread )");
      expect(order(render(`${source} [tasks: done last]`, env))).toBe("( Milk Bread )");
      expect(order(render(`[tasks: done-last]\n\n${source}`, env))).toBe("( Milk Bread )");
      expect(render(source, env)).not.toContain("done-last");
    });

    test("in frontmatter, in any case and spacing", () => {
      expect(order(render("---\ntasks: done last\n---\n- [x] Milk\n- [ ] Bread", env))).toBe("( Bread Milk )");
      expect(order(render("- [x] Milk\n- [ ] Bread\n\nShopping [Tasks:  Done Last ]", env))).toBe("( Bread Milk )");
    });

    test("items move with their sub-items, which are ordered too", () => {
      const html = render("[tasks: done last]\n\n- [x] Fruit\n  - [x] Pears\n  - [ ] Plums\n- [ ] Bakery\n  - [x] Rolls\n  - [ ] Bread", env);
      expect(order(html)).toBe("( Bakery ( Bread Rolls ) Fruit ( Plums Pears ) )");
    });

    test("from five closed items, they are folded under their count", () => {
      const five = ["A", "B", "C", "D", "E"].map((t) => `- [x] ${t}`).join("\n");
      const html = render(`[tasks: done last]\n\n- [x] Z\n  - [x] Sub\n${five.replace("- [x] E", "- [-] E")}\n- [ ] Open`, env);
      // Six closed (Z with its sub-item counts once, cancelled E too), after the open one.
      expect(html).toContain('> Open</li>\n<li class="done-fold">\n<details>\n<summary>6 done</summary>\n<ul class="contains-task-list">\n<li class="task-list-item">');
      expect(order(html)).toBe("( Open ( Z ( Sub ) A B C D E ) )");
      expect(html).toMatch(/E<\/span><\/li>\n<\/ul>\n<\/details>\n<\/li>\n<\/ul>\n$/);
      // Four stay in sight.
      expect(render(`[tasks: done last]\n\n${five.replace("- [x] E\n", "").replace("\n- [x] E", "")}\n- [ ] Open`, env)).not.toContain("done-fold");
    });

    test("a fold inside an item leaves the list around it ordered as before", () => {
      const five = ["A", "B", "C", "D", "E"].map((t) => `  - [x] ${t}`).join("\n");
      const html = render(`[tasks: done last]\n\n- [x] Done\n- [ ] Fruit\n${five}\n  - [ ] Plums\n- [ ] Bread`, env);
      expect(order(html)).toBe("( Fruit ( Plums ( A B C D E ) ) Bread Done )");
      expect(html.match(/done-fold/g)?.length).toBe(1);
    });

    test("numbered lists, quotes and lists split by a blank line", () => {
      expect(order(render("[tasks: done last]\n\n1. [x] First\n2. [ ] Second", env))).toBe("First Second");
      expect(order(render("[tasks: done last]\n\n> - [x] Milk\n> - [ ] Bread", env))).toBe("( Bread Milk )");
      expect(order(render("[tasks: done last]\n\n- [x] Milk\n- [ ] Bread\n\n- [x] Soap\n- [ ] Sponges", env))).toBe("( Bread Milk ) ( Sponges Soap )");
    });
  });

  test("GFM tables, strikethrough and bare URLs", () => {
    const html = render("| a |\n| - |\n| 1 |\n\n~~gone~~ https://commonmark.org", env);
    expect(html).toContain("<table>");
    expect(html).toContain("<s>gone</s>");
    expect(html).toContain('<a href="https://commonmark.org" target="_blank" rel="noopener noreferrer">');
  });

  test("==highlight==, nested with other inline syntax", () => {
    expect(render("a ==marked== b", env)).toContain("a <mark>marked</mark> b");
    expect(render("==**bold** and *italic*==", env)).toContain("<mark><strong class=\"bold\">bold</strong> and <em>italic</em></mark>");
    expect(render("**==both==**", env)).toContain("<strong class=\"bold\"><mark>both</mark></strong>");
    // Only bold written with ** is in full black or white.
    expect(render("__lines__", env)).toBe("<p><strong>lines</strong></p>\n");
    expect(render("==[[Ideas]]==", env)).toContain('<mark><a href="/projects/Ideas"');
    expect(render("===a==", env)).toContain("=<mark>a</mark>");
  });

  test("== stays literal in code, with spaces, alone or unclosed", () => {
    expect(render("`==code==`", env)).toContain("<code>==code==</code>");
    expect(render("```\n==x==\n```", env)).toContain("==x==");
    expect(render("a == b == c", env)).not.toContain("<mark>");
    expect(render("==open only", env)).not.toContain("<mark>");
    expect(render("x = 1", env)).not.toContain("<mark>");
  });

  test("fenced code keeps its language for colouring", () => {
    expect(render("```ts\nconst a = 1;\n```", env)).toContain('<pre><code class="language-ts">');
  });

  test("raw HTML and script links are never rendered", () => {
    const html = render('<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) [[<b>x</b>]]', env);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain("<b>");
  });
});

describe("embeds, ![[file]]", () => {
  const render = withoutLines();
  const files = ["projects/attachments/seedlings.png", "projects/attachments/seed list.txt", "journal/attachments/seedlings.png"];
  const env = { path: "projects/Garden plan", notes: NOTES, files };

  test("an image is shown, through /api/file", () => {
    expect(render("![[seedlings.png]]", env)).toBe(
      '<p><img src="/api/file?path=projects%2Fattachments%2Fseedlings.png" alt="seedlings" loading="lazy"></p>\n',
    );
    expect(render("![[journal/attachments/seedlings.png|Spring seedlings]]", env)).toContain(
      'src="/api/file?path=journal%2Fattachments%2Fseedlings.png" alt="Spring seedlings"',
    );
    expect(render("![[seedlings.png|300]] ![[seedlings.png|300x200]]", env)).toContain('alt="seedlings" width="300" loading');
    expect(render("![[seedlings.png|300x200]]", env)).toContain('width="300" height="200"');
  });

  test("another file is a link, its text the name or the alternative text", () => {
    expect(render("See ![[seed list.txt]]", env)).toBe('<p>See <a href="/api/file?path=projects%2Fattachments%2Fseed%20list.txt">seed list.txt</a></p>\n');
    expect(render("![[seed list.txt|the list]]", env)).toContain(">the list</a>");
  });

  test("a missing file is its name, dimmed, and nothing is fetched", () => {
    const html = render("![[gone.png|<b>x</b>]]", env);
    expect(html).toBe('<p><span class="embed-missing" title="gone.png is not in the notes folder">&lt;b&gt;x&lt;/b&gt;</span></p>\n');
    expect(html).not.toContain("<img");
  });

  test("not in code, not when escaped, not a wikilink", () => {
    expect(render("`![[seedlings.png]]`", env)).toContain("<code>![[seedlings.png]]</code>");
    expect(render("\\![[Ideas]]", env)).toContain('!<a href="/projects/Ideas" class="wikilink"');
    expect(render("![[Ideas]]", env)).not.toContain("wikilink");
    expect(render("![[ ]] ![[a\nb]]", env)).not.toContain("embed");
  });
});

describe("wikilinks to files, [[file]]", () => {
  const render = withoutLines();
  const files = ["projects/attachments/seedlings.png", "docs/report.pdf", "Ideas.png"];
  const env = { path: "projects/Garden plan", notes: [...NOTES, "Ideas.png"], files };

  test("a plain link to the file, even an image, with its text", () => {
    expect(render("[[report.pdf]]", env)).toBe('<p><a href="/api/file?path=docs%2Freport.pdf" class="file-link">report.pdf</a></p>\n');
    expect(render("[[seedlings.png|the <b>photo</b>]]", env)).toBe(
      '<p><a href="/api/file?path=projects%2Fattachments%2Fseedlings.png" class="file-link">the &lt;b&gt;photo&lt;/b&gt;</a></p>\n',
    );
    expect(render("[[seedlings.png]]", env)).not.toContain("<img");
  });

  test("the file wins over a note of the same name; no file, a note link as before", () => {
    expect(render("[[Ideas.png]]", env)).toContain('href="/api/file?path=Ideas.png"');
    expect(render("[[gone.pdf]]", env)).toContain('class="wikilink missing"');
    expect(render("[[Ideas]]", env)).toContain('href="/projects/Ideas" class="wikilink"');
    expect(render("[[report.pdf]]", { path: "Welcome", notes: NOTES })).toContain('class="wikilink missing"');
  });
});

describe("lists separated by a blank line", () => {
  const render = withoutLines();
  const env = { path: "Welcome", notes: NOTES };

  test("stay two lists, each tight, instead of one loose list", () => {
    expect(render("- a\n- b\n\n- c\n- d\n", env)).toBe("<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n<ul>\n<li>c</li>\n<li>d</li>\n</ul>\n");
  });

  test("a numbered list after a blank line keeps its own numbers", () => {
    expect(render("1. a\n2. b\n\n1. c\n", env)).toBe("<ol>\n<li>a</li>\n<li>b</li>\n</ol>\n<ol>\n<li>c</li>\n</ol>\n");
    expect(render("3. a\n\n7. b\n", env)).toBe('<ol start="3">\n<li>a</li>\n</ol>\n<ol start="7">\n<li>b</li>\n</ol>\n');
  });

  test("an item with blank lines inside keeps its paragraphs; nested lists and quotes split too", () => {
    expect(render("- a\n\n  more\n- b\n\n- c\n", env)).toBe(
      "<ul>\n<li>\n<p>a</p>\n<p>more</p>\n</li>\n<li>\n<p>b</p>\n</li>\n</ul>\n<ul>\n<li>c</li>\n</ul>\n",
    );
    expect(render("- a\n  - x\n\n  - y\n- b\n", env)).toBe("<ul>\n<li>a\n<ul>\n<li>x</li>\n</ul>\n<ul>\n<li>y</li>\n</ul>\n</li>\n<li>b</li>\n</ul>\n");
    expect(render("> - a\n>\n> - b\n", env)).toBe("<blockquote>\n<ul>\n<li>a</li>\n</ul>\n<ul>\n<li>b</li>\n</ul>\n</blockquote>\n");
  });

  test("each part knows its source line", () => {
    expect(createRenderer()("- a\n\n- b\n", env)).toBe(
      '<ul data-line="0">\n<li data-line="0">a</li>\n</ul>\n<ul data-line="2">\n<li data-line="2">b</li>\n</ul>\n',
    );
  });
});

describe("line breaks", () => {
  const render = withoutLines();
  const env = { path: "Welcome", notes: NOTES };

  test("a new line inside a paragraph is a line break", () => {
    expect(render("first line\nsecond line\n", env)).toBe("<p>first line<br>\nsecond line</p>\n");
    expect(render("- item\n  continued\n", env)).toContain("item<br>\ncontinued");
  });

  test("a blank line still starts a new paragraph, and code blocks are unchanged", () => {
    expect(render("one\n\ntwo\n", env)).toBe("<p>one</p>\n<p>two</p>\n");
    expect(render("```\na\nb\n```\n", env)).toBe("<pre><code>a\nb\n</code></pre>\n");
  });

  test("a CRLF note breaks lines the same way", () => {
    expect(render("first\r\nsecond\r\n", env)).toBe("<p>first<br>\nsecond</p>\n");
  });
});


describe("heading anchors", () => {
  const render = withoutLines();
  const env = { path: "projects/Garden plan", notes: NOTES };

  test("each heading gets its text as an anchor, numbered when repeated", () => {
    const html = render("# Garden plan\n\n## Raised beds\n\n## Raised beds\n\n### Soil *and* `pH`, 2026!\n\n## Raised beds-1\n", env);
    expect(html).toContain('<h1 data-anchor="garden-plan">');
    expect(html).toContain('<h2 data-anchor="raised-beds">');
    expect(html).toContain('<h2 data-anchor="raised-beds-1">');
    expect(html).toContain('<h3 data-anchor="soil-and-ph-2026">');
    expect(html).toContain('<h2 data-anchor="raised-beds-1-1">');
  });

  test("links, tags and other scripts read as their text", () => {
    const html = render("## See [[Garden plan|the plan]] #todo\n\n## Café über ñ\n\n## !!!\n", env);
    expect(html).toContain('data-anchor="see-the-plan-todo"');
    expect(html).toContain('data-anchor="café-über-ñ"');
    expect(html).toContain('data-anchor="section"');
  });

  test("a wikilink to a heading opens the note at that section", () => {
    expect(render("[[Ideas#Next steps]]", env)).toContain('href="/projects/Ideas#next-steps"');
    expect(render("[[Garden plan#Café]]", env)).toContain('href="/projects/Garden%20plan#caf%C3%A9"');
  });

  test("a wikilink to a heading of the same note is an in-page link", () => {
    const html = render("[[#Raised beds|the beds]]", env);
    expect(html).toContain('<a href="#raised-beds" class="wikilink">the beds</a>');
    expect(html).not.toContain("data-nav");
  });
});

describe("HTML tags in notes", () => {
  const render = withoutLines();
  const env = { path: "Note", notes: NOTES };

  test("the allowed inline tags are rendered, in lowercase", () => {
    expect(render("Press <kbd>Ctrl</kbd>+<KBD>K</kbd>: H<sub>2</sub>O, m<sup>2</sup>", env)).toBe(
      "<p>Press <kbd>Ctrl</kbd>+<kbd>K</kbd>: H<sub>2</sub>O, m<sup>2</sup></p>\n",
    );
    expect(render("<u>a</u> <ins>b</ins> <s>c</s> <del>d</del> <small>e</small> f<br>g<br/>h<br />i", env)).toBe(
      "<p><u>a</u> <ins>b</ins> <s>c</s> <del>d</del> <small>e</small> f<br>g<br>h<br>i</p>\n",
    );
    expect(render('<abbr title="Tom & &quot;Jerry&quot;">TJ</abbr>', env)).toBe('<p><abbr title="Tom &amp; &amp;quot;Jerry&amp;quot;">TJ</abbr></p>\n');
  });

  test("Markdown inside them works, and they work inside Markdown", () => {
    expect(render("<kbd>**b**</kbd> **<u>u</u>** [<sup>1</sup>](https://a.b)", env)).toBe(
      '<p><kbd><strong class="bold">b</strong></kbd> <strong class="bold"><u>u</u></strong> <a href="https://a.b" target="_blank" rel="noopener noreferrer"><sup>1</sup></a></p>\n',
    );
  });

  test("a tag left open, or closing nothing, is text; tags opened inside a pair and left open too", () => {
    expect(render("<u>open and </kbd> stray", env)).toBe("<p>&lt;u&gt;open and &lt;/kbd&gt; stray</p>\n");
    expect(render("<u>a <kbd>b</u> c</kbd>", env)).toBe("<p><u>a &lt;kbd&gt;b</u> c&lt;/kbd&gt;</p>\n");
    expect(render("<u>first\n\nsecond</u>", env)).toBe("<p>&lt;u&gt;first</p>\n<p>second&lt;/u&gt;</p>\n");
  });

  test("other HTML, attributes and malformed tags are text", () => {
    expect(render("<span>x</span> <div>y</div> <b>z</b> <img src=x>", env)).toBe(
      "<p>&lt;span&gt;x&lt;/span&gt; &lt;div&gt;y&lt;/div&gt; &lt;b&gt;z&lt;/b&gt; &lt;img src=x&gt;</p>\n",
    );
    for (const src of ['<kbd class="x">k</kbd>', "<kbd/>k</kbd>", "<abbr title='x'>a</abbr>", '<kbd title="x">k</kbd>', "</br>", '<br title="x">']) {
      expect(render(src, env)).not.toMatch(/<(kbd|abbr)\b/);
    }
    expect(render("<kbd >k</kbd >", env)).toBe("<p><kbd>k</kbd></p>\n");
    expect(render("<div>\n**bold**\n</div>", env)).toBe("<p>&lt;div&gt;<br>\n<strong class=\"bold\">bold</strong><br>\n&lt;/div&gt;</p>\n");
  });

  test("not in code, nor escaped; autolinks still work", () => {
    expect(render("`<kbd>x</kbd>` \\<kbd>y</kbd> <https://a.b>", env)).toBe(
      '<p><code>&lt;kbd&gt;x&lt;/kbd&gt;</code> &lt;kbd&gt;y&lt;/kbd&gt; <a href="https://a.b" target="_blank" rel="noopener noreferrer">https://a.b</a></p>\n',
    );
    expect(render("```\n<kbd>x</kbd>\n```", env)).toContain("&lt;kbd&gt;x&lt;/kbd&gt;");
  });

  test("comments are not shown, and leave no empty line", () => {
    expect(render("a <!-- b --> c", env)).toBe("<p>a  c</p>\n");
    expect(render("text\n<!-- hidden\ncomment -->\nmore", env)).toBe("<p>text<br>\nmore</p>\n");
    expect(render("<!-- alone -->\n\npara", env)).toBe("\n<p>para</p>\n");
    expect(render("<!-- x -->\n<!-- y -->", env)).toBe("");
  });

  test("a folded section, its summary on the same line or the next, Markdown inside", () => {
    expect(render("<details>\n<summary>More **info**</summary>\n\n- [ ] task\n\n</details>\n\nafter", env)).toBe(
      '<details>\n<summary>More <strong class="bold">info</strong></summary>\n<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" class="task-checkbox" data-line="3"> task</li>\n</ul>\n</details>\n<p>after</p>\n',
    );
    expect(render("<details open><summary>Open</summary>\n\nx\n</details>", env)).toBe(
      '<details open="">\n<summary>Open</summary>\n<p>x</p>\n</details>\n',
    );
  });

  test("a section is closed at the end of its block, and a stray </details> is text", () => {
    expect(render("> <details>\n> in the quote\n\nout", env)).toBe("<blockquote>\n<details>\n<p>in the quote</p>\n</details>\n</blockquote>\n<p>out</p>\n");
    expect(render("</details>", env)).toBe("<p>&lt;/details&gt;</p>\n");
    expect(render("<details ontoggle=alert(1)>\nx\n</details>", env)).toBe("<p>&lt;details ontoggle=alert(1)&gt;<br>\nx</p>\n<p>&lt;/details&gt;</p>\n");
  });

  test("nothing but the allowed elements and the renderer's own attributes reach the page", async () => {
    const attacks = [
      "<details open ontoggle=alert(1)>", '<summary onclick="x">s</summary>', "<kbd onclick=alert(1)>k</kbd>", "<kbd/onclick=alert(1)>k</kbd>",
      "<kbd\tonclick=alert(1)>k</kbd>", '<abbr title="x" onmouseover="alert(1)">a</abbr>', '<abbr title="x"onmouseover="y">a</abbr>',
      "<svg><script>alert(1)</script></svg>", "<math><mi>x</mi></math>", "<style>*{}</style>", "<noscript><p>x</p></noscript>",
      "<template><img src=x onerror=alert(1)></template>", "<!--><img src=x onerror=alert(1)>-->", "<!---><img src=x onerror=alert(1)>",
      "<!-- --!><img src=x onerror=alert(1)> -->", "<iframe src=javascript:alert(1)>", "<a href=javascript:alert(1)>x</a>",
      '<abbr title="&quot; onclick=&quot;alert(1)">x</abbr>', "<sub><script>alert(1)</script></sub>", "<summary>outside</summary>",
      "<details>\n<summary><img src=x onerror=alert(1)></summary>\n</details>", "<base href=//evil>", "<meta http-equiv=refresh>",
      "<u>a <kbd>b</u> c</kbd>", "<details>\n- <details>\n</details>",
    ];
    const allowed = new Set(["p", "br", "kbd", "sub", "sup", "u", "ins", "s", "del", "small", "abbr", "details", "summary", "ul", "li", "strong", "em", "code", "a", "blockquote"]);
    const allowedAttributes = new Set(["title", "open", "href", "target", "rel"]);
    for (const src of attacks) {
      const html = render(src, env);
      const found: string[] = [];
      new HTMLRewriter()
        .on("*", {
          element(el) {
            if (!allowed.has(el.tagName)) found.push(`<${el.tagName}>`);
            for (const [name, value] of el.attributes) {
              if (!allowedAttributes.has(name) || (name === "href" && !/^https?:/.test(value))) found.push(`${el.tagName}[${name}=${value}]`);
            }
          },
        })
        .transform(html);
      expect({ src, found }).toEqual({ src, found: [] });
    }
  });
});

describe("frontmatter", () => {
  const render = createRenderer();
  const env = { path: "projects/Garden plan", notes: NOTES, now: new Date(2026, 11, 10) };

  test("one block of pills, as if written on a line, values escaped; the rest and empty ones not shown", () => {
    const html = render("---\ntitle: <b>Plan</b>\ntags: [garden]\nrooms: [Kitchen, Hall]\nauthor:\n  name: Anna\n---\n# Plan", env);
    expect(html).toBe(
      '<p class="frontmatter" data-line="0"><a href="/search?q=title%3A%3Cb%3EPlan%3C%2Fb%3E" class="attribute" data-nav><span class="attribute-name">title:</span> <span class="attribute-value">&lt;b&gt;Plan&lt;/b&gt;</span></a> ' +
        '<a href="/search?q=%23garden" class="hashtag" data-nav>#garden</a> ' +
        '<a href="/search?q=rooms%3AKitchen" class="attribute" data-nav><span class="attribute-name">rooms:</span> <span class="attribute-value">Kitchen</span></a> ' +
        '<a href="/search?q=rooms%3AHall" class="attribute" data-nav><span class="attribute-name">rooms:</span> <span class="attribute-value">Hall</span></a></p>\n' +
        '<h1 data-line="7" data-anchor="plan">Plan</h1>\n',
    );
    expect(render("---\n---\ntext", env)).toBe('<p data-line="2">text</p>\n');
    expect(render("---\nauthor:\n  name: Anna\n---\ntext", env)).toBe('<p data-line="4">text</p>\n');
  });

  test("not one: a rule and a heading, as before", () => {
    expect(render("---\nSome text\n---", env)).toBe('<hr>\n<h2 data-line="1" data-anchor="some-text">Some text</h2>\n');
  });
});

describe("math (Requirements: 48)", () => {
  const render = createRenderer();
  const env = { path: "Notes", notes: NOTES };

  test("written as typed, with its TeX for math-render.ts; a display formula keeps its line", () => {
    expect(render("Area $\\pi r^2 < 1$ & more", env)).toBe(
      '<p data-line="0">Area <span class="math-inline" data-tex="\\pi r^2 &lt; 1">$\\pi r^2 &lt; 1$</span> &amp; more</p>\n',
    );
    expect(render("Text\n\n$$\na <b>\n$$", env)).toBe('<p data-line="0">Text</p>\n<div class="math-display" data-line="2" data-tex="a &lt;b&gt;">$$\na &lt;b&gt;\n$$</div>\n');
  });

  test("a calculation's options reach its code; other code has none", () => {
    expect(render("```calc precision=2\na = 1\n```", env)).toBe('<pre><code data-line="0" data-info="calc precision=2" class="language-calc">a = 1\n</code></pre>\n');
    expect(render("```js x\na\n```", env)).not.toContain("data-info");
  });
});
