import { describe, expect, test } from "bun:test";
import { isQueryWidget, parseWidget } from "./widgets";

describe("query widgets", () => {
  test("only blocks whose language is query", () => {
    expect(isQueryWidget("query")).toBe(true);
    expect(isQueryWidget(" query limit=3")).toBe(true);
    expect(isQueryWidget("queryx")).toBe(false);
    expect(isQueryWidget("ts")).toBe(false);
    expect(isQueryWidget("")).toBe(false);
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
