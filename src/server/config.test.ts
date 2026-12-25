import { expect, test } from "bun:test";
import { loadConfig, parseDevHosts } from "./config";

test("HELIUM_DEV_HOSTS: hostnames separated by commas, none by default", () => {
  expect(parseDevHosts(undefined)).toEqual([]);
  expect(parseDevHosts(" ")).toEqual([]);
  expect(parseDevHosts("Dev.example.com, .lan.example.com,mybox")).toEqual(["dev.example.com", ".lan.example.com", "mybox"]);
});

test("HELIUM_DEV_HOSTS refuses anything but a hostname", () => {
  for (const bad of ["https://dev.example.com", "dev.example.com:3000", "*", ".", "dev.example.com/x"]) {
    expect(() => parseDevHosts(bad)).toThrow("HELIUM_DEV_HOSTS");
  }
});

test("HELIUM_DEV_HOSTS is read in development only", () => {
  const env = { HELIUM_DEV_HOSTS: "dev.example.com" };
  expect(loadConfig({ ...env, NODE_ENV: "development" }).devHosts).toEqual(["dev.example.com"]);
  expect(loadConfig({ ...env, NODE_ENV: "production" }).devHosts).toEqual([]);
});

test("HELIUM_DEV_HMR: hot reload on unless turned off, never in production", () => {
  const hmr = (value: string | undefined, NODE_ENV = "development") => loadConfig({ NODE_ENV, HELIUM_DEV_HMR: value }).devHmr;
  expect([hmr(undefined), hmr(""), hmr("true"), hmr("false"), hmr("off")]).toEqual([true, true, true, false, false]);
  expect(hmr("true", "production")).toBe(false);
  expect(() => hmr("maybe")).toThrow("HELIUM_DEV_HMR");
});
