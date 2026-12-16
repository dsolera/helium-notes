import { expect, test } from "bun:test";
import { checkIcons } from "./icon-check";

test("icons that exist, none at all, or in code and addresses: nothing to say", async () => {
  expect(await checkIcons("# icon:seedling Plan\n\n- [ ] icon:cart-shopping Buy\nicon:github icon:bell/outline\n")).toEqual([]);
  expect(await checkIcons("No icons here.\n")).toEqual([]);
  expect(await checkIcons("`icon:nope` and icon\\:nope, favicon:nope\n\n```\nicon:nope\n```\n")).toEqual([]);
});

test("each unknown name once, by its line, tables and line breaks too", async () => {
  expect(await checkIcons("# Plan\n\nicon:carr and\nicon:car/outline icon:carr\n\n| a |\n| - |\n| icon:nope |\n")).toEqual([
    "Icon at line 3: no icon icon:carr in Font Awesome Free 7.",
    "Icon at line 4: icon:car/outline: car has no outline style in Font Awesome Free 7, write icon:car.",
    "Icon at line 8: no icon icon:nope in Font Awesome Free 7.",
  ]);
});
