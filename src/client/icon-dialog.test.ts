import { describe, expect, test } from "bun:test";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { NOTE_SYNTAX } from "./markdown-code";
import { dialogSections, iconChange, iconInsertion, MAX_RECENT, tileText, withRecent, type IconCategory } from "./icon-dialog";
import { iconAtSelection, type IconEntry } from "./icon-completion";

const entry = (name: string, terms: string[] = [], more: Partial<IconEntry> = {}): IconEntry => ({ name, terms, brand: false, outline: false, ...more });
const ENTRIES = [
  entry("bell", ["alert"], { outline: true }),
  entry("car", ["vehicle"]),
  entry("car-side", ["sedan"]),
  entry("dollar-sign", ["money"]),
  entry("github", [], { brand: true }),
  entry("star", [], { outline: true }),
];
const CATEGORIES: IconCategory[] = [{ label: "Automotive", icons: ["car", "car-side"] }];
const show = (recent: string[], query = "", category = "all", outline = false) =>
  dialogSections(ENTRIES, CATEGORIES, recent, { query, category, outline }).map((s) => [s.title, s.tiles.map(tileText)]);

describe("what the dialog shows", () => {
  test("every icon by name; the recent ones first, under their own title", () => {
    expect(show([])).toEqual([[null, ["bell", "car", "car-side", "dollar-sign", "github", "star"]]]);
    expect(show(["star/outline", "car", "gone", "car/outline"])).toEqual([
      ["Recent", ["star/outline", "car"]],
      ["All icons", ["bell", "car", "car-side", "dollar-sign", "github", "star"]],
    ]);
  });

  test("a search ranks as the suggestions do, terms too, icon: and spaces allowed", () => {
    expect(show(["car"], "car")).toEqual([[null, ["car", "car-side"]]]);
    expect(show([], "money")).toEqual([[null, ["dollar-sign"]]]);
    expect(show([], " icon:Dollar Sign ")).toEqual([[null, ["dollar-sign"]]]);
    expect(show([], "zzz")).toEqual([[null, []]]);
  });

  test("a category, Brands, and Outline (drawn and written so)", () => {
    expect(show(["bell"], "", "Automotive")).toEqual([[null, ["car", "car-side"]]]);
    expect(show([], "side", "Automotive")).toEqual([[null, ["car-side"]]]);
    expect(show([], "", "brands")).toEqual([[null, ["github"]]]);
    expect(show(["bell", "star/outline"], "", "all", true)).toEqual([
      ["Recent", ["star/outline"]],
      ["All icons", ["bell/outline", "star/outline"]],
    ]);
  });
});

test("recent icons: latest first, once, at most a few", () => {
  expect(withRecent(["car", "bell"], "bell")).toEqual(["bell", "car"]);
  const many = Array.from({ length: MAX_RECENT }, (_, i) => `i${i}`);
  expect(withRecent(many, "new")).toHaveLength(MAX_RECENT);
  expect(withRecent(many, "new")[0]).toBe("new");
});

test("written with the spaces it needs to stay an icon", () => {
  expect(iconInsertion("", "", "car")).toBe("icon:car ");
  expect(iconInsertion(" ", " ", "car")).toBe("icon:car");
  expect(iconInsertion("x", "y", "bell/outline")).toBe(" icon:bell/outline ");
  expect(iconInsertion("(", ")", "car")).toBe("icon:car ");
  expect(iconInsertion("*", "\n", "car")).toBe("icon:car");
});

describe("the icon the cursor is on", () => {
  /** An editor's state with the cursor at `‸`, or the selection between two. */
  function stateOf(doc: string): EditorState {
    const marks = [...doc.matchAll(/‸/g)].map((m, i) => m.index - i);
    const state = EditorState.create({
      doc: doc.replaceAll("‸", ""),
      selection: { anchor: marks[0]!, head: marks[1] ?? marks[0]! },
      extensions: markdown({ base: markdownLanguage, extensions: NOTE_SYNTAX }),
    });
    ensureSyntaxTree(state, state.doc.length, 5000);
    return state;
  }
  const on = (doc: string) => {
    const icon = iconAtSelection(stateOf(doc));
    return icon && tileText(icon);
  };
  const picked = (doc: string, name: string, outline = false) => {
    const state = stateOf(doc);
    return state.update({ changes: iconChange(state, { name, outline }) }).state.doc.toString();
  };

  test("inside it, at either end, or part of it selected", () => {
    expect(on("Go by icon:c‸ar now")).toBe("car");
    expect(on("Go by ‸icon:car now")).toBe("car");
    expect(on("# icon:bell/outline‸")).toBe("bell/outline");
    expect(on("icon:‸cart-shopping‸ Buy")).toBe("cart-shopping");
    expect(on("icon:star icon:be‸ll")).toBe("bell");
    expect(on("```mermaid\nflowchart TD\n  A[\"icon:c‸ar Car\"]\n```")).toBe("car");
  });

  test("not beside it, past it, in code, or escaped", () => {
    expect(on("icon:car ‸")).toBeNull();
    expect(on("‸Go icon:car")).toBeNull();
    expect(on("icon:c‸ar and mo‸re")).toBeNull();
    expect(on("`icon:c‸ar`")).toBeNull();
    expect(on("```\nicon:c‸ar\n```")).toBeNull();
    expect(on("icon\\:c‸ar")).toBeNull();
  });

  test("the one chosen takes its place, nothing else changed", () => {
    expect(picked("(icon:c‸ar), then", "bell", true)).toBe("(icon:bell/outline), then");
    expect(picked("icon:bell/out‸line now", "car")).toBe("icon:car now");
    expect(picked("Go ‸now", "car")).toBe("Go icon:car now");
  });
});
