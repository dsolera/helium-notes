import { describe, expect, test } from "bun:test";
import { parseQuery, SORTS } from "./query";
import { keptSettings, mapWidgetQuery, OPENS, parseMapWidget, parseTagsWidget, parseWidget, readSettings, widgetBlock, rowsShown, settingExample, SHOWS, tagsWidgetQuery, tagTree, WIDGET_SETTINGS, widgetKind, writeInfo } from "./widgets";

describe("query widgets", () => {
  test("only blocks whose language is query or tags", () => {
    expect(widgetKind("query")).toBe("query");
    expect(widgetKind(" query limit=3")).toBe("query");
    expect(widgetKind("tags sort=name")).toBe("tags");
    expect(widgetKind("queryx")).toBeNull();
    expect(widgetKind("ts")).toBeNull();
    expect(widgetKind("")).toBeNull();
  });

  test("the query from the body, defaults for the rest", () => {
    expect(parseWidget("query", "is:open\n  due<=today+7\n\n")).toEqual({
      widget: { query: "is:open due<=today+7", title: null, limit: 10, show: null, sort: null, open: "top", changed: false, group: null, columns: 2 },
    });
  });

  test("settings, quoted or not", () => {
    expect(parseWidget('query title="This week" limit=5 show=tasks sort=modified open=line', "is:open")).toEqual({
      widget: { query: "is:open", title: "This week", limit: 5, show: "tasks", sort: "modified", open: "line", changed: true, group: null, columns: 2 },
    });
    expect(parseWidget("query limit=500", "#x")).toMatchObject({ widget: { limit: 100 } });
    expect(parseWidget('query title=""', "#x")).toMatchObject({ widget: { title: null } });
  });

  test("group=note groups tasks by note; anything else is refused", () => {
    expect(parseWidget("query", "is:open")).toMatchObject({ widget: { group: null } });
    expect(parseWidget("query group=note", "is:open")).toMatchObject({ widget: { group: "note" } });
    expect(parseWidget("query group=folder", "is:open")).toEqual({ error: "group must be note" });
  });

  test("columns=1…6 on a computer, 2 without it; others refused", () => {
    expect(parseWidget("query columns=3", "#x")).toMatchObject({ widget: { columns: 3 } });
    expect(parseWidget("query columns=1", "#x")).toMatchObject({ widget: { columns: 1 } });
    expect(parseWidget("query columns=7", "#x")).toEqual({ error: "columns must be 1, 2, 3, 4, 5 or 6" });
    expect(parseTagsWidget("tags columns=6", "")).toMatchObject({ widget: { columns: 6 } });
    expect(writeInfo("query", { columns: "2" })).toBe("query");
    expect(writeInfo("tags", { columns: "2" })).toBe("tags columns=2");
  });

  test("when notes last changed: shown when sorted by it, unless changed= says otherwise", () => {
    expect(parseWidget("query", "#x")).toMatchObject({ widget: { changed: false } });
    expect(parseWidget("query sort=modified", "#x")).toMatchObject({ widget: { changed: true } });
    expect(parseWidget("query sort=modified changed=no", "#x")).toMatchObject({ widget: { changed: false } });
    expect(parseWidget("query changed=yes sort=name", "#x")).toMatchObject({ widget: { changed: true } });
  });

  test("mistakes are reported, not guessed", () => {
    for (const info of ["query limit=0", "query limit=two", "query show=everything", "query sort=date", "query colour=red", "query open=middle", "query changed=maybe", "query limit", "query title=\"open"]) {
      expect(parseWidget(info, "#x")).toHaveProperty("error");
    }
    expect(parseWidget("query", "  \n")).toHaveProperty("error");
  });
});

describe("tags widgets", () => {
  test("defaults, settings, and tags to include or leave out", () => {
    expect(parseTagsWidget("tags", "")).toEqual({ widget: { title: null, limit: 20, sort: "count", include: [], exclude: [], columns: null } });
    expect(parseTagsWidget('tags title="Topics" limit=5 sort=name', "  #Garden/Veg/\n")).toEqual({
      widget: { title: "Topics", limit: 5, sort: "name", include: ["garden/veg"], exclude: [], columns: null },
    });
    expect(parseTagsWidget("tags", "garden")).toMatchObject({ widget: { include: ["garden"] } });
    expect(parseTagsWidget("tags", "#garden #Work\n-#garden/archive, -journal #garden")).toMatchObject({
      widget: { include: ["garden", "work"], exclude: ["garden/archive", "journal"] },
    });
    expect(parseTagsWidget("tags", "-#journal")).toMatchObject({ widget: { include: [], exclude: ["journal"] } });
  });

  test("mistakes are reported", () => {
    for (const info of ["tags sort=relevance", "tags show=notes", "tags limit=0"]) expect(parseTagsWidget(info, "")).toHaveProperty("error");
    for (const body of ["#a b c d!", "status:active", "-", "#"]) expect(parseTagsWidget("tags", body)).toHaveProperty("error");
  });
});

test("the search behind a Tags widget's title", () => {
  expect(tagsWidgetQuery({ include: [], exclude: [] })).toBe("is:tagged");
  expect(tagsWidgetQuery({ include: ["garden"], exclude: [] })).toBe("#garden");
  expect(tagsWidgetQuery({ include: ["garden", "work"], exclude: ["garden/archive"] })).toBe("#garden,work -#garden/archive");
  expect(tagsWidgetQuery({ include: [], exclude: ["journal", "inbox"] })).toBe("is:tagged -#journal -#inbox");
  // And search reads it back as the same tags.
  expect(parseQuery("#garden,work -#garden/archive")).toEqual([
    { kind: "tag", tags: ["garden", "work"], negated: false },
    { kind: "tag", tags: ["garden/archive"], negated: true },
  ]);
});

test("the tag tree: nested under parents, most used first or by name, from a root", () => {
  const tags = [
    { tag: "garden", notes: 3 },
    { tag: "garden/fruit", notes: 1 },
    { tag: "garden/veg", notes: 2 },
    { tag: "journal", notes: 5 },
    { tag: "work", notes: 3 },
  ];
  const flat = (nodes: ReturnType<typeof tagTree>, depth = 0): string[] =>
    nodes.flatMap((n) => [`${"  ".repeat(depth)}${n.tag} ${n.notes}`, ...flat(n.children, depth + 1)]);
  const all = { include: [], exclude: [] };
  expect(flat(tagTree(tags, { sort: "count", ...all }))).toEqual(["journal 5", "garden 3", "  garden/veg 2", "  garden/fruit 1", "work 3"]);
  expect(flat(tagTree(tags, { sort: "name", ...all }))).toEqual(["garden 3", "  garden/fruit 1", "  garden/veg 2", "journal 5", "work 3"]);
  expect(flat(tagTree(tags, { sort: "count", include: ["garden"], exclude: [] }))).toEqual(["garden 3", "  garden/veg 2", "  garden/fruit 1"]);
  expect(tagTree(tags, { sort: "count", include: ["gard"], exclude: [] })).toEqual([]);
  // Several: any of them. Left out: with what is under it, even inside an included tag.
  expect(flat(tagTree(tags, { sort: "count", include: ["garden", "work"], exclude: ["garden/fruit"] }))).toEqual([
    "garden 3",
    "  garden/veg 2",
    "work 3",
  ]);
  expect(flat(tagTree(tags, { sort: "count", include: [], exclude: ["garden", "journal"] }))).toEqual(["work 3"]);
  // A tag whose parent is left out stands at the top.
  expect(flat(tagTree(tags, { sort: "count", include: ["garden/veg", "work"], exclude: [] }))).toEqual(["work 3", "garden/veg 2"]);
});

describe("rows shown by a query widget (fetched with one row over its limit)", () => {
  const rows = (...paths: string[]) => paths.map((path) => ({ path }));

  test("the note it sits in is left out, and the row after it takes its place", () => {
    expect(rowsShown(rows("Home", "A", "B"), false, 2, "Home")).toEqual({ rows: rows("A", "B"), more: false });
    expect(rowsShown(rows("A", "Home", "B"), true, 2, "Home")).toEqual({ rows: rows("A", "B"), more: true });
  });

  test("without it, the extra row only says there is more", () => {
    expect(rowsShown(rows("A", "B", "C"), false, 2, "Home")).toEqual({ rows: rows("A", "B"), more: true });
    expect(rowsShown(rows("A", "B"), false, 2, "Home")).toEqual({ rows: rows("A", "B"), more: false });
    expect(rowsShown(rows("Home", "B", "C"), false, 2, null)).toEqual({ rows: rows("Home", "B"), more: true });
  });
});

describe("the settings' one description", () => {
  const values = (kind: "query" | "tags", name: string) => WIDGET_SETTINGS[kind].find((s) => s.name === name)?.values?.map((v) => v.value);

  test("the values offered are the ones the widgets read", () => {
    expect(values("query", "show")).toEqual([...SHOWS]);
    expect(values("query", "sort")).toEqual([...SORTS]);
    expect(values("query", "open")).toEqual([...OPENS]);
    expect(values("tags", "sort")).toEqual(["count", "name"]);
  });

  test("Help's lines", () => {
    expect(WIDGET_SETTINGS.query.map(settingExample)).toEqual(['title="This week"', "limit=10", "show=notes|tasks|files", "sort=relevance|name|modified", "open=top|line", "changed=yes|no", "group=note", "columns=1|2|3|4|5|6"]);
    expect(WIDGET_SETTINGS.tags.map(settingExample)).toEqual(['title="Tags"', "limit=20", "sort=count|name", "columns=1|2|3|4|5|6"]);
  });

  test("only the settings written, checked, the last one winning", () => {
    expect(readSettings("query", 'query  title="This week" limit=500 sort=name limit=5')).toEqual({ settings: { title: "This week", limit: "5", sort: "name" } });
    expect(readSettings("query", "query limit=500")).toEqual({ settings: { limit: "100" } });
    expect(readSettings("query", "query open=top")).toEqual({ settings: { open: "top" } });
    expect(readSettings("query", "query")).toEqual({ settings: {} });
    expect(readSettings("query", "query colour=red")).toEqual({ error: "Unknown setting: colour (title, limit, show, sort, open, changed, group, columns)" });
    expect(readSettings("query", "query show=all")).toEqual({ error: "show must be notes, tasks or files" });
    expect(readSettings("tags", "tags limit=1.5")).toEqual({ error: "limit must be a whole number from 1 to 100" });
    expect(readSettings("tags", "tags show=notes")).toHaveProperty("error");
  });

  test("the opening line written back: usual order, defaults and empty ones left out, the title quoted", () => {
    expect(writeInfo("query", { sort: "modified", limit: "10", title: "This week", show: "tasks", open: "top", changed: "" })).toBe('query title="This week" show=tasks sort=modified');
    expect(writeInfo("query", { title: 'The "big" one', colour: "red" })).toBe('query title="The ”big” one"');
    expect(writeInfo("tags", { sort: "count", limit: "5" })).toBe("tags limit=5");
    expect(writeInfo("tags", { title: "  " })).toBe("tags");
  });

  test("read and written back, a widget means the same", () => {
    const query = [
      "query",
      'query title="This week" show=tasks limit=5',
      "query sort=modified changed=no open=line",
      "query changed=yes limit=500 limit=3",
      'query title="Spaces  inside" open=top limit=10',
    ];
    for (const info of query) {
      const read = readSettings("query", info);
      if ("error" in read) throw new Error(read.error);
      expect(parseWidget(writeInfo("query", read.settings), "#x")).toEqual(parseWidget(info, "#x"));
    }
    for (const info of ["tags", 'tags title="Topics" sort=name limit=20', "tags sort=count limit=7"]) {
      const read = readSettings("tags", info);
      if ("error" in read) throw new Error(read.error);
      expect(parseTagsWidget(writeInfo("tags", read.settings), "#a")).toEqual(parseTagsWidget(info, "#a"));
    }
  });
});

describe("the Widget dialog's reading and writing", () => {
  test("settings kept, and the words that are not ones", () => {
    expect(keptSettings("query", 'query title="A b" colour=red limit=two sort=name stray')).toEqual({ settings: { title: "A b", sort: "name" }, dropped: ["colour=red", "limit=two", "stray"] });
    expect(keptSettings("tags", "tags show=notes limit=500")).toEqual({ settings: { limit: "100" }, dropped: ["show=notes"] });
  });

  test("a whole block", () => {
    expect(widgetBlock("query", { title: "Todo", show: "tasks" }, " is:open \n\n due<today ")).toEqual(['```query title="Todo" show=tasks', "is:open", "due<today", "```"]);
    expect(widgetBlock("tags", {}, "", "~~~")).toEqual(["~~~tags", "~~~"]);
  });
});

test("a Map widget: a search, or none for every place; its settings", () => {
  expect(widgetKind("map height=small")).toBe("map");
  expect(parseMapWidget("map", "")).toEqual({ widget: { query: "", title: null, limit: 100, height: "medium", open: "line", columns: 2 } });
  expect(parseMapWidget('map title="Trips" limit=900 height=large open=top columns=3', "#trip\nin:this\n")).toEqual({
    widget: { query: "#trip in:this", title: "Trips", limit: 500, height: "large", open: "top", columns: 3 },
  });
  expect(parseMapWidget("map sort=name", "")).toHaveProperty("error");
  expect(parseMapWidget("map height=huge", "")).toHaveProperty("error");
  expect(writeInfo("map", { open: "line", height: "medium", limit: "100", columns: "2" })).toBe("map");
  expect(mapWidgetQuery({ query: "" })).toBe("has:location");
  expect(mapWidgetQuery({ query: "#a OR #b" })).toBe("#a OR #b has:location");
});
