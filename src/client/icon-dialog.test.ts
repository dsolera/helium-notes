import { describe, expect, test } from "bun:test";
import { dialogSections, iconInsertion, MAX_RECENT, tileText, withRecent, type IconCategory } from "./icon-dialog";
import type { IconEntry } from "./icon-completion";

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
