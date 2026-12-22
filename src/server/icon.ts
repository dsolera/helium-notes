// The app icon: the default one bundled with Helium Notes, or the user's own from the data folder.
// See docs/decisions.md (App icon). `type: "file"` embeds the defaults in the compiled executable.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import defaultTouch from "../client/icons/apple-touch-icon.png" with { type: "file" };
import defaultPng from "../client/icons/icon-32.png" with { type: "file" };
import defaultLarge from "../client/icons/icon-512.png" with { type: "file" };
import defaultMaskable from "../client/icons/icon-maskable-512.png" with { type: "file" };
import defaultSvg from "../client/icons/icon.svg" with { type: "file" };
import type { AuthEnv } from "./auth/routes";

/** The user's icon files, at the top of the data folder. */
export const CUSTOM_ICONS = { svg: "icon.svg", png: "icon.png" } as const;

/** Larger files are ignored (the default is served): an icon never needs this much. */
export const MAX_ICON_BYTES = 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Sent with every icon. The browser must not guess another type, and an SVG opened on its own
 * cannot run scripts or load anything. `no-cache`: kept, but checked again on each use, so a
 * replaced icon shows on the next reload.
 */
const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  "Cache-Control": "public, no-cache",
};

interface IconFile {
  path: string;
  type: "image/svg+xml" | "image/png";
  etag: string;
}

/** A bundled default, tagged by its content (embedded files have no useful modification time). */
function bundled(path: string, type: IconFile["type"]): () => Promise<IconFile> {
  let file: Promise<IconFile> | null = null;
  return () =>
    (file ??= Bun.file(path)
      .arrayBuffer()
      .then((bytes) => ({ path, type, etag: `W/"d-${Bun.hash(bytes).toString(36)}"` })));
}

const DEFAULT = {
  svg: bundled(defaultSvg, "image/svg+xml"),
  png: bundled(defaultPng, "image/png"),
  touch: bundled(defaultTouch, "image/png"),
  large: bundled(defaultLarge, "image/png"),
  maskable: bundled(defaultMaskable, "image/png"),
};

/** Size of the default large and maskable PNGs. */
const DEFAULT_LARGE_SIZE = 512;

/**
 * A custom icon file, if it is usable: a regular file (not a symlink or folder), not empty, not
 * too large, and for a PNG, actually a PNG.
 */
async function custom(dataDir: string, kind: keyof typeof CUSTOM_ICONS): Promise<IconFile | null> {
  const path = join(dataDir, CUSTOM_ICONS[kind]);
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile() || info.size === 0 || info.size > MAX_ICON_BYTES) return null;
  const etag = `W/"c-${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
  if (kind === "png") {
    const head = Buffer.from(await Bun.file(path).slice(0, PNG_SIGNATURE.length).arrayBuffer());
    if (!head.equals(PNG_SIGNATURE)) return null;
    return { path, type: "image/png", etag };
  }
  return { path, type: "image/svg+xml", etag };
}

/**
 * Public routes, mounted under /api (listed in PUBLIC_PATHS): browsers ask for the icon on the
 * login page and when an app is added to a home screen, without a session. Each returns one of
 * two fixed file names from the data folder, or a bundled default; nothing else is reachable.
 *
 * - `/icon`: the tab icon. The custom SVG, else the custom PNG, else the default SVG.
 * - `/icon/png`: for browsers without SVG icons. The custom PNG, else the default 32px PNG.
 * - `/icon/apple-touch`: iOS home screens, which need a PNG. The custom PNG, else the default.
 * - `/icon/large`: the installed app (manifest, pwa.ts). The custom PNG, else the default 512px PNG.
 * - `/icon/maskable`: the default icon for Android home screens, on a full square. Listed in the
 *   manifest only when there is no custom icon.
 */
export function iconRoutes(dataDir: string) {
  const r = new Hono<AuthEnv>();

  const send = (req: Request, file: IconFile) => {
    const headers = { ...HEADERS, "Content-Type": file.type, ETag: file.etag };
    if (req.headers.get("if-none-match") === file.etag) return new Response(null, { status: 304, headers });
    return new Response(Bun.file(file.path), { headers });
  };

  r.get("/icon", async (c) =>
    send(c.req.raw, (await custom(dataDir, "svg")) ?? (await custom(dataDir, "png")) ?? (await DEFAULT.svg())),
  );
  r.get("/icon/png", async (c) => send(c.req.raw, (await custom(dataDir, "png")) ?? (await DEFAULT.png())));
  r.get("/icon/apple-touch", async (c) => send(c.req.raw, (await custom(dataDir, "png")) ?? (await DEFAULT.touch())));
  r.get("/icon/large", async (c) => send(c.req.raw, (await custom(dataDir, "png")) ?? (await DEFAULT.large())));
  r.get("/icon/maskable", async (c) => send(c.req.raw, await DEFAULT.maskable()));

  return r;
}

/** An icon as the web app manifest lists it. */
export interface ManifestIcon {
  src: string;
  type: string;
  sizes: string;
  purpose: "any" | "maskable";
}

/** Width and height of a PNG, from its header (IHDR, right after the signature). */
async function pngSize(path: string): Promise<{ width: number; height: number } | null> {
  const head = Buffer.from(await Bun.file(path).slice(0, 24).arrayBuffer());
  if (head.length < 24 || head.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

/**
 * The icons for the web app manifest (pwa.ts), following the same choice as the routes above:
 *
 * - A custom `icon.png`: that one, at its real size (it is not resized).
 * - Only a custom `icon.svg`: that one. Some phones need a PNG to install the app (README).
 * - No custom icon: the default SVG, the default 512px PNG, and the maskable one.
 */
export async function manifestIcons(dataDir: string): Promise<ManifestIcon[]> {
  const png = await custom(dataDir, "png");
  if (png) {
    const size = await pngSize(png.path);
    return [
      { src: "/api/icon/large", type: "image/png", sizes: size ? `${size.width}x${size.height}` : "any", purpose: "any" },
    ];
  }
  if (await custom(dataDir, "svg")) return [{ src: "/api/icon", type: "image/svg+xml", sizes: "any", purpose: "any" }];
  const large = `${DEFAULT_LARGE_SIZE}x${DEFAULT_LARGE_SIZE}`;
  return [
    { src: "/api/icon", type: "image/svg+xml", sizes: "any", purpose: "any" },
    { src: "/api/icon/large", type: "image/png", sizes: large, purpose: "any" },
    { src: "/api/icon/maskable", type: "image/png", sizes: large, purpose: "maskable" },
  ];
}
