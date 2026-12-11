// The app's bundled files in the compiled executable, served by us rather than by Bun's HTML
// bundle so they can carry cache headers. See docs/decisions.md, "Long caching for the app's
// hashed files".

/** A year, and `immutable`: the browser does not even ask again while it is fresh. */
const IMMUTABLE = "public, max-age=31536000, immutable";

/** Kept, but asked about on every load (a 304 when unchanged): a new release shows at once. */
const REVALIDATE = "no-cache";

/** What Bun names the files of a compiled build: a hash of the content, so it changes with it. */
const CHUNK_NAME = /^chunk-[a-z0-9]+\.(?:js|css)$/;
const PAGE_NAME = /^index-([a-z0-9]+)\.html$/;

type Named = Blob & { name?: string };
type Handler = (req: Request) => Response;

/**
 * The routes of the client app in a compiled executable, from `Bun.embeddedFiles`: one per
 * `chunk-<hash>.js` and `.css` (named after a hash of their content, never reused for other
 * content, so cached for a year) and `/*` for the page, which answers every unknown path as
 * before (except a missing script or style: 404) but is checked again on each load (`no-cache`, with an ETag from its own hash). A new
 * release therefore shows at once: its page links to new chunk names, which no cache holds yet,
 * and the service worker (sw.ts) fetches the page from the network first.
 *
 * `null` outside a compiled build (development, `bun run`), where Bun serves its HTML bundle
 * itself: in development under `/_bun/…` without caching, with `bun run` in production with the
 * same year-long header as here. Bun's HTML bundle takes no headers and its own chunk routes win
 * over ours, so in a compiled build the bundle is not registered at all.
 */
export function bundledAppRoutes(files: readonly Blob[] = Bun.embeddedFiles): ({ "/*": Handler } & Record<string, Handler>) | null {
  const routes: Record<string, Handler> = {};
  let page: { file: Blob; etag: string } | undefined;
  for (const file of files as Named[]) {
    const name = file.name ?? "";
    const hash = PAGE_NAME.exec(name)?.[1];
    if (hash) page = { file, etag: `"${hash}"` };
    else if (CHUNK_NAME.test(name)) {
      routes[`/${name}`] = () =>
        new Response(file, {
          headers: { "Content-Type": file.type, "Cache-Control": IMMUTABLE, "X-Content-Type-Options": "nosniff" },
        });
    }
  }
  if (!page) return null;
  const { file, etag } = page;
  const answer: Handler = (req) => {
    // A script or style that is not there (a page kept from an older version, asking for the
    // names it knew) is a 404, not the page: as a script, the page is refused by the browser as
    // corrupted content (Firefox: NS_ERROR_CORRUPTED_CONTENT), and a service worker would keep it
    // in place of the file.
    if (/\.(?:m?js|css|map)$/.test(new URL(req.url).pathname)) {
      return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain;charset=utf-8", "Cache-Control": "no-store" } });
    }
    const headers = { ETag: etag, "Cache-Control": REVALIDATE };
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(file, { headers: { ...headers, "Content-Type": file.type } });
  };
  return { ...routes, "/*": answer };
}
