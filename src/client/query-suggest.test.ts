import { describe, expect, test } from "bun:test";
import { querySuggestions, type SuggestData } from "./query-suggest";

const data: SuggestData = {
  tags: [
    { tag: "garden", notes: 3 },
    { tag: "garden/veg", notes: 1 },
    { tag: "work", notes: 2 },
  ],
  folders: [
    { folder: "My stuff", detail: "1 note" },
    { folder: "Work", detail: "2 notes" },
    { folder: "Work/Clients", detail: "1 note" },
  ],
  attributes: [
    { name: "due", notes: 5, values: [] },
    { name: "status", notes: 3, values: [{ value: "active", notes: 2 }, { value: "on hold", notes: 1 }] },
    { name: "with", notes: 1, values: [{ value: "Anna B", notes: 1 }] },
  ],
  notes: ["Home", "Projects/Garden plan", "Work/Ideas", "Archive/Ideas", "Work/Clients/Acme"],
};

/** The suggestions at the end of `text` (or at `|`), as written, and what they replace. */
function at(text: string, explicit = false) {
  const cursor = text.includes("|") ? text.indexOf("|") : text.length;
  const found = querySuggestions(text.replace("|", ""), cursor, data, explicit);
  return found && { inserts: found.items.map((i) => i.insert), from: found.from, to: found.to, chosen: found.chosen };
}

describe("search suggestions", () => {
  test("a word: the terms it starts, attributes from the notes; nothing for other words", () => {
    expect(at("i")).toEqual({ inserts: ["is:", "in:"], from: 0, to: 1, chosen: false });
    expect(at("is:open f")?.inserts).toEqual(["folder:"]);
    expect(at("st")?.inserts).toEqual(["status:"]);
    expect(at("garden")).toBeNull();
    expect(at("")).toBeNull();
    // Asked for: every term, OR only after one.
    expect(at("", true)?.inserts).toEqual(["is:", "has:", "changed:", "folder:", "in:", "near:", "links-to:", "linked-from:", "due:", "status:", "with:"]);
    expect(at("#garden ", true)?.inserts[0]).toBe("OR");
  });

  test("OR in capitals after a term; not first, not after a minus", () => {
    expect(at("#garden O")?.inserts).toEqual(["OR"]);
    expect(at("O")).toBeNull();
    expect(at("#garden o")).toBeNull();
  });

  test("is:, has:, near: and dates", () => {
    expect(at("is:")?.inserts).toEqual(["is:task", "is:open", "is:done", "is:doing", "is:cancelled", "is:note", "is:broken", "is:unresolved", "is:tagged"]);
    expect(at("-is:do")).toEqual({ inserts: ["is:done", "is:doing"], from: 1, to: 6, chosen: true });
    expect(at("has:s")?.inserts).toEqual(["has:status"]);
    expect(at("near:")?.inserts).toEqual(["near:here", "near:here,2km"]);
    expect(at("is:open due<=to")?.inserts).toEqual(["due<=today", "due<=tomorrow", "due<=today+7", "due<=today-7"]);
  });

  test("folders and attribute values, quoted when they have spaces, also once a quote is typed", () => {
    expect(at("folder:cl")?.inserts).toEqual(["folder:Work/Clients"]);
    expect(at("folder:my")?.inserts).toEqual(['folder:"My stuff"']);
    expect(at("status:")?.inserts).toEqual(["status:active", 'status:"on hold"']);
    expect(at('status:"on h')).toEqual({ inserts: ['status:"on hold"'], from: 0, to: 12, chosen: true });
    expect(at("unknown:x")).toBeNull();
    expect(at('"half a phrase')).toBeNull();
  });

  test("tags, nested ones and the last of several; in parentheses; the term under the cursor", () => {
    expect(at("#gar")?.inserts).toEqual(["#garden", "#garden/veg"]);
    expect(at("#veg")?.inserts).toEqual(["#garden/veg"]);
    expect(at("#garden,wo")?.inserts).toEqual(["#garden,work"]);
    expect(at("#garden,#wo")?.inserts).toEqual(["#garden,#work"]);
    expect(at("(#gar")).toMatchObject({ from: 1, to: 5 });
    expect(at("#gar| is:open")).toMatchObject({ inserts: ["#garden", "#garden/veg"], from: 0, to: 4 });
    expect(at("#ga|rd is:open")).toMatchObject({ from: 0, to: 5 });
  });

  test("what is written already is not offered, and Enter keeps it", () => {
    expect(at("#garden")).toEqual({ inserts: ["#garden/veg"], from: 0, to: 7, chosen: false });
    expect(at("is:open")).toBeNull();
  });

  test("in:, links-to: and linked-from: offer the notes, by name, by path when two share it; this in a widget", () => {
    expect(at("links-to:")?.inserts).toEqual([
      "links-to:Acme",
      "links-to:Archive/Ideas",
      'links-to:"Garden plan"',
      "links-to:Home",
      "links-to:Work/Ideas",
    ]);
    expect(at("linked-from:gar")?.inserts).toEqual(['linked-from:"Garden plan"']);
    expect(at("-links-to:idea")?.inserts).toEqual(["links-to:Archive/Ideas", "links-to:Work/Ideas"]);
    expect(at("in:gar")?.inserts).toEqual(['in:"Garden plan"']);
    expect(querySuggestions("in:th", 5, { ...data, widget: true })?.items.map((i) => i.insert)).toEqual(["in:this"]);
    expect(at("links-to:th")).toBeNull();
    const widget = querySuggestions("links-to:th", 11, { ...data, widget: true });
    expect(widget?.items.map((i) => i.insert)).toEqual(["links-to:this"]);
  });
});
