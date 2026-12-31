/** What is drawn into a rendered note once it is on the page, its widgets apart (widget-view.ts). */
import { addCopyButtons } from "./code-copy";
import { drawDiagramsWhenOn } from "./diagram-switch";
import { externalImages } from "./external-images";
import { drawIcons } from "./icon-draw";
import { renderMathWhenOn } from "./math-switch";
import { drawQrCodes } from "./qr-block";
import { playableVideos } from "./video-embeds";
import { zoomableImages } from "./zoom";

/** Copy buttons, images of other sites, zoomable images, videos, math, icons, coloured code, diagrams and QR codes under `root`. */
export function decorateNote(root: HTMLElement): void {
  addCopyButtons(root);
  externalImages(root);
  zoomableImages(root);
  playableVideos(root);
  renderMathWhenOn(root);
  drawIcons(root);
  if (!root.querySelector("pre > code[class*='language-']")) return;
  import("./code-highlight").then(
    (m) => m.highlightCodeBlocks(root),
    () => {}, // Offline, not kept by the service worker: code stays plain.
  );
  drawDiagramsWhenOn(root);
  drawQrCodes(root);
}
