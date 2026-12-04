import { describe, expect, test } from "bun:test";
import { parseQuery } from "./query";
import { parseTagsWidget, parseWidget, rowsShown, tagsWidgetQuery, tagTree, widgetKind } from "./widgets";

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
      widget: { query: "is:open due<=today+7", title: null, limit: 10, show: null, sort: null, open: "top", changed: false },
    });
  });

  test("settings, quoted or not", () => {
    expect(parseWidget('query title="This week" limit=5 show=tasks sort=modified open=line', "is:open")).toEqual({
      widget: { query: "is:open", title: "This week", limit: 5, show: "tasks", sort: "modified", open: "line", changed: true },
    });
    expect(parseWidget("query limit=500", "#x")).toMatchObject({ widget: { limit: 100 } });
    expect(parseWidget('query title=""', "#x")).toMatchObject({ widget: { title: null } });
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
    expect(parseTagsWidget("tags", "")).toEqual({ widget: { title: null, limit: 20, sort: "count", include: [], exclude: [] } });
    expect(parseTagsWidget('tags title="Topics" limit=5 sort=name', "  #Garden/Veg/\n")).toEqual({
      widget: { title: "Topics", limit: 5, sort: "name", include: ["garden/veg"], exclude: [] },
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
