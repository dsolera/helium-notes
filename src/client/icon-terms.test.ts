import { expect, test } from "bun:test";
import { buildIconTerms, readMeta } from "./icon-terms-build";
import table from "./icon-terms.json";

const terms: Record<string, string[]> = table;

test("the search terms match Font Awesome's metadata (after updating it: bun scripts/icon-terms.ts)", async () => {
  expect(terms).toEqual(buildIconTerms(await readMeta()));
});

test("free icons only, without their own name or its words", () => {
  const table = buildIconTerms({
    car: { search: { terms: ["Vehicle", "car", "auto"] }, aliases: { names: ["automobile"] }, familyStylesByLicense: { free: [{}] } },
    "car-side": { search: { terms: ["side", "sedan"] }, familyStylesByLicense: { free: [{}] } },
    pro: { search: { terms: ["x"] }, familyStylesByLicense: { free: [] } },
  });
  expect(table).toEqual({ car: ["auto", "automobile", "vehicle"], "car-side": ["sedan"] });
});
