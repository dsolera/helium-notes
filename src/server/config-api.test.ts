import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAP_CHOICES, validSize, type ConfigState } from "../shared/config-options";
import { configRoutes } from "./config-file";
import { DEFAULT_CONFIG, readSettings } from "./settings";

let dataDir: string;
let rescans: number;
let app: ReturnType<typeof configRoutes>;
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-config-"));
  rescans = 0;
  app = configRoutes(dataDir, { rescan: async () => void rescans++ });
});
afterEach(() => rm(dataDir, { recursive: true, force: true }));

const file = () => readFile(join(dataDir, "config.yaml"), "utf8");
const get = async () => (await (await app.request("/config")).json()) as ConfigState;
const patch = (body: unknown) =>
  app.request("/config", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("GET reports each option: set, in use, invalid", async () => {
  await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder: Diary\nmaps: nowhere\n");
  const state = await get();
  expect(state.error).toBeNull();
  expect(state.options["journal.folder"]).toEqual({ set: true, value: "Diary", invalid: null });
  expect(state.options.maps).toEqual({ set: false, value: MAP_CHOICES[0]!.url, invalid: expect.stringContaining("maps must be") });
  expect(state.options.ignore).toEqual({ set: false, value: ["@eaDir", "#recycle"], invalid: null });
  expect(state.options["notifications.time"]).toEqual({ set: false, value: "08:00", invalid: null });
});

test("PATCH writes config.yaml, keeping its comments, and the settings follow at once", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEFAULT_CONFIG + "\n# my own note\n");
  const { etag } = await get();
  const res = await patch({ etag, set: { "journal.folder": "Journal", "notifications.time": "7:05" } });
  expect(res.status).toBe(200);
  const state = (await res.json()) as ConfigState;
  expect(state.options["notifications.time"]).toEqual({ set: true, value: "07:05", invalid: null });
  expect(state.etag).not.toBe(etag);
  expect(await file()).toContain('#  remind: 10\nnotifications:\n  time: "07:05"\n\n# Agent access');
  expect(await file()).toEndWith("#demo:\n#  enabled: true\n\n# my own note\n");
  expect(await readSettings(dataDir)).toMatchObject({ journalFolder: "Journal", notifyTime: "07:05" });
  expect(await readdir(dataDir)).toEqual(["config.yaml"]);
  expect(rescans).toBe(0);
});

test("no config.yaml: PATCH starts from the first one", async () => {
  const { etag } = await get();
  expect((await patch({ etag, set: { ignore: ["*.tmp"] } })).status).toBe(200);
  expect(await file()).toStartWith(DEFAULT_CONFIG.split("#ignore:")[0]!);
  expect((await readSettings(dataDir)).ignore).toEqual(["*.tmp"]);
  expect(rescans).toBe(1);
});

test("the journal off, or reset, takes the option out", async () => {
  await writeFile(join(dataDir, "config.yaml"), DEFAULT_CONFIG.replace(/^#(journal:|  folder:)/gm, "$1").replace("#maps:", "maps:"));
  let { etag } = await get();
  const res = await patch({ etag, set: { "journal.folder": null }, reset: ["maps"] });
  expect(res.status).toBe(200);
  expect((await res.json()) as ConfigState).toMatchObject({ options: { "journal.folder": { set: false, value: null }, maps: { set: false } } });
  expect(await file()).toBe(DEFAULT_CONFIG);
});

test("a file changed since the page read it is not written: 409 with the file as it is", async () => {
  await writeFile(join(dataDir, "config.yaml"), "maps: x\n");
  const { etag } = await get();
  await writeFile(join(dataDir, "config.yaml"), "journal:\n  folder: Diary\n");
  const res = await patch({ etag, set: { maps: MAP_CHOICES[1]!.url } });
  expect(res.status).toBe(409);
  const body = (await res.json()) as { error: string; state: ConfigState };
  expect(body.error).toBe("config_changed");
  expect(body.state.options["journal.folder"].value).toBe("Diary");
  expect(await file()).toBe("journal:\n  folder: Diary\n");
});

test("invalid values and unknown options are refused, naming the option", async () => {
  const { etag } = await get();
  for (const [set, key] of [
    [{ maps: "javascript:alert({lat}{lon})" }, "maps"],
    [{ "journal.folder": "../Out" }, "journal.folder"],
    [{ "notifications.time": "25:00" }, "notifications.time"],
    [{ ignore: "a" }, "ignore"],
    [{ ignore: ["a/b"] }, "ignore"],
    [{ port: 80 }, "port"],
  ] as const) {
    const res = await patch({ etag, set });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { key: string }).key).toBe(key);
  }
  expect((await patch({ set: {} })).status).toBe(400);
  expect((await patch({ etag, reset: ["nothing"] })).status).toBe(400);
  expect(await readdir(dataDir)).toEqual([]);
});

test("a config.yaml that is not valid YAML is reported, and left for a hand to fix", async () => {
  await writeFile(join(dataDir, "config.yaml"), "journal: [\n");
  const state = await get();
  expect(state.error).toBeString();
  const res = await patch({ etag: state.etag, set: { maps: MAP_CHOICES[2]!.url } });
  expect(res.status).toBe(422);
  expect(((await res.json()) as { error: string }).error).toBe("config_invalid");
  expect(await file()).toBe("journal: [\n");
});

test("storage.limit is set in config.yaml only: PATCH refuses to set or reset it, and other changes keep it", async () => {
  await writeFile(join(dataDir, "config.yaml"), "storage:\n  limit: 20 GB\n");
  const { etag, options } = await get();
  expect(options["storage.limit"]).toEqual({ set: true, value: 20 * 1024 ** 3, invalid: null });
  for (const body of [{ etag, set: { "storage.limit": "off" } }, { etag, set: { "storage.limit": 1e15 } }, { etag, reset: ["storage.limit"] }]) {
    const res = await patch(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_value", key: "storage.limit", message: "storage.limit is set in config.yaml only" });
  }
  expect(await file()).toBe("storage:\n  limit: 20 GB\n");
  expect((await patch({ etag, set: { "bin.keep-days": 7 } })).status).toBe(200);
  expect((await readSettings(dataDir)).storageLimit).toBe(20 * 1024 ** 3);
});

test("storage.limit sizes: KB to TB of 1024, any case, off; anything else invalid", () => {
  expect(validSize("20 GB")).toBe(20 * 1024 ** 3);
  expect(validSize("500mb")).toBe(500 * 1024 ** 2);
  expect(validSize(" 1.5 TB ")).toBe(1.5 * 1024 ** 4);
  expect(validSize("2048 KB")).toBe(2 * 1024 ** 2);
  expect(validSize("off")).toBe("off");
  expect(validSize(false)).toBe("off");
  for (const bad of ["20", 20, "20 G", "-1 GB", "512 KB", "lots", "", null, true]) expect(validSize(bad)).toBeNull();
});
