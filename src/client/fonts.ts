/**
 * Monaspace Argon, bundled with Markling (SIL Open Font License, see fonts/OFL.txt): one monospace
 * font for the whole interface, so a note looks the same while editing and when rendered. Its
 * ligatures and texture healing are turned on in styles.css (font-feature-settings).
 * See docs/decisions.md.
 *
 * The faces are declared here rather than with @font-face in the CSS: Bun's bundler would inline
 * every font into the stylesheet (render-blocking, all styles downloaded at once). Declared like
 * this, the browser downloads a style only when text uses it, from /fonts/ on Markling itself.
 */
const FAMILY = "Monaspace Argon";

/** Two weights only: Regular for text, SemiBold for everything bold. See docs/decisions.md. */
const FACES: [file: string, weight: string, style: string][] = [
  ["Regular", "400", "normal"],
  ["Italic", "400", "italic"],
  ["SemiBold", "600", "normal"],
  ["SemiBoldItalic", "600", "italic"],
];

export function registerFonts(): void {
  if (!("FontFace" in window)) return;
  for (const [file, weight, style] of FACES) {
    const face = new FontFace(FAMILY, `url("/fonts/MonaspaceArgon-${file}.woff2") format("woff2")`, {
      weight,
      style,
      display: "swap",
    });
    document.fonts.add(face);
  }
}
