/**
 * The bundled fonts (SIL Open Font License, see fonts/OFL.txt): Monaspace Argon, the default, and
 * Neon, Xenon and Krypton (Requirements: 53). One is used at a time for the whole interface, so a
 * note looks the same while editing and when rendered: the one chosen in Settings, through
 * --font-mono and data-font (styles.css, appearance.ts). They share their metrics and features,
 * so the ligatures and texture healing turned on in styles.css work the same in each.
 * See docs/decisions.md.
 *
 * The faces are declared here rather than with @font-face in the CSS: Bun's bundler would inline
 * every font into the stylesheet (render-blocking, all styles downloaded at once). Declared like
 * this, the browser downloads a style only when text uses it, from /fonts/ on Markling itself: only
 * the font in use, though all four are declared.
 */
import { FONTS, fontFamily } from "../shared/config-options";

/** Two weights only: Regular for text, SemiBold for everything bold. See docs/decisions.md. */
const FACES: [file: string, weight: string, style: string][] = [
  ["Regular", "400", "normal"],
  ["Italic", "400", "italic"],
  ["SemiBold", "600", "normal"],
  ["SemiBoldItalic", "600", "italic"],
];

export function registerFonts(): void {
  if (!("FontFace" in window)) return;
  for (const font of FONTS) {
    const family = fontFamily(font);
    for (const [file, weight, style] of FACES) {
      const face = new FontFace(family, `url("/fonts/${family.replace(" ", "")}-${file}.woff2") format("woff2")`, {
        weight,
        style,
        display: "swap",
      });
      document.fonts.add(face);
    }
  }
}
