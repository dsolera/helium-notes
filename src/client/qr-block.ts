/**
 * Draws ```qr blocks (Requirements: 57, shared/qr-block.ts) in view mode, in place of their code
 * block: the code, a tap opening it full screen (zoom.ts), then its caption and what it holds,
 * with a Copy button. Without the drawing code (offline, never loaded), the block stays code.
 */
import { t } from "../shared/i18n";
import { isQrFence, parseQrBlock, qrLink, qrProblemText } from "../shared/qr-block";
import { copyButton } from "./code-copy";
import { h } from "./dom";
import { qrCode } from "./qr";
import { zoomableDiagram } from "./zoom";

/** Its least size full screen at 100%, in CSS pixels: a whole number of them for each module, so edges are sharp. */
const FULL_SIZE = 480;
/** In the note, each module takes at least this many pixels while the column allows: a code holding much is drawn larger than 15rem (styles.css), or it could not be read. */
const MODULE_MIN = 3;

export function drawQrCodes(root: HTMLElement): void {
  for (const code of root.querySelectorAll<HTMLElement>("pre > code")) {
    // The whole opening line (markdown.ts): the class keeps only its first word.
    const info = code.dataset.info ?? "";
    if (isQrFence(info)) void draw(code, info);
  }
}

async function draw(code: HTMLElement, info: string): Promise<void> {
  const pre = code.parentElement!;
  // The block with its Copy button (code-copy.ts), when it has one.
  const block = pre.parentElement?.classList.contains("code-block") ? pre.parentElement : pre;
  const qr = parseQrBlock(info, code.textContent ?? "");
  if ("problem" in qr) {
    block.after(h("p", { class: "diagram-error error" }, t("qr.notDrawn", { error: qrProblemText(qr) })));
    return;
  }
  const name = qr.caption ? t("qr.named", { caption: qr.caption }) : t("qr.name");
  let svg: SVGSVGElement;
  try {
    svg = await qrCode(qr.content, name);
  } catch {
    return; // Offline, and not kept by the service worker.
  }
  if (!block.parentNode) return;
  const modules = svg.viewBox.baseVal.width;
  svg.style.width = `${Math.ceil(FULL_SIZE / modules) * modules}px`;
  const picture = h("div", { class: "qr-code" }, svg);
  picture.style.minWidth = `min(100%, ${MODULE_MIN * modules}px)`;
  const figure = h("figure", { class: "qr-block" }, picture);
  // The fence's line, so a link to it and the place kept when editing still find it.
  if (code.dataset.line) figure.dataset.line = code.dataset.line;
  if (qr.caption || qr.showText) {
    const link = qrLink(qr.content);
    figure.append(
      h(
        "figcaption",
        {},
        qr.caption && h("p", { class: "qr-caption" }, qr.caption),
        qr.showText &&
          h(
            "div",
            { class: "qr-text" },
            link ? h("a", { href: link }, qr.content) : h("span", {}, qr.content),
            copyButton(() => qr.content, t("history.copy")),
          ),
      ),
    );
  }
  block.replaceWith(figure);
  zoomableDiagram(picture, { button: t("qr.zoom"), viewer: name });
}
