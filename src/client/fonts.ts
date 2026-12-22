/**
 * The bundled fonts (SIL Open Font License: fonts/OFL.txt, OFL-Fantasque.txt, OFL-Maple.txt):
 * Monaspace Argon, the default, and Neon, Fantasque Sans Mono and Maple Mono (Requirements: 53).
 * One is used at a time for the whole interface, so a note looks the same while editing and when
 * rendered: the one chosen in Settings, through --font-mono and data-font (styles.css,
 * appearance.ts). The two Monaspace fonts share their metrics and OpenType features; the others
 * have their own, set in styles.css. See docs/decisions.md.
 *
 * The faces are declared here rather than with @font-face in the CSS: Bun's bundler would inline
 * every font into the stylesheet (render-blocking, all styles downloaded at once). Declared like
 * this, the browser downloads a style only when text uses it, from /fonts/ on Helium Notes itself: only
 * the font in use, though all are declared.
 */
import { FONTS, fontFamily, type FontName } from "../shared/config-options";

/** `sizeAdjust` is in every browser engine, but not yet in TypeScript's types. */
type Descriptors = FontFaceDescriptors & { sizeAdjust?: string };

/**
 * Each font's files, `/fonts/<files>-<style>.woff2`. Fantasque has no SemiBold, so its Bold stands
 * for 600, and it is drawn slightly larger (`scale`), as its letters are small for their size.
 */
const FILES: Record<FontName, { files: string; bold: string; scale?: number }> = {
  argon: { files: "MonaspaceArgon", bold: "SemiBold" },
  neon: { files: "MonaspaceNeon", bold: "SemiBold" },
  fantasque: { files: "FantasqueSansMono", bold: "Bold", scale: 1.06 },
  maple: { files: "MapleMono", bold: "SemiBold" },
};

/**
 * The fonts that lack symbols Argon has (✓, ≈…) take them from it, second in --font-mono under
 * these names, scaled so that its characters (0.62em wide) are exactly as wide as the font's own
 * and columns still line up. Downloaded only when a page shows such a symbol, or a diagram
 * (diagrams.ts loads every font it may need before measuring).
 */
const SYMBOLS: [family: string, scale: number][] = [
  ["Fantasque Symbols", (0.517578125 * 1.06) / 0.62],
  ["Maple Symbols", 0.6 / 0.62],
];

export function registerFonts(): void {
  if (!("FontFace" in window)) return;
  for (const font of FONTS) {
    const { files, bold, scale } = FILES[font];
    declare(fontFamily(font), files, bold, scale);
  }
  for (const [family, scale] of SYMBOLS) declare(family, FILES.argon.files, FILES.argon.bold, scale);
}

/** A family's four faces. Two weights only: Regular for text, 600 for everything bold. See docs/decisions.md. */
function declare(family: string, files: string, bold: string, scale = 1): void {
  const faces = [
    ["Regular", "400", "normal"],
    ["Italic", "400", "italic"],
    [bold, "600", "normal"],
    [`${bold}Italic`, "600", "italic"],
  ] as const;
  for (const [file, weight, style] of faces) {
    const descriptors: Descriptors = { weight, style, display: "swap" };
    if (scale !== 1) descriptors.sizeAdjust = `${(scale * 100).toFixed(4)}%`;
    document.fonts.add(new FontFace(family, `url("/fonts/${files}-${file}.woff2") format("woff2")`, descriptors));
  }
}
