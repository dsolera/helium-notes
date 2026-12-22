/**
 * `GET /api/export`: the whole data folder as a ZIP file, from the Storage page (Requirements:
 * 39), to keep a copy or move Helium Notes elsewhere. Streamed (zip.ts): it never sits in memory or
 * on disk, so it works on a small host and for a large folder.
 *
 * Left out: the search index, rebuilt from the notes at the next start without it, and which a
 * copy taken while it is written could leave inconsistent; the whole `.auth/` folder (password
 * hash, login sessions, agent tokens, push keys), which belongs to this installation: a restored
 * copy asks for a new password with a setup code, as on a first run; SQLite's `-shm` files,
 * rebuilt by SQLite; ZIP files uploaded for an import not finished yet (import.ts); symbolic links.
 * The history and the bin (Requirements: 47), which can be large, only when asked for
 * (`?history=1`, `?bin=1`, ticked on the Storage page), at their paths in the data folder, so the
 * download stays a copy of it.
 *
 * A plain ZIP file, or ZIP64 when this download needs it (more than 65 535 files or about 4 GB:
 * zip.ts), which a history makes likely.
 */
import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { LIST_OPS_FILE } from "./list-op-log";
import { AUTH_DIR } from "./auth/auth";
import { requester, type AuthEnv } from "./auth/routes";
import { BIN_DIR } from "./bin";
import { HISTORY_DIR } from "./history";
import { IMPORT_DIR } from "./import";
import { INDEX_FILE } from "./search-index";
import { fitsInZip, zipStream, type ZipSource } from "./zip";

/** What to add to the download besides the notes, templates and settings. */
export interface ExportOptions {
  history?: boolean;
  bin?: boolean;
}

/** The files of the data folder to archive, sorted, with their sizes. */
export async function exportFiles(dataDir: string, options: ExportOptions = {}): Promise<(ZipSource & { size: number })[]> {
  const files: (ZipSource & { size: number })[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    await Promise.all(
      entries.map(async (entry) => {
        const path = join(dir, entry.name);
        const name = prefix + entry.name;
        if (entry.isDirectory()) return walk(path, name + "/");
        if (!entry.isFile() || name.startsWith(INDEX_FILE) || name === LIST_OPS_FILE || name.startsWith(`${AUTH_DIR}/`) || name.startsWith(`${IMPORT_DIR}/`) || (!options.history && name.startsWith(`${HISTORY_DIR}/`)) || (!options.bin && name.startsWith(`${BIN_DIR}/`)) || name.endsWith("-shm")) return;
        const info = await stat(path).catch(() => null);
        if (info) files.push({ name, path, size: info.size });
      }),
    );
  }
  await walk(dataDir, "");
  return files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * `helium-notes-2026-12-03-0915.zip`: the server's local date and time, to the minute; `-full` with
 * the history and the bin, `-history` or `-bin` with one of them.
 */
export function exportFileName(now: Date, options: ExportOptions = {}): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const extra = options.history && options.bin ? "-full" : options.history ? "-history" : options.bin ? "-bin" : "";
  return `helium-notes-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${extra}.zip`;
}

export function exportRoutes(dataDir: string, log: (message: string) => void = () => {}) {
  const r = new Hono<AuthEnv>();
  r.get("/export", async (c) => {
    const options: ExportOptions = { history: c.req.query("history") === "1", bin: c.req.query("bin") === "1" };
    const files = await exportFiles(dataDir, options);
    const zip64 = !fitsInZip(files.map((f) => f.size));
    const bytes = files.reduce((sum, f) => sum + f.size, 0);
    const included = [options.history && "the history", options.bin && "the bin"].filter(Boolean).join(" and ");
    log(
      `Export: ZIP download of the data folder started (${files.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MB${included ? `, with ${included}` : ""}${zip64 ? ", ZIP64" : ""}), ${requester(c)}`,
    );
    // No idle timeout: Bun's 10 seconds would cut the download whenever the browser stops
    // reading for a while (a slow or dropped link, a download paused on a phone).
    c.env?.idleTimeout?.(0);
    const zip = zipStream(files, { zip64 });
    // Pulled one chunk at a time, as the browser takes them: memory stays small on a slow link.
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await zip.next();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (err) {
          console.error("Data folder download failed:", err);
          controller.error(err);
        }
      },
      async cancel() {
        await zip.return(undefined);
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${exportFileName(new Date(), options)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  return r;
}
