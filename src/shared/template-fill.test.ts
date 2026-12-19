import { expect, test } from "bun:test";
import { fillTemplate } from "./template-fill";

test("placeholders filled the same in the app (offline) as on the server", () => {
  const now = new Date(2026, 11, 19, 9, 5);
  expect(fillTemplate("## {{title}}\n{{weekday}} {{date}} {{date+7}} {{time}} {{other}}", { title: "Plan", now })).toBe(
    "## Plan\nSaturday 2026-12-19 2026-12-26 09:05 {{other}}",
  );
  expect(fillTemplate("{{weekday}} {{date-1}}", { title: "", now, day: "2026-12-01" })).toBe("Tuesday 2026-11-30");
});
