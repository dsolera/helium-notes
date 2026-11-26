// The app icon: the default one bundled with Markling, or the user's own from the data folder.
// See docs/decisions.md (App icon). `type: "file"` embeds the defaults in the compiled executable.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import defaultTouch from "../client/icons/apple-touch-icon.png" with { type: "file" };
import defaultPng from "../client/icons/icon-32.png" with { type: "file" };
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
};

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

  return r;
}
