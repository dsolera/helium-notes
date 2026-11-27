import { expect, test } from "bun:test";
import { loadConfig } from "../server/config";
import { VERSION } from "./version";

test("the version is semantic (major.minor.patch), and the server reports it", () => {
  expect(VERSION).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  expect(loadConfig({}).version).toBe(VERSION);
});
