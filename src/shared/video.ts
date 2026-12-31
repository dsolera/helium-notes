/**
 * Videos of other sites in a note (Requirements: 68): `![Title](https://www.youtube.com/watch?v=…)`
 * alone on its line, as in Obsidian. A fixed list of sites, each address read into a few checked
 * parts; the player's address and the link are then built from those here, so nothing else of what
 * a note says reaches a frame. The page's Content Security Policy (index.html) allows frames of
 * these sites' players only: a site added here goes there too (csp.test.ts).
 */

export interface Video {
  site: "youtube" | "vimeo";
  id: string;
  /** An unlisted Vimeo video's key, part of its address. */
  key?: string;
  /** Where it starts, in seconds. */
  start: number;
  /** Taller than wide (YouTube Shorts). */
  tall: boolean;
}

/** The sites' names, never translated. */
export const VIDEO_SITES: Record<Video["site"], string> = { youtube: "YouTube", vimeo: "Vimeo" };

/** Where the players are: the only sites the page may show in a frame. */
export const PLAYER_ORIGINS: Record<Video["site"], string> = { youtube: "https://www.youtube-nocookie.com", vimeo: "https://player.vimeo.com" };

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "www.youtube-nocookie.com"]);

/** `90`, `90s` or `1h2m3s` in seconds; 0 for anything else. */
function seconds(text: string | null): number {
  const m = /^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,6})s?)?$/.exec(text ?? "");
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

/** The video at an address, or null when it is not one of a site known here. */
export function parseVideo(address: string): Video | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null; // Relative: a file of the notes.
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
  const path = url.pathname.replace(/\/$/, "");
  const inHash = /^#t=(\w+)$/.exec(url.hash)?.[1] ?? null;
  const start = seconds(url.searchParams.get("t") ?? url.searchParams.get("start") ?? inHash);

  if (url.hostname === "youtu.be" || YOUTUBE_HOSTS.has(url.hostname)) {
    const [, kind, inPath] = /^\/(shorts|live|embed)\/([^/]+)$/.exec(path) ?? [];
    const id = url.hostname === "youtu.be" ? path.slice(1) : path === "/watch" ? url.searchParams.get("v") : inPath;
    // `/embed/videoseries` is a playlist, not a video.
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id) || id === "videoseries") return null;
    return { site: "youtube", id, start, tall: kind === "shorts" };
  }
  const vimeo =
    url.hostname === "vimeo.com" || url.hostname === "www.vimeo.com"
      ? /^\/(\d{5,12})(?:\/([0-9a-f]{6,20}))?$/.exec(path)
      : url.hostname === "player.vimeo.com"
        ? /^\/video\/(\d{5,12})$/.exec(path)
        : null;
  if (!vimeo) return null;
  const key = vimeo[2] ?? url.searchParams.get("h");
  return { site: "vimeo", id: vimeo[1]!, ...(key && /^[0-9a-f]{6,20}$/.test(key) ? { key } : {}), start, tall: false };
}

/** The player to put in a frame, starting at once: it is only loaded by a tap. */
export function playerUrl({ site, id, key, start }: Video): string {
  if (site === "youtube") return `${PLAYER_ORIGINS.youtube}/embed/${id}?autoplay=1&playsinline=1${start ? `&start=${start}` : ""}`;
  // `dnt`: Vimeo's "do not track".
  return `${PLAYER_ORIGINS.vimeo}/video/${id}?autoplay=1&dnt=1${key ? `&h=${key}` : ""}${start ? `#t=${start}s` : ""}`;
}

/** The video's page on its site. */
export function watchUrl({ site, id, key, start, tall }: Video): string {
  if (site === "youtube") return tall ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ""}`;
  return `https://vimeo.com/${id}${key ? `/${key}` : ""}${start ? `#t=${start}s` : ""}`;
}
