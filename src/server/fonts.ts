// The bundled fonts (Requirements: 53), each in four styles, served as separate files rather than
// inlined into the CSS bundle, so the browser downloads only the font in use, only the styles a
// page uses, and caches each one. `type: "file"` embeds them in the compiled executable. See
// docs/decisions.md, "Font: Monaspace Argon everywhere…" and "A choice of Monaspace fonts".
import argonItalic from "../client/fonts/MonaspaceArgon-Italic.woff2" with { type: "file" };
import argonRegular from "../client/fonts/MonaspaceArgon-Regular.woff2" with { type: "file" };
import argonSemiBold from "../client/fonts/MonaspaceArgon-SemiBold.woff2" with { type: "file" };
import argonSemiBoldItalic from "../client/fonts/MonaspaceArgon-SemiBoldItalic.woff2" with { type: "file" };
import kryptonItalic from "../client/fonts/MonaspaceKrypton-Italic.woff2" with { type: "file" };
import kryptonRegular from "../client/fonts/MonaspaceKrypton-Regular.woff2" with { type: "file" };
import kryptonSemiBold from "../client/fonts/MonaspaceKrypton-SemiBold.woff2" with { type: "file" };
import kryptonSemiBoldItalic from "../client/fonts/MonaspaceKrypton-SemiBoldItalic.woff2" with { type: "file" };
import neonItalic from "../client/fonts/MonaspaceNeon-Italic.woff2" with { type: "file" };
import neonRegular from "../client/fonts/MonaspaceNeon-Regular.woff2" with { type: "file" };
import neonSemiBold from "../client/fonts/MonaspaceNeon-SemiBold.woff2" with { type: "file" };
import neonSemiBoldItalic from "../client/fonts/MonaspaceNeon-SemiBoldItalic.woff2" with { type: "file" };
import xenonItalic from "../client/fonts/MonaspaceXenon-Italic.woff2" with { type: "file" };
import xenonRegular from "../client/fonts/MonaspaceXenon-Regular.woff2" with { type: "file" };
import xenonSemiBold from "../client/fonts/MonaspaceXenon-SemiBold.woff2" with { type: "file" };
import xenonSemiBoldItalic from "../client/fonts/MonaspaceXenon-SemiBoldItalic.woff2" with { type: "file" };

const FONTS: Record<string, string> = {
  "MonaspaceArgon-Regular.woff2": argonRegular,
  "MonaspaceArgon-Italic.woff2": argonItalic,
  "MonaspaceArgon-SemiBold.woff2": argonSemiBold,
  "MonaspaceArgon-SemiBoldItalic.woff2": argonSemiBoldItalic,
  "MonaspaceNeon-Regular.woff2": neonRegular,
  "MonaspaceNeon-Italic.woff2": neonItalic,
  "MonaspaceNeon-SemiBold.woff2": neonSemiBold,
  "MonaspaceNeon-SemiBoldItalic.woff2": neonSemiBoldItalic,
  "MonaspaceXenon-Regular.woff2": xenonRegular,
  "MonaspaceXenon-Italic.woff2": xenonItalic,
  "MonaspaceXenon-SemiBold.woff2": xenonSemiBold,
  "MonaspaceXenon-SemiBoldItalic.woff2": xenonSemiBoldItalic,
  "MonaspaceKrypton-Regular.woff2": kryptonRegular,
  "MonaspaceKrypton-Italic.woff2": kryptonItalic,
  "MonaspaceKrypton-SemiBold.woff2": kryptonSemiBold,
  "MonaspaceKrypton-SemiBoldItalic.woff2": kryptonSemiBoldItalic,
};

/**
 * The default font's addresses, kept by the service worker at install so the app opens offline in
 * its own font. Another font in use is kept when first loaded, and carried into each new version's
 * cache (sw.ts), so a device does not keep all four.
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
