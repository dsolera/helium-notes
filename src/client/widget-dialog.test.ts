import { describe, expect, test } from "bun:test";
import { joinTags, splitTags, usefulSettings, writtenSettings } from "./widget-dialog";

test("a Tags widget's body as the dialog's two fields, and back", () => {
  expect(splitTags("#garden #work\n-#garden/archive, -journal")).toEqual({ include: "#garden #work", exclude: "#garden/archive journal" });
  expect(splitTags("")).toEqual({ include: "", exclude: "" });
  expect(joinTags("garden #work", "#garden/archive -journal")).toBe("#garden #work -#garden/archive -#journal");
  expect(joinTags(" # ", "")).toBe("");
});

describe("the settings offered and written", () => {
  const useful = (settings: Record<string, string>, body: string) => [...usefulSettings("query", settings, body)].sort();

  test("a task search: rows, where a row opens, grouping; no show, sort or changed", () => {
    expect(useful({}, "is:open due<=today+7")).toEqual(["columns", "group", "limit", "open", "title"]);
    expect(useful({}, "#garden OR (is:open #work)")).toEqual(["columns", "group", "limit", "open", "title"]);
    expect(useful({}, "-is:task")).not.toContain("group");
  });

  test("notes and files: sort; notes also changed and where a row opens; show once narrowed", () => {
    expect(useful({}, "#garden")).toEqual(["changed", "columns", "limit", "open", "sort", "title"]);
    expect(useful({ show: "notes" }, "#garden")).toEqual(["changed", "columns", "limit", "open", "show", "sort", "title"]);
    expect(useful({ show: "files" }, "#garden")).toEqual(["columns", "limit", "show", "sort", "title"]);
    // show=tasks finds nothing without a task term: not one.
    expect(useful({ show: "tasks" }, "#garden")).toEqual(["changed", "columns", "limit", "open", "sort", "title"]);
  });

  test("a map: its places, height and where they open, whatever the search", () => {
    for (const body of ["", "is:open", "#garden"]) expect([...usefulSettings("map", {}, body)].sort()).toEqual(["columns", "height", "limit", "open", "title"]);
    expect(writtenSettings("map", { title: "Trips", sort: "name", height: "large" }, "")).toEqual({ title: "Trips", height: "large" });
  });

  test("written: only what does something, and nothing empty", () => {
    expect(writtenSettings("query", { title: "Todo", show: "tasks", sort: "name", group: "note", changed: "" }, "is:open")).toEqual({ title: "Todo", group: "note" });
    expect(writtenSettings("query", { show: "files", changed: "yes", open: "line", sort: "name" }, "report")).toEqual({ show: "files", sort: "name" });
    expect(writtenSettings("tags", { title: "Tags", sort: "name", show: "notes" }, "#garden")).toEqual({ title: "Tags", sort: "name" });
  });
});
