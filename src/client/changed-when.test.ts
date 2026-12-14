/** When a note changed, in widgets: finer the more recent. */
import { expect, test } from "bun:test";
import { changedWhen } from "./changed-when";

const now = new Date(2026, 11, 1, 14, 30);
const ago = (minutes: number) => now.getTime() - minutes * 60_000;
const at = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m).getTime();
const time = (ms: number) => new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(ms);

test("under a minute, or in the future, is just now", () => {
  expect(changedWhen(ago(0), now)).toBe("just now");
  expect(changedWhen(now.getTime() - 59_000, now)).toBe("just now");
  expect(changedWhen(now.getTime() + 90_000, now)).toBe("just now");
});

test("minutes: a few, then in steps of 5", () => {
  expect(changedWhen(ago(1), now)).toBe("a few minutes ago");
  expect(changedWhen(ago(4), now)).toBe("a few minutes ago");
  expect(changedWhen(ago(5), now)).toBe("5 minutes ago");
  expect(changedWhen(ago(17), now)).toBe("15 minutes ago");
  expect(changedWhen(ago(59), now)).toBe("55 minutes ago");
});

test("hours up to 5, also across midnight", () => {
  expect(changedWhen(ago(60), now)).toBe("1 hour ago");
  expect(changedWhen(ago(3 * 60 + 40), now)).toBe("3 hours ago");
  expect(changedWhen(ago(5 * 60 + 59), now)).toBe("5 hours ago");
  const justAfterMidnight = new Date(2026, 11, 2, 1, 0);
  expect(changedWhen(at(1, 23, 30), justAfterMidnight)).toBe("1 hour ago");
});

test("earlier today and yesterday with the time", () => {
  expect(changedWhen(at(1, 8, 15), now)).toBe(`today ${time(at(1, 8, 15))}`);
  // Day 0 of December is 30 November.
  expect(changedWhen(at(0, 18, 30), now)).toBe(`yesterday ${time(at(0, 18, 30))}`);
});

test("days up to 6, then the date", () => {
  expect(changedWhen(at(1 - 3, 12, 0), now)).toBe("3 days ago");
  expect(changedWhen(at(1 - 6, 12, 0), now)).toBe("6 days ago");
  expect(changedWhen(at(1 - 7, 12, 0), now)).toBe(new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(at(1 - 7, 12, 0)));
});

test("a note's last change, under it: short weekday, date and 24-hour time with seconds", async () => {
  const { lastChangedText } = await import("./note-view");
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(new Date(2026, 11, 1));
  expect(lastChangedText(new Date(2026, 11, 1, 8, 5, 9))).toBe(`${weekday} 2026-12-01 08:05:09`);
  expect(lastChangedText(new Date(2026, 0, 4, 18, 31, 50))).toMatch(/ 2026-01-04 18:31:50$/);
});

test("a folder's search: folder:, quoted when the folder has spaces", async () => {
  const { folderSearchUrl } = await import("./note-view");
  expect(decodeURIComponent(folderSearchUrl("work/clients"))).toBe("/search?q=folder:work/clients");
  expect(decodeURIComponent(folderSearchUrl("My stuff/old"))).toBe('/search?q=folder:"My stuff/old"');
});

test("a note's size, in its footer: words as the language splits them, not punctuation or markers", async () => {
  const { countWords } = await import("./note-view");
  expect(countWords("Four raised beds, 1.2 × 2.4 m each.")).toBe(7);
  expect(countWords("- Milk\n- Bread — fresh")).toBe(3);
  expect(countWords("")).toBe(0);
  expect(countWords("  … — ")).toBe(0);
});
