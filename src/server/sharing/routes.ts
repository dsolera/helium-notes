/**
 * The Shares page's routes (Requirements: 55), behind the session like the rest of the app's API:
 * the shared folders with each link's state, an invitation made for a folder, one previewed and
 * accepted, a sync asked for, held deletions let through, a share ended. Making and accepting an
 * invitation ask for the password (or a two-factor code) again, as making a token does: a session left open on a lost
 * device must not be enough to send a folder elsewhere.
 */
import { join } from "node:path";
import { Hono } from "hono";
import { foldersOverlap, validFolder } from "../../shared/config-options";
import type { Auth } from "../auth/auth";
import { publicOrigin } from "../auth/oauth";
import { confirmIdentity, requester, type AuthEnv } from "../auth/routes";
import { matchFolders } from "../folders";
import { readSettings } from "../settings";
import { SharedFolder } from "./folder";
import { type InvitationPreview, invitationCall, PeerClient, PeerError } from "./peer-client";
import { decodeInvitation, encodeInvitation, INVITATION_LIFETIME_MS, type Sharing } from "./service";
import { pathKey, randomSecret, type Share } from "./store";
import { mkdirIn } from "./sync";

/** How long ending a share waits for the other side to hear of it. */
const END_TIMEOUT_MS = 5000;

export function sharingRoutes(sharing: Sharing, auth: Auth) {
  const r = new Hono<AuthEnv>();
  const { store } = sharing;

  /** Folders of invitations being accepted, while the other side is asked: taken already. */
  const accepting = new Set<string>();

  /** Whether `root` is a shared folder (or one being accepted), or inside or around one: shares never nest. */
  const taken = (root: string, own?: Share): boolean =>
    [...accepting].some((r) => foldersOverlap(r, root)) || store.shares().some((s) => s.id !== own?.id && foldersOverlap(s.root, root));

  /** A folder asked for, spelt as there in another case; an error code when refused. */
  const checkFolder = async (value: unknown, own?: Share): Promise<{ root: string } | { error: string }> => {
    const folder = validFolder(value);
    if (!folder) return { error: "invalid_folder" };
    // Spelt as the folders there (`family/garden` is `Family/Garden`): matchFolders leaves the last segment.
    const root = (await matchFolders(join(sharing.dataDir, "notes"), `${folder}/x`)).slice(0, -2);
    if (taken(root, own)) return { error: "already_shared" };
    return { root };
  };

  /** `GET /shares`: whether sharing is on, this instance's name, and every share with its links and invitation. */
  r.get("/shares", async (c) => {
    sharing.rememberAddress(publicOrigin(c.req.raw));
    const { sharingEnabled } = await readSettings(sharing.dataDir);
    const shares = await Promise.all(
      store.shares().map(async (s) => ({
        id: s.id,
        root: s.root,
        exists: await new SharedFolder(sharing.notes, s.root).exists(),
        invitation: store.invitationOf(s.id),
        links: store.links(s.id).map((l) => ({
          id: l.id,
          role: l.role,
          peerName: l.peerName,
          peerUrl: l.peerUrl,
          state: l.state,
          detail: l.detail,
          lastSyncAt: l.lastSyncAt,
          lastSeenAt: l.lastSeenAt,
          peerState: l.peerState,
          approveDeletes: l.approveDeletes,
        })),
      })),
    );
    return c.json({ enabled: sharingEnabled, instance: await sharing.instance(), shares }, 200, { "Cache-Control": "no-store" });
  });

  /**
   * `POST /shares {folder, password | code}`: an invitation for a folder (made when missing), answered
   * once with when it expires. A folder already invited but not accepted gets a new invitation.
   */
  r.post("/shares", async (c) => {
    if (!(await readSettings(sharing.dataDir)).sharingEnabled) return c.json({ error: "sharing_off" }, 409);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "invalid_request" }, 400);
    const pending = store.shares().find((s) => typeof body.folder === "string" && pathKey(s.root) === pathKey(body.folder.trim().replace(/^\/+|\/+$/g, "")) && !store.links(s.id).length);
    const checked = await checkFolder(body.folder, pending);
    if ("error" in checked) return c.json(checked, 409);
    const denied = await confirmIdentity(c, auth, body, "inviting to a shared folder");
    if (denied) return denied;
    if (!(await mkdirIn(sharing.notes, checked.root))) return c.json({ error: "invalid_folder" }, 409);
    // Again, with nothing awaited before the share is made: another may have been made meanwhile.
    if (taken(checked.root, pending)) return c.json({ error: "already_shared" }, 409);
    const share = pending ?? store.createShare(checked.root);
    const { secret, expiresAt } = store.createInvitation(share.id, INVITATION_LIFETIME_MS);
    const url = publicOrigin(c.req.raw);
    sharing.rememberAddress(url);
    const invitation = encodeInvitation({ url, share: share.id, secret, name: (await sharing.instance()).name });
    auth.log(`Sharing: invitation made for "${share.root}", ${requester(c)}`);
    return c.json({ id: share.id, invitation, expiresAt }, 201);
  });

  /** `POST /shares/preview {invitation}`: what an invitation shares, asked of the inviting instance. */
  r.post("/shares/preview", async (c) => {
    if (!(await readSettings(sharing.dataDir)).sharingEnabled) return c.json({ error: "sharing_off" }, 409);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const inv = decodeInvitation(body?.invitation);
    if (!inv) return c.json({ error: "invalid_invitation" }, 400);
    if (store.share(inv.share)) return c.json({ error: "already_shared" }, 409);
    try {
      const preview = await invitationCall<InvitationPreview>(inv.url, "/invitation", { secret: inv.secret }, sharing.fetcher);
      if (preview.instance.id === store.instanceId()) return c.json({ error: "own_invitation" }, 409);
      return c.json({ ...preview, url: inv.url });
    } catch (err) {
      return peerFailure(c, err);
    }
  });

  /**
   * `POST /shares/accept {invitation, folder, password | code}`: accepts an invitation into a folder here
   * (a new one, or one with notes already, merged at the first sync), swapping keys with the
   * inviting instance; this side then runs the syncs. Answers the share, its first sync started.
   */
  r.post("/shares/accept", async (c) => {
    if (!(await readSettings(sharing.dataDir)).sharingEnabled) return c.json({ error: "sharing_off" }, 409);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const inv = decodeInvitation(body?.invitation);
    if (!body || !inv) return c.json({ error: "invalid_invitation" }, 400);
    if (store.share(inv.share)) return c.json({ error: "already_shared" }, 409);
    const checked = await checkFolder(body.folder);
    if ("error" in checked) return c.json(checked, 409);
    const denied = await confirmIdentity(c, auth, body, "accepting a shared folder");
    if (denied) return denied;
    const url = publicOrigin(c.req.raw);
    sharing.rememberAddress(url);
    const me = await sharing.instance();
    const tokenIn = randomSecret();
    let answer: { instance: { id: string; name: string }; folder: string; token: string };
    let share: Share;
    // Checked again and held until the share is made: two invitations accepted at once must not
    // both get the folder. Before the other side is asked, so a refused invitation stays usable.
    if (taken(checked.root)) return c.json({ error: "already_shared" }, 409);
    accepting.add(checked.root);
    try {
      try {
        answer = await invitationCall(inv.url, "/accept", { secret: inv.secret, instance: { ...me, url }, token: tokenIn }, sharing.fetcher);
      } catch (err) {
        return peerFailure(c, err);
      }
      if (!(await mkdirIn(sharing.notes, checked.root))) return c.json({ error: "invalid_folder" }, 409);
      share = store.createShare(checked.root, inv.share);
    } finally {
      accepting.delete(checked.root);
    }
    const link = store.createLink({
      shareId: share.id,
      role: "driver",
      peerId: answer.instance.id,
      peerName: answer.instance.name.slice(0, 100),
      peerUrl: inv.url,
      tokenIn,
      tokenOut: answer.token,
    });
    auth.log(`Sharing: "${share.root}" now shared with ${link.peerName} (${inv.url}), invitation accepted, ${requester(c)}`);
    sharing.syncSoon(link.id, 0);
    return c.json({ id: share.id, root: share.root }, 201);
  });

  /** `POST /shares/:id/sync`: syncs now (this side runs the syncs), or asks the other side to; answers whether it could. */
  r.post("/shares/:id/sync", async (c) => {
    const links = store.links(c.req.param("id"));
    if (!links.length) return c.json({ error: "not_found" }, 404);
    if (!(await readSettings(sharing.dataDir)).sharingEnabled) return c.json({ error: "sharing_off" }, 409);
    let reached = true;
    for (const link of links) {
      if (link.state === "ended") continue;
      if (link.role === "driver") reached = (await sharing.sync(link.id, true))?.error === null && reached;
      else reached = (await sharing.nudge(link)) && reached;
    }
    return c.json({ reached });
  });

  /** `POST /shares/:id/allow-deletions`: the deletions held back are made at the next sync, now if this side runs it. */
  r.post("/shares/:id/allow-deletions", async (c) => {
    const links = store.links(c.req.param("id"));
    if (!links.length) return c.json({ error: "not_found" }, 404);
    for (const link of links) {
      store.update(link.id, { approveDeletes: true });
      if (link.role === "driver") await sharing.sync(link.id, true);
      else await sharing.nudge(link);
    }
    auth.log(`Sharing: held deletions allowed in "${store.share(links[0]!.shareId)?.root}", ${requester(c)}`);
    return c.json({ ok: true });
  });

  /**
   * `DELETE /shares/:id`: ends a share here (or cancels its invitation), telling the other side
   * when it can be reached; the folder and its notes stay on both sides.
   */
  r.delete("/shares/:id", async (c) => {
    const share = store.share(c.req.param("id"));
    if (!share) return c.json({ error: "not_found" }, 404);
    const me = await sharing.instance();
    let told = true;
    for (const link of store.links(share.id)) {
      if (link.state === "ended") continue;
      try {
        await Promise.race([
          new PeerClient(link.peerUrl, link.tokenOut, me, sharing.fetcher).end(),
          new Promise((_, reject) => setTimeout(() => reject(new PeerError("unreachable")), END_TIMEOUT_MS).unref()),
        ]);
      } catch {
        told = false;
      }
    }
    store.deleteShare(share.id);
    auth.log(`Sharing: "${share.root}" no longer shared${told ? "" : " (the other side could not be told)"}, ${requester(c)}`);
    return c.json({ ended: true, told });
  });

  return r;
}

/** A call to the other instance that failed, as the app's error. */
function peerFailure(c: { json: (body: unknown, status: 409 | 502) => Response }, err: unknown): Response {
  const code = err instanceof PeerError ? err.code : "unreachable";
  const known = ["invalid_invitation", "own_invitation", "off", "unreachable"].includes(code) ? code : "peer_refused";
  return c.json({ error: known === "off" ? "peer_off" : known === "unreachable" ? "peer_unreachable" : known }, known === "invalid_invitation" || known === "own_invitation" ? 409 : 502);
}
