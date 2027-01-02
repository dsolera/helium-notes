import { describe, expect, test } from "bun:test";
import { FOLD_CHEVRON_HTML } from "./fold";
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

  test("fencesAsWritten shows every fenced block as written, fences included (an earlier version, in the history)", () => {
    const source = '```query title="Open <b>" limit=3\nis:open #x\n```\n\n```tags\n```\n\n~~~~mermaid\ngraph TD\n~~~~\n';
    const html = render(source, { ...env, fencesAsWritten: true });
    expect(html).not.toContain('class="widget');
    expect(html).toContain('<pre class="fence-as-written"><code>```query title=&quot;Open &lt;b&gt;&quot; limit=3\nis:open #x\n```</code></pre>');
    expect(html).toContain("<code>```tags\n```</code>");
    expect(html).toContain("<code>~~~~mermaid\ngraph TD\n~~~~</code>");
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
    expect(["2026-11-29", "2026/11/30 08:00", "2026-11-30", "2026-12-01", "2026-12-07", "2026-12-08", "someday"].map(cls)).toEqual([
      "attribute due-overdue",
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

  test("[tasks: done last] no longer reorders anything: lists keep the note's order", () => {
    const html = render("# Groceries [tasks: done last]\n\n- [x] Milk\n- [ ] Bread", env);
    expect(html.indexOf("Milk")).toBeLessThan(html.indexOf("Bread"));
    expect(html).toContain('<ul class="contains-task-list">');
  });

  test("a checklist is its list in a box of its own, its items without task boxes, the marker not shown", () => {
    const source = "## Dairy [list: checklist, by name]\n\n* [x] **Milk**\n  * [ ] Oat \"X\"\n\n* Eggs\n\nText\n\n[list: checklist]";
    const html = withLines(source, env);
    expect(html).toContain('<h2 data-line="0" data-anchor="dairy">Dairy</h2>\n<div class="widget list-widget" data-kind="list" data-line="2" data-block="0" data-head="## Dairy [list: checklist, by name]" data-options="checklist, by name">');
    expect(html).toContain('<li data-item="0" data-text="**Milk**" data-checked="" data-line="2"><strong class="bold">Milk</strong>');
    expect(html).toContain('class="task-checkbox list-sub" data-sub="0" data-text="Oat &quot;X&quot;" data-line="3"');
    expect(html).toContain('<li data-item="1" data-text="Eggs" data-line="5">Eggs</li>');
    // In progress and cancelled, drawn as such, nested ones too.
    const states = withLines("[list: checklist]\n* [/] Half\n* [-] No\n  * [/] Sub", env);
    expect(states).toContain('data-text="Half" data-state="doing"');
    expect(states).toContain('data-text="No" data-checked="" data-state="cancelled"');
    expect(states).toContain('data-text="Sub" data-line="3" data-state="doing"');
    // One with no items yet: an empty box where its marker is.
    expect(html).toContain('data-line="9" data-block="1" data-head="[list: checklist]" data-options="checklist">\n</div>');
    // An earlier version of a note shows it as written.
    const asWritten = withLines(source, { ...env, fencesAsWritten: true });
    expect(asWritten).not.toContain("list-widget");
    expect(asWritten).toContain('class="task-checkbox" data-line="2" checked');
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
    expect(render("![[ ]] ![[a\nb]]", env)).not.toContain("embed");
  });

  test("a note's name is a link to the note, unless a file has it", () => {
    expect(render("![[Ideas]]", env)).toBe('<p><a href="/projects/Ideas" class="wikilink" data-nav>Ideas</a></p>\n');
    expect(render("![[Ideas#Next steps|the <b>plan</b>]]", env)).toContain('href="/projects/Ideas#next-steps" class="wikilink" data-nav>the &lt;b&gt;plan&lt;/b&gt;</a>');
    expect(render("![[Ideas|300]]", env)).toContain(">Ideas</a>");
    expect(render("![[#Next steps]]", env)).toContain('<a href="#next-steps" class="wikilink">');
    expect(render("![[Ideas]]", { ...env, files: ["x/Ideas"] })).toContain("/api/file?path=x%2FIdeas");
    // Shown in place only where asked for: here (an earlier version, say) a link.
    expect(render("![[Ideas]]", env)).not.toContain("note-embed");
    // Neither a file nor a note: a missing file, never a link that would create a note.
    expect(render("![[No such note]]", env)).toContain('class="embed-missing"');
  });
});

describe("images of other sites", () => {
  const html = (text: string) => createRenderer()(text, { path: "Garden plan", notes: NOTES });

  test("without a source: nothing is asked of the site by drawing the note", () => {
    expect(html('![A [tray]](https://example.com/a.png "Seeds")')).toBe('<p data-line="0"><img data-external="https://example.com/a.png" alt="A [tray]" title="Seeds" loading="lazy"></p>\n');
    for (const address of ["http://example.com/a.png", "HTTPS://EXAMPLE.com/a", "//example.com/a.png", "https:example.com/a.png", "https://example.com/watch?v=1"]) {
      expect(html(`![x](${address})`), address).toContain("<img data-external=");
      expect(html(`![x](${address})`), address).not.toMatch(/\ssrc=/);
    }
    expect(html("[![x](https://example.com/a.png)](https://a.b)")).toContain("<img data-external=");
  });

  test("the notes' own, and data in the note, keep it", () => {
    for (const address of ["Attachments/a.png", "/api/file?path=a.png", "data:image/png;base64,AAAA"]) expect(html(`![x](${address})`), address).toMatch(/<img src="/);
  });
});

describe("videos of other sites", () => {
  const withLines = createRenderer();
  const env = { path: "Garden plan", notes: NOTES, files: [], embeddedIn: ["Garden plan"] };
  const YT = "https://www.youtube.com/watch?v=aB3_-xYz901";

  test("alone on its line: a card, with nothing that loads from the site", () => {
    const html = withLines(`Above\n![Pruning <b> tomatoes|400](${YT}&t=90)\nBelow`, env);
    expect(html).toContain('<div class="video-embed" data-line="1"><button type="button" class="video-embed-play" aria-label="Play “Pruning &lt;b&gt; tomatoes” from YouTube">');
    expect(html).toContain('<span class="video-embed-title">Pruning &lt;b&gt; tomatoes</span>');
    expect(html).toContain(`<a href="${YT}&amp;t=90s" target="_blank" rel="noopener noreferrer" class="video-embed-open">Open on YouTube</a></div>`);
    expect(html).toContain("Above</p>");
    expect(html).toContain("Below</p>");
    expect(html).not.toMatch(/<iframe|<img|\bsrc=/);
    expect(withLines("![](https://vimeo.com/76979871)", env)).toContain(">Vimeo video</span>");
    expect(withLines(`* ![In 2024](${YT})`, env)).toContain(">In 2024</span>");
    // As deep as notes are embedded, videos still show.
    expect(withLines(`![T](${YT})`, { ...env, embeddedIn: ["A", "B", "C", "Garden plan"] })).toContain("video-embed");
  });

  test("a link beside other text, in a table and in an earlier version; never an image", () => {
    const link = `<a href="${YT}" target="_blank" rel="noopener noreferrer">T</a>`;
    expect(withLines(`See ![T](${YT})`, env)).toContain(`See ${link}`);
    expect(withLines(`| a |\n| --- |\n| ![T](${YT}) |`, env)).toContain(link);
    expect(withLines(`![T](${YT})`, { ...env, embeddedIn: undefined })).toContain(link);
    expect(withLines(`[![T](${YT})](https://a.b)`, env)).toContain('<a href="https://a.b" target="_blank" rel="noopener noreferrer">T</a>');
    expect(withLines(`[T](${YT})`, env)).not.toContain("video-embed");
  });

  test("other sites, and HTML frames, are not", () => {
    expect(withLines("![T](https://example.com/watch?v=aB3_-xYz901)", env)).toContain('<img data-external="https://example.com/');
    expect(withLines('<iframe src="https://www.youtube.com/embed/aB3_-xYz901"></iframe>', env)).not.toContain("<iframe");
  });
});

describe("note embedding, ![[Note]]", () => {
  const withLines = createRenderer();
  const env = { path: "projects/Garden plan", notes: NOTES, files: [], embeddedIn: ["projects/Garden plan"] };
  const IDEAS =
    '<section class="note-embed" data-line="0" data-path="projects/Ideas" aria-label="Ideas"><p class="note-embed-title"><a href="/projects/Ideas" class="wikilink" data-nav>Ideas</a></p></section>\n';

  test("alone on its line: a place for its text, its title a link", () => {
    expect(withLines("![[Ideas]]", env)).toBe(IDEAS);
    const section = withLines("![[Ideas#Next steps]]", env);
    expect(section).toContain('data-section="Next steps" aria-label="Ideas › Next steps"');
    expect(section).toContain('href="/projects/Ideas#next-steps"');
    expect(withLines("![[Ideas|My <i>ideas</i>]]", env)).toContain(">My &lt;i&gt;ideas&lt;/i&gt;</a>");
  });

  test("on a line of a paragraph: the lines around it stay paragraphs, each with its source line", () => {
    const html = withLines("One\ntwo\n![[Ideas]]\nthree", env);
    expect(html).toBe(
      `<p data-line="0">One<br>\ntwo</p>\n${IDEAS.replace('data-line="0"', 'data-line="2"')}<p data-line="3">three</p>\n`,
    );
    expect(withLines("* ![[Ideas]]\n* b", env)).toContain('<section class="note-embed"');
    expect(withLines("> ![[Ideas]]", env)).toContain('<section class="note-embed"');
  });

  test("a link beside other text, inside marks, in a loop or too deep; files as before", () => {
    for (const text of ["See ![[Ideas]]", "**![[Ideas]]**", "**a\n![[Ideas]]\nb**", "<u>a\n![[Ideas]]\nb</u>", "* [ ] ![[Ideas]]", "# ![[Ideas]]", "![[Garden plan]]", "![[#Beds]]"]) {
      const html = withLines(text, env);
      expect(html, text).not.toContain("note-embed");
      expect(html, text).toContain('class="wikilink"');
    }
    expect(withLines("![[Ideas]]", { ...env, embeddedIn: ["projects/Ideas", "projects/Garden plan"] })).not.toContain("note-embed");
    expect(withLines("![[Ideas]]", { ...env, embeddedIn: ["A", "B", "projects/Garden plan"] })).toContain("note-embed");
    expect(withLines("![[Ideas]]", { ...env, embeddedIn: ["A", "B", "C", "projects/Garden plan"] })).not.toContain("note-embed");
    expect(withLines("![[Nowhere]]", env)).toContain("embed-missing");
    expect(withLines("![[Ideas]]", { ...env, files: ["x/Ideas"] })).toContain("/api/file?path=x%2FIdeas");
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
      `<details>\n<summary class="fold-row"><span>More <strong class="bold">info</strong></span>${FOLD_CHEVRON_HTML}</summary>\n<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" class="task-checkbox" data-line="3"> task</li>\n</ul>\n</details>\n<p>after</p>\n`,
    );
    expect(render("<details open><summary>Open</summary>\n\nx\n</details>", env)).toBe(
      `<details open="">\n<summary class="fold-row"><span>Open</span>${FOLD_CHEVRON_HTML}</summary>\n<p>x</p>\n</details>\n`,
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
      // The renderer's own markup for a section's title (a fold's row and its chevron) taken out
      // exactly, so anything else still shows.
      const html = render(src, env)
        .replaceAll(`<summary class="fold-row"><span>`, "<summary>")
        .replaceAll(`</span>${FOLD_CHEVRON_HTML}</summary>`, "</summary>");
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

describe("empty items at the end of a list", () => {
  const render = createRenderer();
  const env = { path: "Welcome", notes: NOTES, files: [] };
  const strip = (html: string) => html.replace(/ data-line="\d+"/g, "");

  test("are not shown: bullets, numbers and an empty task", () => {
    expect(strip(render("* One\n* Two\n* ", env))).toBe("<ul>\n<li>One</li>\n<li>Two</li>\n</ul>\n");
    expect(strip(render("1. One\n2. ", env))).toBe("<ol>\n<li>One</li>\n</ol>\n");
    expect(strip(render("- [ ] Buy milk\n- [ ] ", env))).toBe(
      '<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" class="task-checkbox"> Buy milk</li>\n</ul>\n',
    );
    expect(strip(render("* One\n* \n* \n\nAfter", env))).toBe("<ul>\n<li>One</li>\n</ul>\n<p>After</p>\n");
  });

  test("a list of only empty items goes, and a nested one's last empty item too", () => {
    expect(strip(render("Before\n\n* \n\nAfter", env))).toBe("<p>Before</p>\n<p>After</p>\n");
    expect(strip(render("* One\n  * Sub\n  * \n* Two", env))).toBe("<ul>\n<li>One\n<ul>\n<li>Sub</li>\n</ul>\n</li>\n<li>Two</li>\n</ul>\n");
    expect(strip(render("* One\n* \n  * ", env))).toBe("<ul>\n<li>One</li>\n</ul>\n");
  });

  test("an empty item inside a list, and items with text, stay", () => {
    expect(strip(render("* One\n* \n* Three", env))).toBe("<ul>\n<li>One</li>\n<li></li>\n<li>Three</li>\n</ul>\n");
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

describe("icons", () => {
  const render = createRenderer();
  const html = (src: string) => render(src, { path: "Welcome", notes: NOTES });

  test("icon:name and icon:name/outline: an empty place for icon-draw.ts, labelled", () => {
    expect(html("Buy icon:cart-shopping now")).toBe(
      '<p data-line="0">Buy <span class="note-icon" data-icon="cart-shopping" role="img" aria-label="cart shopping"></span> now</p>\n',
    );
    expect(html("icon:bell/outline")).toContain('<span class="note-icon" data-icon="bell" data-outline="" role="img" aria-label="bell outline"></span>');
  });

  test("in headings (left out of the anchor), tasks, tables and a link's text", () => {
    expect(html("## icon:seedling Garden plan")).toBe(
      '<h2 data-line="0" data-anchor="garden-plan"><span class="note-icon" data-icon="seedling" role="img" aria-label="seedling"></span> Garden plan</h2>\n',
    );
    expect(html("- [ ] icon:cart-shopping Buy")).toContain('data-icon="cart-shopping"');
    expect(html("| a |\n| - |\n| icon:car |")).toContain('data-icon="car"');
    expect(html("[icon:github Repo](https://github.com)")).toContain('rel="noopener noreferrer"><span class="note-icon" data-icon="github"');
  });

  test("text in code, escaped, inside words, paths and addresses", () => {
    for (const src of ["`icon:car`", "icon\\:car", "favicon:car", "see https://a.b/icon:car", "#icon:car", "[[icon:car]]", "icon:Car", "```\nicon:car\n```"]) {
      expect(html(src)).not.toContain('class="note-icon"');
    }
    expect(html("icon\\:car")).toContain("icon:car");
  });
});

describe("bare web addresses next to formatting marks", () => {
  const html = (src: string) => createRenderer()(src, { path: "X", notes: [], files: [] }).replace(/\n/g, "");
  const link = (url: string) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;

  test("a strike-through or highlight ending with an address still closes", () => {
    expect(html("- [x] ~~Read https://example.com/a~~")).toContain(`<s>Read ${link("https://example.com/a")}</s>`);
    expect(html("~~see https://example.com~~ next")).toBe(`<p data-line="0"><s>see ${link("https://example.com")}</s> next</p>`);
    expect(html("==see https://example.com==")).toContain(`<mark>see ${link("https://example.com")}</mark>`);
    expect(html("_see https://example.com_")).toContain(`<em>see ${link("https://example.com")}</em>`);
    expect(html("**see https://example.com**")).toContain(`see ${link("https://example.com")}</strong>`);
  });

  test("addresses keep what belongs to them", () => {
    expect(html("see https://x.com/?t=YWJj== ok")).toContain(link("https://x.com/?t=YWJj=="));
    expect(html("a https://example.com/~user/ b")).toContain(link("https://example.com/~user/"));
    expect(html("_see https://example.com/a_b_ ok_")).toContain(link("https://example.com/a_b_"));
  });
});

describe("links to a search", () => {
  const render = createRenderer();
  const env = { path: "work/Ideas", notes: NOTES, files: [] };
  /** The links as [address, tooltip, text], without the magnifier. */
  const links = (html: string) =>
    [...html.matchAll(/<a href="([^"]*)" class="search-link" data-nav(?: title="([^"]*)")?><svg.*?<\/svg>(.*?)<\/a>/g)].map((m) => [m[1], m[2] ?? null, m[3]]);

  test("[[?query]] and [[?query|text]], in a note", () => {
    expect(links(render("See [[?is:open #garden]] and [[? due<=today+7 | This week]].", env))).toEqual([
      ["/search?q=is%3Aopen%20%23garden", null, "is:open #garden"],
      ["/search?q=due%3C%3Dtoday%2B7", "due&lt;=today+7", "This week"],
    ]);
    expect(links(render("| a |\n| - |\n| [[?is:open\\|To do]] |", env))).toEqual([["/search?q=is%3Aopen", "is:open", "To do"]]);
  });

  test("this in a link term is the note itself", () => {
    expect(links(render("[[?links-to:this]]", env))).toEqual([["/search?q=links-to%3Awork%2FIdeas", null, "links-to:this"]]);
  });

  test("not without a query, in code or escaped; nothing is embedded", () => {
    for (const text of ["[[?]]", "[[ ? |text]]", "`[[?a]]`", "\\[[?a]]"]) expect(links(render(text, env))).toEqual([]);
    expect(render("![[?is:open]]", env)).toContain('>!<a href="/search?q=is%3Aopen" class="search-link"');
    expect(render("[[/?Odd]]", env)).toContain('class="wikilink missing"');
  });
});
