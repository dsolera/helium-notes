import { describe, expect, test } from "bun:test";
import { attachmentsLabel, attachmentsUrl, dueLevel, dueSearchUrl, dueTotal, menuLabel, titleWithCount } from "./due";

describe("due dot", () => {
  test("red with anything overdue, amber with only tasks due today, nothing otherwise", () => {
    expect(dueLevel({ overdue: 1, today: 3 })).toBe("overdue");
    expect(dueLevel({ overdue: 0, today: 2 })).toBe("today");
    expect(dueLevel({ overdue: 0, today: 0 })).toBeNull();
    expect(dueLevel(null)).toBeNull();
  });

  test("the count on the icon and before the title adds both", () => {
    expect(dueTotal({ overdue: 2, today: 3 })).toBe(5);
    expect(titleWithCount("Home", { overdue: 2, today: 3 })).toBe("(5) Home");
    expect(titleWithCount("Home", { overdue: 0, today: 0 })).toBe("Home");
    expect(titleWithCount("Home", null)).toBe("Home");
  });

  test("the menu button says what is due to screen readers", () => {
    expect(menuLabel({ overdue: 2, today: 1 })).toBe("Menu (tasks: 2 overdue, 1 due today)");
    expect(menuLabel({ overdue: 0, today: 1 })).toBe("Menu (tasks: 1 due today)");
    expect(menuLabel(null)).toBe("Menu");
  });

  test("Due opens the open tasks due by the device's date", () => {
    expect(decodeURIComponent(dueSearchUrl("2026-12-02"))).toBe("/search?q=is:open due<=2026-12-02");
  });
});

describe("missing files on the menu's Attachments row", () => {
  test("the row opens on the missing files while there are some, and says how many", () => {
    expect(attachmentsUrl(0)).toBe("/settings/attachments");
    expect(attachmentsUrl(2)).toBe("/settings/attachments?show=missing");
    expect(attachmentsLabel(0)).toBe("Attachments");
    expect(attachmentsLabel(1)).toBe("Attachments, 1 missing");
  });
});
