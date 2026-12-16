import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import type { IconifyJSON } from "@iconify/types";
import { iconBeforeCursor, iconCompletion, iconEntries, iconOptions, type IconEntry } from "./icon-completion";
import { Hashtag, Icon } from "./markdown-syntax";

const extensions = markdown({ base: markdownLanguage, extensions: [Hashtag, Icon] });

/** A state from `doc`, with `‸` as the cursor. */
function stateAt(doc: string): { state: EditorState; pos: number } {
  const pos = doc.indexOf("‸");
  const state = EditorState.create({ doc: doc.replace("‸", ""), extensions });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return { state, pos };
}

function at(doc: string) {
  const { state, pos } = stateAt(doc);
  const found = iconBeforeCursor(state, pos);
  return found && { name: found.name, outline: found.outline, from: found.from - pos, to: found.to - pos };
}

describe("where icons are suggested", () => {
  test("right after icon:, while typing the name, and after /", () => {
    expect(at("Buy icon:‸")).toEqual({ name: "", outline: null, from: 0, to: 0 });
    expect(at("icon:car‸")).toEqual({ name: "car", outline: null, from: -3, to: 0 });
    expect(at("icon:ca‸r-side x")).toEqual({ name: "ca", outline: null, from: -2, to: 6 });
    expect(at("icon:bell/ou‸")).toEqual({ name: "bell", outline: "ou", from: -7, to: 0 });
    expect(at("- [ ] **icon:st‸**")?.name).toBe("st");
    expect(at("```mermaid\nflowchart LR\n  A[icon:tr‸]\n```")?.name).toBe("tr");
  });

  test("not inside words, paths or addresses, in other code, or without icon:", () => {
    for (const doc of ["favicon:‸", "a/icon:‸", "`icon:‸`", "```js\nicon:‸\n```", "<https://a.b/icon:‸>", "icon‸", "icon: ‸", "icon:Ca‸"]) {
      expect(at(doc)).toBeNull();
    }
  });
});

const set = (names: string[]): IconifyJSON => ({ prefix: "x", icons: Object.fromEntries(names.map((n) => [n, { body: `<path d="${n}"/>` }])) });
const fa = set(["car", "car-side", "cart-shopping", "dollar-sign", "github", "bell", "scar"]);
const solid = set(["car", "car-side", "cart-shopping", "dollar-sign", "bell", "scar"]);
const regular = set(["bell"]);
const TERMS: Record<string, string[]> = {
  car: ["automobile", "vehicle"],
  "car-side": ["sedan"],
  "cart-shopping": ["buy", "checkout"],
  "dollar-sign": ["money", "usd"],
  github: ["octocat"],
  bell: ["alert", "notification"],
  scar: [],
  "not-drawn": [],
};
const entries: IconEntry[] = iconEntries(TERMS, fa, solid, regular);

const labels = (typed: string, outline: string | null = null) => iconOptions(entries, typed, outline, { fa, regular }).map((o) => o.label + (o.detail ? ` (${o.detail})` : ""));

describe("the suggestions", () => {
  test("the icons drawn, brands marked, the outline style after its icon", () => {
    expect(entries.map((e) => e.name)).not.toContain("not-drawn");
    expect(labels("")).toEqual(["bell", "bell/outline", "car", "car-side", "cart-shopping", "dollar-sign", "github (brand)", "scar"]);
  });

  test("by name, then a word of it, then inside it, then by a search term", () => {
    expect(labels("car")).toEqual(["car", "car-side", "cart-shopping", "scar"]);
    expect(labels("shop")).toEqual(["cart-shopping"]);
    expect(labels("money")).toEqual(["dollar-sign (“money”)"]);
    expect(labels("veh")).toEqual(["car (“vehicle”)"]);
    expect(labels("octo")).toEqual(["github (brand “octocat”)"]);
    expect(labels("zzz")).toEqual([]);
    // Brands after the others that match as well.
    const withBrand = iconEntries({ ...TERMS, moon: [] }, set([...Object.keys(fa.icons), "moon", "monero"]), set([...Object.keys(solid.icons), "moon"]), regular);
    expect(iconOptions([...withBrand, { name: "monero", terms: [], brand: true, outline: false }], "mo", null, { fa, regular }).map((o) => o.label)).toEqual(["moon", "monero", "dollar-sign"]);
  });

  test("after /, only outline styles; nothing for another word", () => {
    expect(labels("bell", "")).toEqual(["bell/outline"]);
    expect(labels("bell", "out")).toEqual(["bell/outline"]);
    expect(labels("car", "")).toEqual([]);
    expect(labels("bell", "bold")).toEqual([]);
  });
});

test("the source: the real icons, after icon:, written in place of what is typed", async () => {
  const { state, pos } = stateAt("Pay icon:mone‸ now");
  const result = await iconCompletion()(new CompletionContext(state, pos, false));
  expect(result!.from).toBe(pos - 4);
  expect(result!.to).toBe(pos);
  expect(result!.filter).toBe(false);
  expect(result!.options.map((o) => o.label)).toContain("money-bill");
  const terms = await iconCompletion()(new CompletionContext(stateAt("icon:dollar‸").state, 11, false));
  expect(terms!.options[0]!.label).toBe("dollar-sign");
  expect((await iconCompletion()(new CompletionContext(stateAt("x‸").state, 1, false)))).toBeNull();
});
