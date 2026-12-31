/**
 * Images of other sites in a note (Requirements: 69): loaded as the note is opened (`show`), or
 * only once one is tapped (`tap`), by `external-images` in config.yaml, always `tap` in a demo.
 * The renderer never gives such an image its source (markdown.ts, `data-external`), so nothing is asked
 * of its site before this decides: until the setting is known, it waits.
 *
 * The setting comes with the journal's answer (journal.ts) and is kept on this device, so a note
 * drawn before the server answers, or offline, follows the last one known.
 */
import { t } from "../shared/i18n";
import type { ExternalImages } from "../shared/config-options";
import { h } from "./dom";
import { zoomableImages } from "./zoom";

const KEY = "helium:external-images";

const valid = (value: unknown): ExternalImages | null => (value === "show" || value === "tap" ? value : null);

let known: ExternalImages | null = (() => {
  try {
    return valid(localStorage.getItem(KEY));
  } catch {
    return null;
  }
})();
const waiting: (() => void)[] = [];

/** Keeps the server's answer; anything else keeps the one known. */
export function setExternalImages(value: unknown): void {
  const now = valid(value);
  if (!now) return;
  known = now;
  try {
    localStorage.setItem(KEY, now);
  } catch {
    // Storage unavailable: asked again by the next page.
  }
  for (const run of waiting.splice(0)) run();
}

/** The setting, null until the server has answered once on this device. */
export const knownExternalImages = (): ExternalImages | null => known;

/** Addresses loaded by a tap, until the app is reloaded: a note drawn again keeps its images. */
const tapped = new Set<string>();

const IMAGE_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m4 17 5-4 3.5 3 3-2.5 5 4"/></svg>';

/** The image each box stands for. */
const boxed = new WeakMap<Element, HTMLImageElement>();

/** Loads the images of other sites under `root`, or puts a box to tap in their place. `zoom`: whether the page's images open full screen. */
export function externalImages(root: HTMLElement, zoom = true): void {
  const images = [...root.querySelectorAll<HTMLImageElement>("img[data-external]")];
  if (!images.length) return;
  if (!known) {
    waiting.push(() => {
      externalImages(root, zoom);
      if (zoom) zoomableImages(root);
    });
    return;
  }
  for (const img of images) {
    const url = new URL(img.dataset.external!, location.href);
    // This server's own address, written in full, is no other site.
    if (known === "show" || url.origin === location.origin || tapped.has(url.href)) load(img);
    else {
      const alone = aloneOnLine(img);
      const button = box(img, url, zoom);
      button.classList.toggle("alone", alone);
      img.replaceWith(button);
    }
  }
}

/** Whether an image has a line of a paragraph to itself (its link, if it is in one): its box is then as wide as a video's card. */
function aloneOnLine(img: HTMLElement): boolean {
  const el = img.parentElement?.tagName === "A" && img.parentElement.childNodes.length === 1 ? img.parentElement : img;
  if (el.parentElement?.tagName !== "P" || el.closest("li, td, th")) return false;
  const clear = (side: "previousSibling" | "nextSibling") => {
    for (let node = el[side]; node && node.nodeName !== "BR"; node = node[side]) if (node.nodeType !== Node.TEXT_NODE || node.textContent?.trim()) return false;
    return true;
  };
  return clear("previousSibling") && clear("nextSibling");
}

function load(img: HTMLImageElement): void {
  img.src = img.dataset.external!;
  delete img.dataset.external;
}

function box(img: HTMLImageElement, url: URL, zoom: boolean): HTMLElement {
  const icon = h("span", { class: "external-image-icon" });
  icon.innerHTML = IMAGE_ICON;
  const button = h(
    "button",
    { type: "button", class: "external-image", title: t("externalImages.load") },
    icon,
    h("span", { class: "external-image-text" }, img.alt || t("zoom.imageName")),
    h("span", { class: "external-image-site" }, url.host),
  );
  boxed.set(button, img);
  button.addEventListener("click", (event) => {
    // In a link, the tap loads the image; the next one follows the link.
    event.preventDefault();
    event.stopPropagation();
    loadAll(button, zoom);
  });
  return button;
}

/** One tap loads all of the note's, those of notes shown in it included. */
function loadAll(button: HTMLElement, zoom: boolean): void {
  const article = button.closest<HTMLElement>("article") ?? button.parentElement!;
  for (const other of article.querySelectorAll(".external-image")) {
    const img = boxed.get(other);
    if (!img) continue;
    tapped.add(new URL(img.dataset.external!, location.href).href);
    load(img);
    other.replaceWith(img);
  }
  if (zoom) zoomableImages(article);
}
