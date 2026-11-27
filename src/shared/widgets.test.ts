import { describe, expect, test } from "bun:test";
import { parseTagsWidget, parseWidget, tagTree, widgetKind } from "./widgets";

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
      widget: { query: "is:open due<=today+7", title: null, limit: 10, show: null, sort: null },
    });
  });

  test("settings, quoted or not", () => {
    expect(parseWidget('query title="This week" limit=5 show=tasks sort=modified', "is:open")).toEqual({
      widget: { query: "is:open", title: "This week", limit: 5, show: "tasks", sort: "modified" },
    });
    expect(parseWidget("query limit=500", "#x")).toMatchObject({ widget: { limit: 100 } });
    expect(parseWidget('query title=""', "#x")).toMatchObject({ widget: { title: null } });
  });

  test("mistakes are reported, not guessed", () => {
    for (const info of ["query limit=0", "query limit=two", "query show=everything", "query sort=date", "query colour=red", "query limit", "query title=\"open"]) {
      expect(parseWidget(info, "#x")).toHaveProperty("error");
    }
    expect(parseWidget("query", "  \n")).toHaveProperty("error");
  });
});

describe("tags widgets", () => {
  test("defaults, settings, and one tag to start from", () => {
    expect(parseTagsWidget("tags", "")).toEqual({ widget: { title: null, limit: 20, sort: "count", root: null } });
    expect(parseTagsWidget('tags title="Topics" limit=5 sort=name', "  #Garden/Veg/\n")).toEqual({
      widget: { title: "Topics", limit: 5, sort: "name", root: "garden/veg" },
    });
    expect(parseTagsWidget("tags", "garden")).toMatchObject({ widget: { root: "garden" } });
  });

  test("mistakes are reported", () => {
    for (const info of ["tags sort=relevance", "tags show=notes", "tags limit=0"]) expect(parseTagsWidget(info, "")).toHaveProperty("error");
    expect(parseTagsWidget("tags", "#a #b")).toHaveProperty("error");
  });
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
  expect(flat(tagTree(tags, { sort: "count", root: null }))).toEqual(["journal 5", "garden 3", "  garden/veg 2", "  garden/fruit 1", "work 3"]);
  expect(flat(tagTree(tags, { sort: "name", root: null }))).toEqual(["garden 3", "  garden/fruit 1", "  garden/veg 2", "journal 5", "work 3"]);
  expect(flat(tagTree(tags, { sort: "count", root: "garden" }))).toEqual(["garden 3", "  garden/veg 2", "  garden/fruit 1"]);
  expect(tagTree(tags, { sort: "count", root: "gard" })).toEqual([]);
});
