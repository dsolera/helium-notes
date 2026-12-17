/** Dates and numbers as the interface shows them (Requirements: 54): ISO and plain by default, or the language's own. */
import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { formatDate, formatNumber, formatSize, formatTime, isoDate, isoTime, setFormats, validDateFormat, validNumberFormat, weekdayName, withFormats } from "./format";

const when = new Date(2026, 0, 4, 8, 5, 9);

afterEach(() => setFormats({ dates: "iso", numbers: "plain", locale: undefined }));

test("ISO by default: dates, times with and without seconds, weekdays in the language", () => {
  expect(isoDate(when)).toBe("2026-01-04");
  expect(isoTime(when)).toBe("08:05");
  expect(isoTime(when, true)).toBe("08:05:09");
  expect(formatDate(when)).toBe("2026-01-04");
  expect(formatDate(when, { time: "minutes" })).toBe("2026-01-04 08:05");
  expect(formatDate(when, { time: "seconds" })).toBe("2026-01-04 08:05:09");
  expect(formatTime(new Date(2026, 0, 4, 23, 59))).toBe("23:59");
  setFormats({ locale: "en" });
  expect(formatDate(when, { weekday: true })).toBe("Sun 2026-01-04");
  setFormats({ locale: "it" });
  expect(weekdayName(when)).toBe("dom");
  expect(formatDate(when, { weekday: true, time: "minutes" })).toBe("dom 2026-01-04 08:05");
});

test("local dates follow the language", () => {
  setFormats({ dates: "local", locale: "it" });
  expect(formatDate(when)).toBe("04/01/2026");
  expect(formatDate(when, { time: "minutes" })).toBe("04/01/2026, 08:05");
  expect(formatTime(when, true)).toBe("08:05:09");
  setFormats({ locale: "en-US" });
  expect(formatDate(when)).toBe("01/04/2026");
  expect(formatTime(new Date(2026, 0, 4, 15, 4))).toBe("03:04 PM");
  setFormats({ locale: "en-GB" });
  expect(formatDate(when)).toBe("04/01/2026");
  setFormats({ locale: "de" });
  expect(formatDate(when)).toBe("04.01.2026");
});

test("plain numbers by default; local ones grouped, with the language's decimal sign", () => {
  expect(formatNumber(1234.5)).toBe("1234.5");
  expect(formatNumber(1234567)).toBe("1234567");
  expect(formatNumber(2, 1)).toBe("2.0");
  setFormats({ numbers: "local", locale: "it" });
  expect(formatNumber(1234.5)).toBe("1234,5");
  expect(formatNumber(12345.5)).toBe("12.345,5");
  expect(formatNumber(2, 1)).toBe("2,0");
  setFormats({ locale: "en" });
  expect(formatNumber(1234567)).toBe("1,234,567");
  setFormats({ locale: "de" });
  expect(formatNumber(1234567)).toBe("1.234.567");
});

test("sizes: bytes, then one decimal under 10, in the form chosen for numbers", () => {
  expect(formatSize(1)).toBe("1 byte");
  expect(formatSize(12)).toBe("12 bytes");
  expect(formatSize(1023)).toBe("1023 bytes");
  expect(formatSize(1024)).toBe("1.0 KB");
  expect(formatSize(340 * 1024)).toBe("340 KB");
  expect(formatSize(1.25 * 1024 * 1024)).toBe("1.3 MB");
  expect(formatSize(3 * 1024 ** 4)).toBe("3072 GB");
  setFormats({ numbers: "local", locale: "it" });
  expect(formatSize(1.25 * 1024 * 1024)).toBe("1,3 MB");
  expect(formatSize(3 * 1024 ** 4)).toBe("3072 GB");
  setFormats({ locale: "en" });
  expect(formatSize(3 * 1024 ** 4)).toBe("3,072 GB");
});

test("withFormats: another form for one call only, as the Settings page's examples", () => {
  expect(withFormats({ dates: "local", locale: "it" }, () => formatDate(when))).toBe("04/01/2026");
  expect(formatDate(when)).toBe("2026-01-04");
  expect(() => withFormats({ numbers: "local" }, () => {
    throw new Error("x");
  })).toThrow();
  expect(formatNumber(1234.5)).toBe("1234.5");
});

test("config values: any case, anything else refused", () => {
  expect(validDateFormat(" Local ")).toBe("local");
  expect(validDateFormat("iso")).toBe("iso");
  expect(validDateFormat("european")).toBeNull();
  expect(validNumberFormat("PLAIN")).toBe("plain");
  expect(validNumberFormat(1)).toBeNull();
});

/**
 * Every date and number the interface shows goes through format.ts: no other code formats them
 * by the device's locale. Relative times ("in 5 minutes", Intl.RelativeTimeFormat) are words, not
 * dates, and are allowed.
 */
test("no date or number formatted outside format.ts", () => {
  const forbidden = /\.toLocale(?:Date|Time)?String\(|new Intl\.(?:DateTimeFormat|NumberFormat)\(/;
  const offenders: string[] = [];
  for (const dir of ["src/client", "src/server", "src/shared"]) {
    for (const file of readdirSync(dir, { recursive: true }) as string[]) {
      if (!/\.ts$/.test(file) || file.endsWith(".test.ts") || join(dir, file) === "src/shared/format.ts") continue;
      readFileSync(join(dir, file), "utf8")
        .split("\n")
        .forEach((line, i) => forbidden.test(line) && offenders.push(`${join(dir, file)}:${i + 1}`));
    }
  }
  expect(offenders).toEqual([]);
});
