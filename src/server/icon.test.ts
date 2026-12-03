/**
 * The app icon: public, the user's own from the data folder when usable, else the bundled default.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApi } from "./api";
import { NoteIndex } from "./search-index";
import { Auth } from "./auth/auth";
import { TEST_HASH_COST } from "./auth/password";
import type { Config } from "./config";
import { MAX_ICON_BYTES } from "./icon";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("custom png")]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><!-- custom svg --></svg>';
const DEFAULT_SVG = await Bun.file(join(import.meta.dir, "../client/icons/icon.svg")).text();
const DEFAULT_PNG = Buffer.from(await Bun.file(join(import.meta.dir, "../client/icons/icon-32.png")).arrayBuffer());
const DEFAULT_TOUCH = Buffer.from(
  await Bun.file(join(import.meta.dir, "../client/icons/apple-touch-icon.png")).arrayBuffer(),
);
const DEFAULT_LARGE = Buffer.from(await Bun.file(join(import.meta.dir, "../client/icons/icon-512.png")).arrayBuffer());
const DEFAULT_MASKABLE = Buffer.from(
  await Bun.file(join(import.meta.dir, "../client/icons/icon-maskable-512.png")).arrayBuffer(),
);

let dataDir: string;
let auth: Auth;
let index: NoteIndex;
let api: ReturnType<typeof createApi>;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "markling-icon-"));
  await mkdir(join(dataDir, "notes"));
  index = new NoteIndex(dataDir, { watch: false, rescanMs: 0, log: () => {} });
  await index.ready;
  auth = await Auth.open({ dataDir, hashCost: TEST_HASH_COST, log: () => {} });
  const config: Config = { port: 0, host: "127.0.0.1", dataDir, dev: false, version: "test", trustedProxies: [] };
  api = createApi(config, auth, index);
});

afterAll(async () => {
  index.close();
  auth.close();
  await rm(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await rm(join(dataDir, "icon.svg"), { force: true, recursive: true });
  await rm(join(dataDir, "icon.png"), { force: true, recursive: true });
});

/** A request without a session, as a browser sends on the login page. */
async function get(path: string, headers: Record<string, string> = {}) {
  const res = await api.fetch(new Request(`http://markling.test${path}`, { headers }), {});
  return { res, body: Buffer.from(await res.arrayBuffer()) };
}

describe("default icon", () => {
  test("served without a session, with safe headers", async () => {
    const { res, body } = await get("/api/icon");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("cache-control")).toContain("no-cache");
    expect(body.toString()).toBe(DEFAULT_SVG);
  });

  test("PNG and iOS icons", async () => {
    const png = await get("/api/icon/png");
    expect(png.res.headers.get("content-type")).toBe("image/png");
    expect(png.body.equals(DEFAULT_PNG)).toBe(true);
    const touch = await get("/api/icon/apple-touch");
    expect(touch.res.headers.get("content-type")).toBe("image/png");
    expect(touch.body.equals(DEFAULT_TOUCH)).toBe(true);
  });

  test("large and maskable icons for the installed app", async () => {
    const large = await get("/api/icon/large");
    expect(large.res.headers.get("content-type")).toBe("image/png");
    expect(large.body.equals(DEFAULT_LARGE)).toBe(true);
    const maskable = await get("/api/icon/maskable");
    expect(maskable.res.headers.get("content-type")).toBe("image/png");
    expect(maskable.body.equals(DEFAULT_MASKABLE)).toBe(true);
  });

  test("an unchanged icon is not sent again", async () => {
    const first = await get("/api/icon");
    const etag = first.res.headers.get("etag")!;
    expect(etag).toBeTruthy();
    const again = await get("/api/icon", { "If-None-Match": etag });
    expect(again.res.status).toBe(304);
    expect(again.body.length).toBe(0);
  });
});

describe("custom icon", () => {
  test("icon.svg replaces the tab icon; the PNGs stay the default", async () => {
    await writeFile(join(dataDir, "icon.svg"), SVG);
    const { res, body } = await get("/api/icon");
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(body.toString()).toBe(SVG);
    expect((await get("/api/icon/png")).body.equals(DEFAULT_PNG)).toBe(true);
    expect((await get("/api/icon/apple-touch")).body.equals(DEFAULT_TOUCH)).toBe(true);
  });

  test("icon.png replaces every icon when there is no icon.svg", async () => {
    await writeFile(join(dataDir, "icon.png"), PNG);
    for (const path of ["/api/icon", "/api/icon/png", "/api/icon/apple-touch", "/api/icon/large"]) {
      const { res, body } = await get(path);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(body.equals(PNG)).toBe(true);
    }
  });

  test("with both, the SVG is the tab icon and the PNG the others", async () => {
    await writeFile(join(dataDir, "icon.svg"), SVG);
    await writeFile(join(dataDir, "icon.png"), PNG);
    expect((await get("/api/icon")).body.toString()).toBe(SVG);
    expect((await get("/api/icon/png")).body.equals(PNG)).toBe(true);
    expect((await get("/api/icon/apple-touch")).body.equals(PNG)).toBe(true);
    expect((await get("/api/icon/large")).body.equals(PNG)).toBe(true);
  });

  test("the maskable icon is always the default", async () => {
    await writeFile(join(dataDir, "icon.png"), PNG);
    expect((await get("/api/icon/maskable")).body.equals(DEFAULT_MASKABLE)).toBe(true);
  });

  test("a replaced icon gets a new ETag", async () => {
    await writeFile(join(dataDir, "icon.svg"), SVG);
    const before = (await get("/api/icon")).res.headers.get("etag");
    await writeFile(join(dataDir, "icon.svg"), SVG + "\n<!-- changed -->");
    const after = (await get("/api/icon")).res.headers.get("etag");
    expect(after).not.toBe(before);
  });

  test("unusable files are ignored and the default is served", async () => {
    const cases: [string, () => Promise<void>][] = [
      ["a PNG that is not a PNG", () => writeFile(join(dataDir, "icon.png"), "<html>not a png</html>")],
      ["an empty file", () => writeFile(join(dataDir, "icon.png"), "")],
      ["a file that is too large", () => writeFile(join(dataDir, "icon.png"), Buffer.alloc(MAX_ICON_BYTES + 1))],
      ["a folder", () => mkdir(join(dataDir, "icon.png"))],
      ["a symlink", () => symlink(join(dataDir, ".auth"), join(dataDir, "icon.png"))],
    ];
    for (const [name, create] of cases) {
      await rm(join(dataDir, "icon.png"), { force: true, recursive: true });
      await create();
      const { res, body } = await get("/api/icon/png");
      expect({ name, status: res.status, isDefault: body.equals(DEFAULT_PNG) }).toEqual({
        name,
        status: 200,
        isDefault: true,
      });
    }
  });
});
