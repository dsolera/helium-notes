import { describe, expect, test } from "bun:test";
import { entryDate, isEntryName, neighbourEntries } from "./journal";

describe("journal entries", () => {
  test("named by a date that exists", () => {
    expect(isEntryName("2026-11-27")).toBe(true);
    expect(isEntryName("2028-02-29")).toBe(true);
    for (const name of ["2026-02-29", "2026-13-01", "2026-11-31", "2026-1-5", "2026-11-27 notes", "Ideas"]) expect(isEntryName(name)).toBe(false);
  });

  test("directly in the journal folder, which may be nested", () => {
    expect(entryDate("Journal/2026-11-27", "Journal")).toBe("2026-11-27");
    expect(entryDate("Diary/Daily/2026-11-27", "Diary/Daily")).toBe("2026-11-27");
    for (const path of ["2026-11-27", "journal/2026-11-27", "Journal/2026/2026-11-27", "JournalX/2026-11-27", "Journal/Ideas"]) {
      expect(entryDate(path, "Journal")).toBeNull();
    }
  });

  test("previous and next skip the days without an entry, and anything that is not one", () => {
    const paths = ["Journal/2026-11-02", "Journal/2026-11-20", "Journal/2026-11-27", "Journal/Ideas", "work/2026-11-25", "Journal/2026-12-15"];
    expect(neighbourEntries(paths, "Journal", "2026-11-27")).toEqual({ previous: "2026-11-20", next: "2026-12-15" });
    // A day without an entry (today, before it is written) still has both.
    expect(neighbourEntries(paths, "Journal", "2026-11-25")).toEqual({ previous: "2026-11-20", next: "2026-11-27" });
    expect(neighbourEntries(paths, "Journal", "2026-11-02")).toEqual({ previous: null, next: "2026-11-20" });
    expect(neighbourEntries(paths, "Journal", "2027-01-01")).toEqual({ previous: "2026-12-15", next: null });
    expect(neighbourEntries([], "Journal", "2026-11-27")).toEqual({ previous: null, next: null });
  });
});
