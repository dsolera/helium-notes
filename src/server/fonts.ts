// The bundled fonts (Requirements: 53), each in four styles, served as separate files rather than
// inlined into the CSS bundle, so the browser downloads only the font in use, only the styles a
// page uses, and caches each one. `type: "file"` embeds them in the compiled executable. See
// docs/decisions.md, "Font: Monaspace Argon everywhere…", "A choice of Monaspace fonts" and "Fonts
// from outside Monaspace".
import fantasqueBold from "../client/fonts/FantasqueSansMono-Bold.woff2" with { type: "file" };
import fantasqueBoldItalic from "../client/fonts/FantasqueSansMono-BoldItalic.woff2" with { type: "file" };
import fantasqueItalic from "../client/fonts/FantasqueSansMono-Italic.woff2" with { type: "file" };
import fantasqueRegular from "../client/fonts/FantasqueSansMono-Regular.woff2" with { type: "file" };
import mapleItalic from "../client/fonts/MapleMono-Italic.woff2" with { type: "file" };
import mapleRegular from "../client/fonts/MapleMono-Regular.woff2" with { type: "file" };
import mapleSemiBold from "../client/fonts/MapleMono-SemiBold.woff2" with { type: "file" };
import mapleSemiBoldItalic from "../client/fonts/MapleMono-SemiBoldItalic.woff2" with { type: "file" };
import argonItalic from "../client/fonts/MonaspaceArgon-Italic.woff2" with { type: "file" };
import argonRegular from "../client/fonts/MonaspaceArgon-Regular.woff2" with { type: "file" };
import argonSemiBold from "../client/fonts/MonaspaceArgon-SemiBold.woff2" with { type: "file" };
import argonSemiBoldItalic from "../client/fonts/MonaspaceArgon-SemiBoldItalic.woff2" with { type: "file" };
import neonItalic from "../client/fonts/MonaspaceNeon-Italic.woff2" with { type: "file" };
import neonRegular from "../client/fonts/MonaspaceNeon-Regular.woff2" with { type: "file" };
import neonSemiBold from "../client/fonts/MonaspaceNeon-SemiBold.woff2" with { type: "file" };
import neonSemiBoldItalic from "../client/fonts/MonaspaceNeon-SemiBoldItalic.woff2" with { type: "file" };

const FONTS: Record<string, string> = {
  "MonaspaceArgon-Regular.woff2": argonRegular,
  "MonaspaceArgon-Italic.woff2": argonItalic,
  "MonaspaceArgon-SemiBold.woff2": argonSemiBold,
  "MonaspaceArgon-SemiBoldItalic.woff2": argonSemiBoldItalic,
  "MonaspaceNeon-Regular.woff2": neonRegular,
  "MonaspaceNeon-Italic.woff2": neonItalic,
  "MonaspaceNeon-SemiBold.woff2": neonSemiBold,
  "MonaspaceNeon-SemiBoldItalic.woff2": neonSemiBoldItalic,
  "FantasqueSansMono-Bold.woff2": fantasqueBold,
  "FantasqueSansMono-BoldItalic.woff2": fantasqueBoldItalic,
  "FantasqueSansMono-Italic.woff2": fantasqueItalic,
  "FantasqueSansMono-Regular.woff2": fantasqueRegular,
  "MapleMono-Italic.woff2": mapleItalic,
  "MapleMono-Regular.woff2": mapleRegular,
  "MapleMono-SemiBold.woff2": mapleSemiBold,
  "MapleMono-SemiBoldItalic.woff2": mapleSemiBoldItalic,
};

/**
 * The default font's addresses, kept by the service worker at install so the app opens offline in
 * its own font. Another font in use is kept when first loaded, and carried into each new version's
 * cache (sw.ts), so a device does not keep them all.
 */
export const FONT_PATHS = Object.keys(FONTS)
  .filter((name) => name.startsWith("MonaspaceArgon-"))
  .map((name) => `/fonts/${name}`);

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
