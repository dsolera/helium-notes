import { expect, test } from "bun:test";
import { buildIconCategories, buildIconTerms, readCategories, readMeta, type IconCategory } from "./icon-terms-build";
import table from "./icon-terms.json";
import categoryTable from "./icon-categories.json";

const terms: Record<string, string[]> = table;
const categories: IconCategory[] = categoryTable;

test("the search terms and categories match Font Awesome's metadata (after updating it: bun scripts/icon-terms.ts)", async () => {
  expect(terms).toEqual(buildIconTerms(await readMeta()));
  expect(categories).toEqual(buildIconCategories(await readCategories(), Object.keys(terms)));
});

test("free icons only, without their own name or its words", () => {
  const table = buildIconTerms({
    car: { search: { terms: ["Vehicle", "car", "auto"] }, aliases: { names: ["automobile"] }, familyStylesByLicense: { free: [{}] } },
    "car-side": { search: { terms: ["side", "sedan"] }, familyStylesByLicense: { free: [{}] } },
    pro: { search: { terms: ["x"] }, familyStylesByLicense: { free: [] } },
  });
  expect(table).toEqual({ car: ["auto", "automobile", "vehicle"], "car-side": ["sedan"] });
});

test("categories by label, with their free icons only, empty ones left out", () => {
  const yaml = "vehicles:\n  icons:\n    - truck\n    - car\n    - pro-van\n  label: Vehicles\nanimals:\n  icons:\n    - cat\n  label: Animals\npro:\n  icons:\n    - pro-only\n  label: Pro\n";
  expect(buildIconCategories(yaml, ["car", "truck", "cat"])).toEqual([
    { label: "Animals", icons: ["cat"] },
    { label: "Vehicles", icons: ["car", "truck"] },
  ]);
});
