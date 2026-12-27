/**
 * The routes another Helium Notes calls for a shared folder (Requirements: 55), `/api/share/v1`: not
 * for people or scripts, and guarded by a key made for one link (store.ts), never a session or an
 * access token. A key reaches only its share's folder: every path is inside it, checked as the
 * REST API checks paths (no hidden or ignored names, no `..`), and the note store checks again
 * where it writes. While `sharing.enabled` is off, nothing here exists (404).
 *
 * Two calls take an invitation's secret instead of a key, before there is one: its preview, and
 * accepting it, which makes the link and swaps the keys. Failed keys and secrets are rate-limited
 * by address, like logins, and logged.
 */
import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Auth } from "../auth/auth";
import type { AuthEnv } from "../auth/routes";
import { readIgnoreTest } from "../settings";
import { isNoteName } from "../attachments";
import { SharedFolder, shareSource } from "./folder";
import { decodeOrigin, ORIGIN_HEADER } from "./peer-client";
import type { Sharing } from "./service";
import { randomSecret, type Link, type Share } from "./store";

type Env = AuthEnv & { Variables: { link: Link; share: Share } };
type C = Context<Env>;

const BASE = "/api/share/v1";

/** The last segment of a folder's path: how the other side is told the folder's name. */
const folderName = (root: string) => root.slice(root.lastIndexOf("/") + 1);

/** The key a request carries (`Authorization: Bearer`). */
function bearer(header: string | undefined): string | null {
  const m = header ? /^Bearer +(\S+) *$/i.exec(header) : null;
  return m ? m[1]! : null;
}

/** The version in `If-Match`, without quotes; null without one. */
function ifMatch(c: C): string | null {
  const value = c.req.header("if-match")?.trim();
  if (!value || value === "*") return null;
  return value.replace(/^W\//, "").replace(/^"(.*)"$/, "$1");
}

/** A path inside the shared folder from the URL after `prefix`, each segment decoded alone; null when refused. */
async function pathAfter(c: C, dataDir: string, prefix: string): Promise<string | null> {
  const raw = new URL(c.req.url).pathname;
  if (!raw.startsWith(prefix)) return null;
  const segments: string[] = [];
  for (const part of raw.slice(prefix.length).split("/")) {
    let segment: string;
    try {
      segment = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!segment || segment.startsWith(".") || /[/\\\0]/.test(segment)) return null;
    segments.push(segment);
  }
  if (!segments.length) return null;
  const ignored = await readIgnoreTest(dataDir);
  return segments.some(ignored) ? null : segments.join("/");
}

/** A path inside the shared folder from a JSON body; null when refused. */
async function validPath(value: unknown, dataDir: string): Promise<string | null> {
  if (typeof value !== "string" || value.length > 1000) return null;
  const segments = value.split("/");
  const ignored = await readIgnoreTest(dataDir);
  return segments.every((s) => s && !s.startsWith(".") && !/[\\\0]/.test(s) && !ignored(s)) ? value : null;
}

export function peerRoutes(sharing: Sharing, auth: Auth) {
  const r = new Hono<Env>();
  const dataDir = sharing.dataDir;
  const ip = (c: C) => c.env?.ip ?? "an unknown address";

  /** Refused attempts held back by address, as for logins. */
  const throttled = (c: C): Response | null => {
    const wait = auth.throttle.retryAfterMs(`share:${ip(c)}`);
    if (wait <= 0) return null;
    c.header("Retry-After", String(Math.ceil(wait / 1000)));
    return c.json({ error: "too_many_attempts", retryAfter: Math.ceil(wait / 1000) }, 429);
  };
  const refused = (c: C, why: string) => {
    auth.throttle.recordFailure(`share:${ip(c)}`);
    auth.log(`Sharing: ${why}, from ${ip(c)}`);
  };

  // Nothing here while sharing is off, or no password is set (reset-password: every share ends).
  r.use("/share/v1", async (c, next) => ((await sharing.enabled()) ? next() : c.json({ error: "Not found" }, 404)));
  r.use("/share/v1/*", async (c, next) => ((await sharing.enabled()) ? next() : c.json({ error: "Not found" }, 404)));

  /** The share an invitation's secret is for, with its folder; null (and the attempt counted) when it is unknown or expired. */
  const invited = async (c: C): Promise<{ share: Share; body: Record<string, unknown> } | Response> => {
    const wait = throttled(c);
    if (wait) return wait;
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const found = body && typeof body.secret === "string" ? sharing.store.invitation(body.secret) : null;
    const share = found && sharing.store.share(found.shareId);
    if (!body || !share) {
      refused(c, "an invitation refused (unknown, used or expired)");
      return c.json({ error: "invalid_invitation" }, 403);
    }
    return { share, body };
  };

  /** `POST /invitation {secret}`: what the invitation shares, before accepting it. */
  r.post("/share/v1/invitation", async (c) => {
    const got = await invited(c);
    if (got instanceof Response) return got;
    const entries = [...(await new SharedFolder(sharing.notes, got.share.root).scan()).values()];
    return c.json({
      instance: await sharing.instance(),
      folder: folderName(got.share.root),
      notes: entries.filter((e) => isNoteName(e.path)).length,
      files: entries.filter((e) => !isNoteName(e.path)).length,
      bytes: entries.reduce((sum, e) => sum + e.size, 0),
    });
  });

  /**
   * `POST /accept {secret, instance: {id, name, url}, token}`: the invitation used up, the link
   * made, with `token` the key this side calls the other with; answers this side's key for it.
   */
  r.post("/share/v1/accept", async (c) => {
    const got = await invited(c);
    if (got instanceof Response) return got;
    const { share, body } = got;
    const peer = body.instance as Record<string, unknown> | undefined;
    const token = body.token;
    let url: URL | null = null;
    try {
      url = typeof peer?.url === "string" ? new URL(peer.url) : null;
    } catch {
      url = null;
    }
    if (
      !peer ||
      typeof peer.id !== "string" ||
      !/^[A-Za-z0-9_-]{8,64}$/.test(peer.id) ||
      typeof peer.name !== "string" ||
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      typeof token !== "string" ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(token)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    if (peer.id === sharing.store.instanceId()) return c.json({ error: "own_invitation" }, 409);
    if (sharing.store.links(share.id).length) return c.json({ error: "invalid_invitation" }, 403);
    const tokenIn = randomSecret();
    sharing.store.createLink({ shareId: share.id, role: "passive", peerId: peer.id, peerName: peer.name.slice(0, 100), peerUrl: url.origin, tokenIn, tokenOut: token });
    sharing.store.deleteInvitation(share.id);
    auth.log(`Sharing: "${share.root}" now shared with ${peer.name} (${url.origin}), invitation accepted from ${ip(c)}`);
    return c.json({ instance: await sharing.instance(), folder: folderName(share.root), token: tokenIn });
  });

  // Everything else: a link's key.
  const requireKey = createMiddleware<Env>(async (c, next) => {
    const wait = throttled(c);
    if (wait) return wait;
    const sent = bearer(c.req.header("authorization"));
    const link = sent ? sharing.store.linkByToken(sent) : null;
    const share = link && sharing.store.share(link.shareId);
    // An ended share stays listed until it is removed here, but its key opens nothing any more.
    if (!link || !share || link.state === "ended") {
      if (sent) refused(c, "a shared folder's key refused (unknown or ended)");
      c.header("WWW-Authenticate", "Bearer");
      return c.json({ error: "unauthenticated" }, 401);
    }
    sharing.store.update(link.id, { lastSeenAt: Date.now() });
    c.set("link", link);
    c.set("share", share);
    return next();
  });
  r.use("/share/v1", requireKey);
  r.use("/share/v1/*", requireKey);

  const folderOf = (c: C) => new SharedFolder(sharing.notes, c.var.share.root);
  /** Who made a change sent: the origin header, else the other side itself. */
  const sourceOf = (c: C) => shareSource(decodeOrigin(c.req.header(ORIGIN_HEADER)) ?? { id: c.var.link.peerId, name: c.var.link.peerName });

  /** `GET /state`: this side's instance, the folder's entries with their versions, the renames waiting, and whether held deletions were allowed here. */
  r.get("/share/v1/state", async (c) => {
    const folder = folderOf(c);
    if (!(await folder.exists())) return c.json({ error: "folder_missing" }, 409);
    return c.json(
      {
        instance: await sharing.instance(),
        entries: [...(await folder.scan()).values()],
        renames: sharing.store.renames(c.var.link.id),
        approveDeletes: c.var.link.approveDeletes,
      },
      200,
      { "Cache-Control": "no-store" },
    );
  });

  /** `GET /files/{path}`: a note's or file's bytes, its version as ETag. */
  r.get("/share/v1/files/*", async (c) => {
    const path = await pathAfter(c, dataDir, `${BASE}/files/`);
    if (!path) return c.json({ error: "invalid_path" }, 400);
    const found = await folderOf(c).read(path);
    if (!found) return c.json({ error: "not_found" }, 404);
    return c.body(found.bytes as Uint8Array<ArrayBuffer>, 200, { "Content-Type": "application/octet-stream", ETag: `"${found.version}"`, "Cache-Control": "no-store" });
  });

  /** `PUT /files/{path}`: writes a note or file, with `If-None-Match: *` to create, `If-Match` to replace; 409 with the version there. */
  r.put("/share/v1/files/*", async (c) => {
    const path = await pathAfter(c, dataDir, `${BASE}/files/`);
    if (!path) return c.json({ error: "invalid_path" }, 400);
    const creating = c.req.header("if-none-match")?.trim() === "*";
    const base = ifMatch(c);
    if (creating === (base !== null)) return c.json({ error: "precondition_required" }, 428);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const written = await folderOf(c).write(path, bytes, base, sourceOf(c));
    if (written.ok) return c.json({ version: written.version }, creating ? 201 : 200);
    if (written.error === "conflict") return c.json({ error: "conflict", version: (written as { version: string | null }).version }, 409);
    if (written.error === "storage_full") return c.json({ error: "storage_full" }, 507);
    if (written.error === "too_large") return c.json({ error: "too_large" }, 413);
    return c.json({ error: written.error }, 400);
  });

  /** `DELETE /files/{path}` with `If-Match`: to the bin; 409 when it changed. */
  r.delete("/share/v1/files/*", async (c) => {
    const path = await pathAfter(c, dataDir, `${BASE}/files/`);
    if (!path) return c.json({ error: "invalid_path" }, 400);
    const base = ifMatch(c);
    if (base === null) return c.json({ error: "precondition_required" }, 428);
    const deleted = await folderOf(c).remove(path, base, sourceOf(c));
    if (deleted.ok) return c.body(null, 204);
    return c.json({ error: deleted.error, ...("version" in deleted ? { version: deleted.version } : {}) }, deleted.error === "conflict" ? 409 : 400);
  });

  /** `POST /rename {kind, from, to}`: a rename made on the other side, made here with the links rewritten. */
  r.post("/share/v1/rename", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const kind = body?.kind;
    const from = await validPath(body?.from, dataDir);
    const to = await validPath(body?.to, dataDir);
    if ((kind !== "note" && kind !== "file") || !from || !to) return c.json({ error: "invalid_request" }, 400);
    const renamed = await folderOf(c).rename(kind, from, to, sourceOf(c));
    return renamed.ok ? c.json({ path: renamed.path }) : c.json({ error: renamed.error }, renamed.error === "exists" ? 409 : 400);
  });

  /** `POST /done {renames, status, approvalUsed}`: a sync ended; the renames of this side's it made are forgotten. */
  r.post("/share/v1/done", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const ids = Array.isArray(body?.renames) ? (body.renames as unknown[]).filter((n): n is number => Number.isInteger(n)) : [];
    sharing.store.deleteRenames(c.var.link.id, ids);
    const status = body?.status as { state?: unknown; detail?: unknown } | undefined;
    const state = ["ok", "error", "held", "folder_missing"].includes(status?.state as string) ? (status!.state as "ok") : "ok";
    const detail = status?.detail && typeof status.detail === "object" ? (status.detail as Record<string, unknown>) : null;
    sharing.store.update(c.var.link.id, {
      lastSyncAt: Date.now(),
      peerState: { state, detail, at: Date.now() },
      ...(body?.approvalUsed === true ? { approveDeletes: false } : {}),
    });
    return c.json({ ok: true });
  });

  /** `POST /nudge`: the other side changed something; this side, running the sync, runs it soon. */
  r.post("/share/v1/nudge", (c) => {
    if (c.var.link.role === "driver") sharing.syncSoon(c.var.link.id);
    return c.json({ ok: true });
  });

  /** `DELETE /`: the other side ended the share; this side keeps its folder, and says so until the share is removed here. */
  r.delete("/share/v1", (c) => {
    sharing.store.update(c.var.link.id, { state: "ended", detail: { by: "peer" } });
    auth.log(`Sharing: ${c.var.link.peerName} ended the share of "${c.var.share.root}"; the folder stays here`);
    return c.json({ ok: true });
  });

  r.all("/share/v1", (c) => c.json({ error: "not_found" }, 404));
  r.all("/share/v1/*", (c) => c.json({ error: "not_found" }, 404));
  return r;
}
