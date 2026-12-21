/**
 * Calls to the other side of a share (Requirements: 55): its `/api/share/v1` routes
 * (peer-routes.ts), with the key this side was given (`Authorization: Bearer`), and who made the
 * changes sent (`X-Markling-Origin`: an instance's id and name, so history on the other side names
 * the instance where the change was made, even when it comes through another one).
 */
import type { PendingRename } from "./store";
import type { Entry } from "./folder";

/** Longest wait for one call; a large file on a slow line gets more (about 100 KB/s). */
const TIMEOUT_MS = 30_000;
const MS_PER_BYTE = 1 / 100;

export type Fetcher = (input: Request) => Promise<Response>;

/** Who made a change, as sent with it. */
export interface Origin {
  id: string;
  name: string;
}

/** `GET /api/share/v1/state`: the other side's instance, its folder's entries, its renames waiting, and whether the user let held deletions through there. */
export interface PeerState {
  instance: Origin;
  entries: Entry[];
  renames: PendingRename[];
  approveDeletes: boolean;
}

/**
 * A call that failed: `unreachable` (no answer), `ended` (the key is refused: the other side ended
 * the share), `off` (sharing is off there), `folder_missing` (its folder is gone), or the error code
 * it answered.
 */
export class PeerError extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
  ) {
    super(code);
  }
}

export const ORIGIN_HEADER = "X-Markling-Origin";

export const encodeOrigin = (origin: Origin) => `${origin.id};${encodeURIComponent(origin.name)}`;

/** An origin header read; null when it is missing or malformed. */
export function decodeOrigin(value: string | undefined): Origin | null {
  const m = value ? /^([A-Za-z0-9_-]{1,64});(.{0,400})$/.exec(value) : null;
  if (!m) return null;
  try {
    return { id: m[1]!, name: decodeURIComponent(m[2]!).slice(0, 100) };
  } catch {
    return null;
  }
}

/** A path inside a shared folder as URL segments, each encoded alone. */
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** The version in an ETag. */
const unquote = (etag: string | null) => (etag ?? "").replace(/^W\//, "").replace(/^"(.*)"$/, "$1");

export class PeerClient {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly origin: Origin,
    private readonly fetcher: Fetcher = (req) => fetch(req),
  ) {}

  private async call(method: string, path: string, init: { body?: Uint8Array | string; headers?: Record<string, string> } = {}): Promise<Response> {
    const size = init.body === undefined ? 0 : typeof init.body === "string" ? init.body.length : init.body.length;
    let res: Response;
    try {
      res = await this.fetcher(
        new Request(`${this.url}/api/share/v1${path}`, {
          method,
          headers: { Authorization: `Bearer ${this.token}`, [ORIGIN_HEADER]: encodeOrigin(this.origin), ...init.headers },
          body: init.body as BodyInit | undefined,
          signal: AbortSignal.timeout(TIMEOUT_MS + size * MS_PER_BYTE),
          redirect: "error",
        }),
      );
    } catch {
      throw new PeerError("unreachable");
    }
    if (res.status === 401) throw new PeerError("ended", 401);
    if (res.status === 404 && path === "/state") throw new PeerError("off", 404);
    return res;
  }

  private async json<T>(res: Response): Promise<T> {
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || !data) throw new PeerError(data?.error ?? `http_${res.status}`, res.status);
    return data;
  }

  state(): Promise<PeerState> {
    return this.call("GET", "/state").then((res) => this.json<PeerState>(res));
  }

  /** A note's or file's bytes and version; null when it is gone. */
  async read(path: string): Promise<{ bytes: Uint8Array; version: string } | null> {
    const res = await this.call("GET", `/files/${encodePath(path)}`);
    if (res.status === 404) return null;
    if (!res.ok) await this.json(res);
    return { bytes: new Uint8Array(await res.arrayBuffer()), version: unquote(res.headers.get("etag")) };
  }

  /** Writes a note or file: created when `base` is null, else only over that version. */
  async write(path: string, bytes: Uint8Array, base: string | null): Promise<{ ok: true; version: string } | { ok: false; error: string; version?: string | null }> {
    const res = await this.call("PUT", `/files/${encodePath(path)}`, {
      body: bytes,
      headers: { "Content-Type": "application/octet-stream", ...(base === null ? { "If-None-Match": "*" } : { "If-Match": `"${base}"` }) },
    });
    const data = (await res.json().catch(() => ({}))) as { version?: string | null; error?: string };
    if (res.ok) return { ok: true, version: data.version ?? "" };
    if (res.status >= 500 && res.status !== 507) throw new PeerError(data.error ?? `http_${res.status}`, res.status);
    return { ok: false, error: data.error ?? `http_${res.status}`, version: data.version };
  }

  async remove(path: string, base: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const res = await this.call("DELETE", `/files/${encodePath(path)}`, { headers: { "If-Match": `"${base}"` } });
    if (res.ok) return { ok: true };
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status >= 500) throw new PeerError(data.error ?? `http_${res.status}`, res.status);
    return { ok: false, error: data.error ?? `http_${res.status}` };
  }

  async rename(kind: "note" | "file", from: string, to: string): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
    const res = await this.call("POST", "/rename", { body: JSON.stringify({ kind, from, to }), headers: { "Content-Type": "application/json" } });
    const data = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
    if (res.ok) return { ok: true, path: data.path ?? to };
    if (res.status >= 500) throw new PeerError(data.error ?? `http_${res.status}`, res.status);
    return { ok: false, error: data.error ?? `http_${res.status}` };
  }

  /** Tells the other side a sync ended: the renames of its made here, this side's state, and whether its approval was used. */
  async done(body: { renames: number[]; status: { state: string; detail: Record<string, unknown> | null }; approvalUsed: boolean }): Promise<void> {
    await this.json(await this.call("POST", "/done", { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
  }

  /** Asks the side that runs the sync to run it soon. */
  async nudge(): Promise<void> {
    await this.json(await this.call("POST", "/nudge"));
  }

  /** Tells the other side this one ended the share. */
  async end(): Promise<void> {
    await this.json(await this.call("DELETE", ""));
  }
}

/** `POST /api/share/v1/invitation`, before accepting: what is shared, and by whom. */
export interface InvitationPreview {
  instance: Origin;
  folder: string;
  notes: number;
  files: number;
  bytes: number;
}

/** Calls made with an invitation's secret, before there is a key: its preview, and accepting it. */
export async function invitationCall<T>(url: string, path: "/invitation" | "/accept", body: unknown, fetcher: Fetcher = (req) => fetch(req)): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(
      new Request(`${url}/api/share/v1${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error",
      }),
    );
  } catch {
    throw new PeerError("unreachable");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.status === 404 && (!data?.error || data.error === "Not found")) throw new PeerError("off", 404);
  if (!res.ok || !data) throw new PeerError(data?.error ?? `http_${res.status}`, res.status);
  return data;
}
