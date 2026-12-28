/** When the banner about an updated server is shown (Requirements: 60). */
import { expect, test } from "bun:test";
import { updateStep } from "./update";

test("shown once for each version other than the page's, and taken away when the server is back at it", () => {
  expect(updateStep("1.0.0", "1.0.0", "1.0.0")).toBe("keep");
  expect(updateStep("1.1.0", "1.0.0", "1.0.0")).toBe("show");
  expect(updateStep("1.1.0", "1.0.0", "1.1.0")).toBe("keep");
  expect(updateStep("1.2.0", "1.0.0", "1.1.0")).toBe("show");
  expect(updateStep("1.0.0", "1.0.0", "1.1.0")).toBe("clear");
});
