// Monaspace Argon, served as separate files rather than inlined into the CSS bundle, so the browser
// downloads only the styles a page uses and caches each one. `type: "file"` embeds them in the
// compiled executable. See docs/decisions.md.
import italic from "../client/fonts/MonaspaceArgon-Italic.woff2" with { type: "file" };
import regular from "../client/fonts/MonaspaceArgon-Regular.woff2" with { type: "file" };
import semiBold from "../client/fonts/MonaspaceArgon-SemiBold.woff2" with { type: "file" };
import semiBoldItalic from "../client/fonts/MonaspaceArgon-SemiBoldItalic.woff2" with { type: "file" };

const FONTS: Record<string, string> = {
  "MonaspaceArgon-Regular.woff2": regular,
  "MonaspaceArgon-Italic.woff2": italic,
  "MonaspaceArgon-SemiBold.woff2": semiBold,
  "MonaspaceArgon-SemiBoldItalic.woff2": semiBoldItalic,
};

/** The fonts' addresses, kept by the service worker so the app opens offline in its own font. */
export const FONT_PATHS = Object.keys(FONTS).map((name) => `/fonts/${name}`);

/** Font file names are not versioned, so they are cached for a week rather than forever. */
const CACHE_CONTROL = "public, max-age=604800";

/**
 * Routes for Bun.serve: `/fonts/<file>.woff2`, and 404 for any other path under /fonts/ (instead
 * of the client app, which answers every unknown path). Public: the login page needs them too.
 */
export const fontRoutes = {
  ...Object.fromEntries(
    Object.entries(FONTS).map(([name, path]) => [
      `/fonts/${name}`,
      () =>
        new Response(Bun.file(path), {
          headers: { "Content-Type": "font/woff2", "Cache-Control": CACHE_CONTROL },
        }),
    ]),
  ),
  "/fonts/*": () => new Response("Not found", { status: 404 }),
};
