import { expect, test } from "bun:test";
import { joinTags, splitTags } from "./widget-dialog";

test("a Tags widget's body as the dialog's two fields, and back", () => {
  expect(splitTags("#garden #work\n-#garden/archive, -journal")).toEqual({ include: "#garden #work", exclude: "#garden/archive journal" });
  expect(splitTags("")).toEqual({ include: "", exclude: "" });
  expect(joinTags("garden #work", "#garden/archive -journal")).toBe("#garden #work -#garden/archive -#journal");
  expect(joinTags(" # ", "")).toBe("");
});
