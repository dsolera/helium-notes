import { expect, test } from "bun:test";
import { dueState, localDate, parseDate, parseNumber, relativeDate } from "./values";

test("dates: real ones only, with an optional time", () => {
  expect(parseDate("2026-12-15")).toBe("2026-12-15");
  expect(parseDate(" 2026-12-15 14:30 ")).toBe("2026-12-15 14:30");
  expect(parseDate("2026-12-15T09:05")).toBe("2026-12-15 09:05");
  // An hour of one digit is the same time, and sorts as one.
  expect(parseDate("2026-12-15 9:05")).toBe("2026-12-15 09:05");
  expect(parseDate("2026/12/15T0:30")).toBe("2026-12-15 00:30");
  expect(parseDate("2028-02-29")).toBe("2028-02-29");
  // Year first with slashes: the same date.
  expect(parseDate("2026/12/15")).toBe("2026-12-15");
  expect(parseDate("2026/12/15 14:30")).toBe("2026-12-15 14:30");
  for (const text of ["2026-02-30", "2026-13-01", "2026-12-15 24:00", "2026-12-15 10:60", "2026-12-15 9:5", "2026-12-15 9", "2026-12-15 009:00", "15/12/2026", "12/15/2026", "2026/02/30", "2026/12-15", "2026-12/15", "2026/1/5", "2026-1-5", "soon"]) {
    expect(parseDate(text)).toBeNull();
  }
});

test("numbers, and text that only starts with one", () => {
  expect(parseNumber("4")).toBe(4);
  expect(parseNumber("-2.5")).toBe(-2.5);
  expect(parseNumber("30 min")).toBeNull();
  expect(parseNumber("1e3")).toBeNull();
});

test("today, tomorrow, yesterday, ±N days, in local time, across months and years", () => {
  const now = new Date(2026, 11, 30, 23, 30);
  expect(relativeDate("today", now)).toBe("2026-12-30");
  expect(relativeDate("TODAY+2", now)).toBe("2027-01-01");
  expect(relativeDate("today-30", now)).toBe("2026-11-30");
  expect(relativeDate("tomorrow", now)).toBe("2026-12-31");
  expect(relativeDate("Tomorrow+1", now)).toBe("2027-01-01");
  expect(relativeDate("yesterday", new Date(2027, 0, 1))).toBe("2026-12-31");
  expect(relativeDate("yesterday-6", now)).toBe("2026-12-23");
  expect(relativeDate("next week", now)).toBeNull();
  expect(relativeDate("todays", now)).toBeNull();
  expect(localDate(new Date(2026, 0, 5))).toBe("2026-01-05");
});

test("dueState: past, today, tomorrow, within a week, on the local date", () => {
  const now = new Date(2026, 11, 31, 0, 5);
  const states = ["2026-12-30", "2026-12-31 23:00", "2027-01-01", "2027-01-07", "2027-01-08", "2027-02-30", "soon"].map((d) => dueState(d, now));
  expect(states).toEqual(["overdue", "today", "tomorrow", "soon", null, null, null]);
  // With a time: overdue from that minute on, not before.
  const at = (h: number, m: number) => ["2026-12-31 9:00", "2026-12-31"].map((d) => dueState(d, new Date(2026, 11, 31, h, m)));
  expect(at(8, 59)).toEqual(["today", "today"]);
  expect(at(9, 0)).toEqual(["overdue", "today"]);
});
