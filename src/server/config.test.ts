import { expect, test } from "bun:test";
import { loadConfig, parseDevHosts } from "./config";

test("MARKLING_DEV_HOSTS: hostnames separated by commas, none by default", () => {
  expect(parseDevHosts(undefined)).toEqual([]);
  expect(parseDevHosts(" ")).toEqual([]);
  expect(parseDevHosts("Dev.example.com, .lan.example.com,mybox")).toEqual(["dev.example.com", ".lan.example.com", "mybox"]);
});

test("MARKLING_DEV_HOSTS refuses anything but a hostname", () => {
  for (const bad of ["https://dev.example.com", "dev.example.com:3000", "*", ".", "dev.example.com/x"]) {
    expect(() => parseDevHosts(bad)).toThrow("MARKLING_DEV_HOSTS");
  }
});

test("MARKLING_DEV_HOSTS is read in development only", () => {
  const env = { MARKLING_DEV_HOSTS: "dev.example.com" };
  expect(loadConfig({ ...env, NODE_ENV: "development" }).devHosts).toEqual(["dev.example.com"]);
  expect(loadConfig({ ...env, NODE_ENV: "production" }).devHosts).toEqual([]);
});
