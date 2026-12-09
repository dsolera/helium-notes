import { describe, expect, test } from "bun:test";
import { nextDue, parseRepeat, repeatText, writeDate, type Repeat } from "./repeat";

describe("parseRepeat", () => {
  test("the named steps", () => {
    expect(parseRepeat("daily")).toEqual({ unit: "day", n: 1 });
    expect(parseRepeat("Weekly")).toEqual({ unit: "week", n: 1 });
    expect(parseRepeat(" monthly ")).toEqual({ unit: "month", n: 1 });
    expect(parseRepeat("yearly")).toEqual({ unit: "year", n: 1 });
  });

  test("every N units, with or without the number or the plural", () => {
    expect(parseRepeat("every 3 days")).toEqual({ unit: "day", n: 3 });
    expect(parseRepeat("every 2  weeks")).toEqual({ unit: "week", n: 2 });
    expect(parseRepeat("every month")).toEqual({ unit: "month", n: 1 });
    expect(parseRepeat("every 1 year")).toEqual({ unit: "year", n: 1 });
    expect(parseRepeat("every 0 days")).toBeNull();
    expect(parseRepeat("every fortnight")).toBeNull();
  });

  test("weekdays and days of the week", () => {
    expect(parseRepeat("weekdays")).toEqual({ weekdays: [1, 2, 3, 4, 5] });
    expect(parseRepeat("monday")).toEqual({ weekdays: [1] });
    expect(parseRepeat("Thursday, monday")).toEqual({ weekdays: [1, 4] });
    expect(parseRepeat("mon,thu")).toEqual({ weekdays: [1, 4] });
    expect(parseRepeat("every sunday")).toEqual({ weekdays: [0] });
    expect(parseRepeat("tuesday and friday")).toEqual({ weekdays: [2, 5] });
  });

  test("anything else is a plain attribute", () => {
    for (const v of ["", "sometimes", "every", "mo", "monday, someday", "2 weeks", "weekly please"]) expect(parseRepeat(v)).toBeNull();
  });
});

describe("repeatText", () => {
  test("the shortest way to write it", () => {
    expect(repeatText({ unit: "day", n: 1 })).toBe("daily");
    expect(repeatText({ unit: "year", n: 1 })).toBe("yearly");
    expect(repeatText({ unit: "week", n: 2 })).toBe("every 2 weeks");
    expect(repeatText({ weekdays: [1, 2, 3, 4, 5] })).toBe("weekdays");
    expect(repeatText({ weekdays: [0, 4, 1] })).toBe("monday, thursday, sunday");
  });

  test("read back as it was", () => {
    const repeats: Repeat[] = [{ unit: "month", n: 1 }, { unit: "day", n: 10 }, { weekdays: [0, 6] }, { weekdays: [1, 2, 3, 4, 5] }, { weekdays: [3] }];
    for (const r of repeats) expect(parseRepeat(repeatText(r))).toEqual(r);
  });
});

describe("nextDue", () => {
  const r = (v: string) => parseRepeat(v)!;

  test("one step after the due date when ticked on time or early", () => {
    expect(nextDue("2026-12-01", r("monthly"), "2026-11-30")).toBe("2027-01-01");
    expect(nextDue("2026-12-01", r("monthly"), "2026-12-01")).toBe("2027-01-01");
    expect(nextDue("2026-11-28", r("every 3 days"), "2026-11-28")).toBe("2026-12-01");
    expect(nextDue("2026-12-02", r("weekly"), "2026-12-01")).toBe("2026-12-09");
    expect(nextDue("2024-02-29", r("yearly"), "2024-02-29")).toBe("2025-02-28");
  });

  test("ticked late: the first date after today, not a trail of overdue ones", () => {
    expect(nextDue("2026-11-01", r("weekly"), "2026-12-02")).toBe("2026-12-06");
    expect(nextDue("2026-11-28", r("daily"), "2026-12-02")).toBe("2026-12-03");
    expect(nextDue("2020-01-01", r("yearly"), "2026-12-02")).toBe("2027-01-01");
  });

  test("monthly on the 31st: the last day of shorter months, back to the 31st after", () => {
    expect(nextDue("2026-01-31", r("monthly"), "2026-01-31")).toBe("2026-02-28");
    expect(nextDue("2026-01-31", r("monthly"), "2026-03-01")).toBe("2026-03-31");
    expect(nextDue("2026-08-31", r("every 2 months"), "2026-08-31")).toBe("2026-10-31");
  });

  test("weekdays and days of the week", () => {
    // 2026-12-04 is a Friday.
    expect(nextDue("2026-12-04", r("weekdays"), "2026-12-04")).toBe("2026-12-07");
    expect(nextDue("2026-12-01", r("weekdays"), "2026-12-01")).toBe("2026-12-02");
    expect(nextDue("2026-12-07", r("monday, thursday"), "2026-12-07")).toBe("2026-12-10");
    expect(nextDue("2026-12-10", r("monday, thursday"), "2026-12-10")).toBe("2026-12-14");
    expect(nextDue("2026-11-02", r("monday"), "2026-12-02")).toBe("2026-12-07");
  });

  test("a time is kept; a due that is not a date has no next one", () => {
    expect(nextDue("2026-11-27 16:00", r("weekdays"), "2026-11-27")).toBe("2026-11-30 16:00");
    expect(nextDue("2026/12/01", r("monthly"), "2026-12-01")).toBe("2027-01-01");
    expect(nextDue("soon", r("daily"), "2026-12-01")).toBeNull();
  });
});

describe("writeDate", () => {
  test("in the style of the date it replaces", () => {
    expect(writeDate("2027-01-01", "2026-12-01")).toBe("2027-01-01");
    expect(writeDate("2027-01-01", "2026/12/01")).toBe("2027/01/01");
    expect(writeDate("2027-01-01 16:00", "2026/12/01 16:00")).toBe("2027/01/01 16:00");
    expect(writeDate("2027-01-01 16:00", "2026-12-01T16:00")).toBe("2027-01-01T16:00");
  });
});
