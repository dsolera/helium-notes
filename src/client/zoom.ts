/**
 * Images and diagrams in view mode: never wider than the column (shrunk, never enlarged), and
 * opened full screen, to zoom and pan, by a tap on them or on the Zoom button in their corner (shown
 * while one is shrunk). The viewer is a modal dialog filling the screen: one finger or the mouse
 * pans, two fingers pinch, the wheel zooms at the pointer, a double tap or click switches between
 * fitted and 100%, the buttons along the bottom zoom out, switch and zoom in, and × in the top
 * corner closes it (as Escape does). Keys: + and − zoom, 0 fits, 1 shows at 100%, the arrows pan.
 *
 * It shows a copy: of the image (its file, at its full resolution), or of the diagram's SVG as
 * diagrams.ts drew it (sanitized there, nothing drawn here), taken again when the diagram is
 * redrawn in another theme. Sizes are set as widths and heights, not a CSS scale, so both stay
 * sharp at any zoom.
 */
import { formatNumber } from "../shared/format";
import { t } from "../shared/i18n";
import { h } from "./dom";
import { icon } from "./header";

const EXPAND_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/></svg>';
const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const MINUS_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>';
const PLUS_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"/></svg>';

/** The largest zoom, as a share of the image's or diagram's own size. */
const MAX_SCALE = 4;
/** Each step of the buttons and keys. */
const STEP = 1.5;
/** Room kept around the picture when fitted. */
const MARGIN = 16;
/** A second tap within this time and distance is a double tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 24;
/** A pointer that moved more than this is a drag, not a tap. */
const TAP_SLOP = 8;

/** Where the picture's edge goes along one side: centred when it is narrower than the screen, otherwise never leaving a gap at either end. */
export function clampOffset(offset: number, size: number, screen: number): number {
  return size <= screen ? (screen - size) / 2 : Math.min(0, Math.max(screen - size, offset));
}

/** The picture's edge after zooming from `from` to `to`, so that the point at `at` on the screen stays where it is. */
export function zoomOffset(offset: number, at: number, from: number, to: number): number {
  return at - ((at - offset) * to) / from;
}

/** The scale fitting `width` by `height` into the screen, less the margin, never above its own size. */
export function fitScale(width: number, height: number, screenWidth: number, screenHeight: number): number {
  return Math.min(1, (screenWidth - 2 * MARGIN) / width, (screenHeight - 2 * MARGIN) / height);
}

/** What a double tap or the % button switches to: from fitted to 100% (200% for a picture that fits at 100%), otherwise back to fitted. */
export function toggledScale(fitted: boolean, fit: number): number {
  return fitted ? (fit < 1 ? 1 : Math.min(MAX_SCALE, 2)) : fit;
}

/** What can be zoomed: an image in a note, or a diagram (diagrams.ts). */
type Zoomable = HTMLImageElement | HTMLElement;

/** Its own size, in CSS pixels: an image's file, a diagram as Mermaid drew it. */
function ownSize(el: Zoomable): { width: number; height: number } | null {
  if (el instanceof HTMLImageElement) return el.naturalWidth ? { width: el.naturalWidth, height: el.naturalHeight } : null;
  const svg = el.querySelector("svg");
  const box = svg?.viewBox.baseVal;
  const width = parseFloat(svg?.style.width ?? "") || box?.width || 0;
  if (!svg || !width || !box?.width) return null;
  return { width, height: (width * box.height) / box.width };
}

/** The element shown in the note: the image, or the diagram's SVG. */
function shown(el: Zoomable): Element | null {
  return el instanceof HTMLImageElement ? el : el.querySelector(":scope > svg");
}

/** Shows the Zoom button while the picture is drawn smaller than its own size (made on first use: tests have no DOM). */
let observer: ResizeObserver | null = null;
function checkSize(target: Element): void {
  const holder = target.closest<HTMLElement>(".zoomable");
  if (!holder) return;
  const size = ownSize(target instanceof HTMLImageElement ? target : holder);
  holder.classList.toggle("shrunk", !!size && size.width > target.getBoundingClientRect().width + 1);
}
function watchSize(el: Element): void {
  observer ??= new ResizeObserver((entries) => entries.forEach(({ target }) => checkSize(target)));
  observer.observe(el);
}

function zoomButton(label: string, el: Zoomable): HTMLButtonElement {
  return h("button", { type: "button", class: "zoom-open", title: t("zoom.zoom"), "aria-label": label, onclick: () => openViewer(el) }, icon(EXPAND_ICON));
}

/**
 * Makes a diagram's figure zoomable: its Zoom button, and a tap on it opening the viewer. Called
 * once per figure; its SVG may be replaced later (another theme), the button staying. `names`: its
 * button's and the viewer's, for a picture that is not a diagram (a QR code, qr-block.ts).
 */
export function zoomableDiagram(figure: HTMLElement, names?: { button: string; viewer: string }): void {
  if (figure.classList.contains("zoomable")) return;
  figure.classList.add("zoomable");
  if (names) figure.dataset.zoomName = names.viewer;
  figure.append(zoomButton(names?.button ?? t("zoom.diagram"), figure));
  figure.addEventListener("click", (event) => {
    if (!(event.target as Element).closest(".zoom-open")) openViewer(figure);
  });
  const svg = shown(figure);
  if (svg) watchSize(svg);
}

/** Called when a diagram's SVG was replaced, so its Zoom button follows the new one. */
export function diagramRedrawn(figure: HTMLElement): void {
  const svg = shown(figure);
  if (svg) watchSize(svg);
}

/**
 * Makes each image under `root` zoomable, but one inside a link (the link is what a tap
 * follows): wrapped with its Zoom button, which stays at the image's corner.
 */
export function zoomableImages(root: HTMLElement): void {
  for (const img of root.querySelectorAll<HTMLImageElement>("img")) {
    // One of another site not loaded yet comes here once it is (external-images.ts).
    if (img.closest("a, .zoomable, .map-box") || img.dataset.external) continue;
    const holder = h("span", { class: "zoomable zoomable-image" });
    img.replaceWith(holder);
    holder.append(img, zoomButton(t("zoom.image"), img));
    img.addEventListener("click", () => openViewer(img));
    watchSize(img);
    // A lazy image's own size is known once loaded, when its box may not change (a width given).
    if (!img.complete) img.addEventListener("load", () => checkSize(img), { once: true });
    else capImage(img);
  }
}

/** The most of the window's height an image in a note takes. */
export const IMAGE_MAX_VH = 75;

/**
 * An image's `max-width`, from its own size: the column, its own width (not for SVG files, which
 * stay sharp at any size), and the width at which it is 75% of the window's height, so a tall
 * image is shrunk whole, keeping its shape (a `max-height` alone would squash one given a width).
 */
export function imageMaxWidth(width: number, height: number, svg: boolean): string {
  const caps = ["100%"];
  if (!svg) caps.push(`${width}px`);
  if (height > 0) caps.push(`${+((IMAGE_MAX_VH * width) / height).toFixed(4)}vh`);
  return caps.length === 1 ? "" : `min(${caps.join(", ")})`;
}

/**
 * Images in rendered Markdown (notes, their history, offline copies) are never drawn larger than
 * their own size, 100%: one CSS pixel for each of the file's pixels. styles.css shrinks them to
 * the column; a width written in the note (`![[photo.png|300]]`, `300x200`) may shrink one more,
 * but no longer enlarges a smaller image, which only blurs it. Nor are they taller than 75% of the
 * window (imageMaxWidth). Set when each loads (its size is known only then), from one listener for
 * the whole app. Not a map's (map-view.ts), which are pieces placed side by side. SVG files may be enlarged: they stay sharp at any size, and many have no size of
 * their own.
 */
export function keepImagesAtOwnSize(): void {
  document.addEventListener(
    "load",
    (event) => {
      const img = event.target;
      if (img instanceof HTMLImageElement && img.closest(".markdown") && !img.closest(".map-box")) capImage(img);
    },
    true,
  );
}

/**
 * Sets a loaded image's max-width (imageMaxWidth), and its Zoom holder's too: the holder is as
 * wide as the image would be without a max-width in % (a width written in the note), so it would
 * stay wider than a tall image narrowed to the window's height, its Zoom button away from it.
 */
function capImage(img: HTMLImageElement): void {
  if (!img.naturalWidth) return;
  const max = imageMaxWidth(img.naturalWidth, img.naturalHeight, /\.svgz?(?:$|[?#&])/i.test(decodeURIComponent(img.src)));
  img.style.maxWidth = max;
  const holder = img.parentElement;
  if (holder?.classList.contains("zoomable-image")) holder.style.maxWidth = max;
}

/** Opens the viewer on an image or a diagram. */
export function openViewer(el: Zoomable): void {
  if (document.querySelector(".zoom-dialog")) return;
  const isImage = el instanceof HTMLImageElement;
  const content = h("div", { class: "zoom-content" });
  const stage = h("div", { class: "zoom-stage" }, content);
  const percent = h("button", { type: "button", class: "zoom-level", title: t("zoom.fitOr100") }, "");
  const button = (label: string, svg: string, onclick: () => void) =>
    h("button", { type: "button", class: "zoom-button", title: label, "aria-label": label, onclick }, icon(svg));
  const close = h("button", { type: "button", class: "zoom-button zoom-close", title: t("dialog.close"), "aria-label": t("dialog.close") }, icon(CLOSE_ICON));
  const dialog = h(
    "dialog",
    { class: "zoom-dialog", "aria-label": isImage ? el.alt || t("zoom.imageName") : (el.dataset.zoomName ?? t("zoom.diagramName")), tabindex: "-1" },
    stage,
    close,
    h("div", { class: "zoom-bar" }, button(t("zoom.out"), MINUS_ICON, () => zoomBy(1 / STEP)), percent, button(t("zoom.in"), PLUS_ICON, () => zoomBy(STEP))),
  );

  let width = 0;
  let height = 0;
  let scale = 1;
  let x = 0;
  let y = 0;
  /** Whether it is at the fitted size, kept so when the screen turns. */
  let fitted = true;
  let picture: HTMLElement | SVGSVGElement | null = null;

  const fitNow = () => {
    const r = stage.getBoundingClientRect();
    return fitScale(width, height, r.width, r.height);
  };

  /** Keeps the picture on screen: centred along a side it does not fill, its edges never inside the screen along one it does. */
  const clamp = () => {
    const r = stage.getBoundingClientRect();
    x = clampOffset(x, width * scale, r.width);
    y = clampOffset(y, height * scale, r.height);
  };

  const draw = () => {
    clamp();
    if (picture) {
      picture.style.width = `${width * scale}px`;
      picture.style.height = `${height * scale}px`;
    }
    content.style.transform = `translate(${x}px, ${y}px)`;
    percent.textContent = `${formatNumber(Math.round(scale * 100))}%`;
    percent.setAttribute("aria-label", fitted ? t("zoom.levelFitted", { percent: Math.round(scale * 100) }) : t("zoom.level", { percent: Math.round(scale * 100) }));
  };

  /** Zooms to `next`, keeping the point at (`px`, `py`) on the stage where it is (the centre by default). */
  const zoomTo = (next: number, px?: number, py?: number) => {
    const r = stage.getBoundingClientRect();
    const cx = px ?? r.width / 2;
    const cy = py ?? r.height / 2;
    const s = Math.min(MAX_SCALE, Math.max(fitNow(), next));
    x = zoomOffset(x, cx, scale, s);
    y = zoomOffset(y, cy, scale, s);
    scale = s;
    fitted = Math.abs(s - fitNow()) < 0.001;
    draw();
  };
  const zoomBy = (factor: number, px?: number, py?: number) => zoomTo(scale * factor, px, py);
  const fit = () => zoomTo(fitNow());
  const toggle = (px?: number, py?: number) => zoomTo(toggledScale(fitted, fitNow()), px, py);
  percent.addEventListener("click", () => toggle());

  /** Puts the picture in: the image's file, or a copy of the diagram's SVG as it is now. */
  const take = () => {
    const size = ownSize(el);
    if (!size) return false;
    width = size.width;
    height = size.height;
    if (isImage) {
      const img = h("img", { src: el.currentSrc || el.src, alt: el.alt, draggable: "false" });
      picture = img;
    } else {
      const svg = shown(el)?.cloneNode(true) as SVGSVGElement | undefined;
      if (!svg) return false;
      svg.style.maxWidth = "none";
      picture = svg;
    }
    content.replaceChildren(picture);
    return true;
  };

  // The diagram redrawn in another theme: its new SVG, at the same zoom and place.
  const redrawn = isImage
    ? null
    : new MutationObserver(() => {
        if (take()) draw();
      });
  redrawn?.observe(el, { childList: true });

  const onResize = () => (fitted ? fit() : zoomTo(scale));
  window.addEventListener("resize", onResize);

  // Pointers: one pans, two pinch; a tap twice in a row toggles.
  const pointers = new Map<number, { x: number; y: number }>();
  let moved = 0;
  let lastTap = { at: 0, x: 0, y: 0 };
  const local = (event: PointerEvent) => {
    const r = stage.getBoundingClientRect();
    return { x: event.clientX - r.left, y: event.clientY - r.top };
  };
  const pair = () => {
    const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, local(event));
    if (pointers.size === 1) moved = 0;
    stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", (event) => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const now = local(event);
    if (pointers.size === 1) {
      x += now.x - before.x;
      y += now.y - before.y;
      moved += Math.hypot(now.x - before.x, now.y - before.y);
      pointers.set(event.pointerId, now);
      draw();
      return;
    }
    const was = pair();
    pointers.set(event.pointerId, now);
    const is = pair();
    moved = Infinity;
    x += is.mid.x - was.mid.x;
    y += is.mid.y - was.mid.y;
    if (was.distance > 0) zoomBy(is.distance / was.distance, is.mid.x, is.mid.y);
    else draw();
  });
  const up = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size) return;
    stage.classList.remove("dragging");
    if (event.type !== "pointerup" || moved > TAP_SLOP) return;
    const at = local(event);
    if (event.timeStamp - lastTap.at < DOUBLE_TAP_MS && Math.hypot(at.x - lastTap.x, at.y - lastTap.y) < DOUBLE_TAP_PX) {
      lastTap = { at: 0, x: 0, y: 0 };
      toggle(at.x, at.y);
    } else lastTap = { at: event.timeStamp, ...at };
  };
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1;
      // A trackpad's pinch comes as the wheel with Ctrl, in small steps.
      const speed = event.ctrlKey ? 0.01 : 0.002;
      const at = local(event as unknown as PointerEvent);
      zoomBy(Math.exp(-event.deltaY * lines * speed), at.x, at.y);
    },
    { passive: false },
  );

  dialog.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const pan = stage.getBoundingClientRect().width / 10;
    const keys: Record<string, () => void> = {
      "+": () => zoomBy(STEP),
      "=": () => zoomBy(STEP),
      "-": () => zoomBy(1 / STEP),
      "0": fit,
      "1": () => zoomTo(1),
      ArrowLeft: () => ((x += pan), draw()),
      ArrowRight: () => ((x -= pan), draw()),
      ArrowUp: () => ((y += pan), draw()),
      ArrowDown: () => ((y -= pan), draw()),
    };
    const run = keys[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  });

  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    window.removeEventListener("resize", onResize);
    redrawn?.disconnect();
    dialog.remove();
  });

  if (!take()) return;
  document.body.append(dialog);
  dialog.showModal();
  // The dialog takes the focus, not ×, which would show its ring after a tap; the keys work at once.
  dialog.focus();
  scale = fitNow();
  draw();
}
