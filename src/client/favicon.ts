/**
 * The due dot on the tab's icon (Requirements: 21), so it shows in pinned tabs too: the app icon
 * (`/api/icon`, the user's own or the default) drawn on a canvas with a dot in its top right
 * corner, cut out of the icon so it stands apart from it, set as the page's icon. Without a dot,
 * the icon links go back to the server's icon (index.html).
 */

export type Dot = "overdue" | "today" | null;

/**
 * The dot's colours: styles.css's --due-dot-overdue and --due-dot-today, the menu button's dot's
 * too, so the two always match. Fixed, not the theme's: the tab strip follows the browser's theme,
 * not Helium Notes'. These are their values, used if the stylesheet cannot be read.
 */
const COLOURS = { overdue: "#d23f31", today: "#e08a1e" } as const;

function dotColour(dot: "overdue" | "today"): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--due-dot-${dot}`).trim() || COLOURS[dot];
}

const SIZE = 64;

/** The icon, loaded once per page: an image the canvas can draw. */
let icon: Promise<HTMLImageElement | null> | null = null;

/**
 * An SVG without its own width and height has no size of its own, and Firefox then draws
 * nothing on a canvas: it is given one.
 */
export function sizedSvg(svg: string, size = SIZE): string {
  return svg.replace(/<svg\b([^>]*)>/i, (tag, attrs: string) =>
    /\swidth\s*=/.test(attrs) && /\sheight\s*=/.test(attrs) ? tag : `<svg width="${size}" height="${size}"${attrs.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/g, "")}>`,
  );
}

function loadIcon(): Promise<HTMLImageElement | null> {
  icon ??= (async () => {
    try {
      const res = await fetch("/api/icon", { credentials: "same-origin" });
      if (!res.ok) return null;
      const blob = res.headers.get("Content-Type")?.includes("svg")
        ? new Blob([sizedSvg(await res.text())], { type: "image/svg+xml" })
        : await res.blob();
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } catch {
      icon = null; // Offline: tried again next time.
      return null;
    }
  })();
  return icon;
}

/** The icon links index.html added, with the address each had. */
function iconLinks(): HTMLLinkElement[] {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')];
  for (const l of links) l.dataset.server ??= l.getAttribute("href") ?? "";
  return links;
}

let shown: Dot = null;
let asked: Dot = null;

/** Puts the dot on the tab's icon, in the colour of `dot`, or takes it away (null). */
export async function setFaviconDot(dot: Dot): Promise<void> {
  asked = dot;
  if (dot === shown) return;
  if (!dot) {
    for (const l of iconLinks()) l.href = l.dataset.server!;
    shown = null;
    return;
  }
  const img = await loadIcon();
  if (!img || asked !== dot) return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext("2d");
  if (!g) return;
  g.drawImage(img, 0, 0, SIZE, SIZE);
  // In the corner, just clear of the default icon's "e".
  const [x, y, r] = [SIZE * 0.82, SIZE * 0.18, SIZE * 0.16];
  // A ring cut out of the icon around the dot, then the dot.
  g.globalCompositeOperation = "destination-out";
  g.beginPath();
  g.arc(x, y, r + SIZE * 0.05, 0, Math.PI * 2);
  g.fill();
  g.globalCompositeOperation = "source-over";
  g.fillStyle = dotColour(dot);
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  const url = canvas.toDataURL("image/png");
  for (const l of iconLinks()) l.href = url;
  shown = dot;
}
