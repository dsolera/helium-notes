/**
 * A Copy button on each code block in view mode: copies the block's text, as written, and shows
 * a tick for a moment. Always visible, since phones have no hover.
 */
import { t } from "../shared/i18n";
import { h } from "./dom";
import { icon } from "./header";

/** Two overlapping pages. */
const COPY_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/></svg>';
const COPIED_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>';

/** How long the tick shows after copying. */
const COPIED_MS = 1500;

/**
 * Copies `text`. The Clipboard API exists only on HTTPS (and localhost); over plain HTTP, as on
 * the LAN, a hidden text area is selected and copied the old way.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Refused (no permission): try the old way.
    }
  }
  const area = h("textarea", { readonly: true, "aria-hidden": "true", class: "copy-buffer" });
  area.value = text;
  document.body.append(area);
  area.select();
  let done = false;
  try {
    done = document.execCommand("copy");
  } catch {
    done = false;
  }
  area.remove();
  return done;
}

/** A Copy button: copies what `text` answers at the click, and shows a tick for a moment. */
export function copyButton(text: () => string, label: string): HTMLButtonElement {
  const button = h("button", { type: "button", class: "code-copy", title: t("tokens.copy"), "aria-label": label }, icon(COPY_ICON));
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", async () => {
    const ok = await copyText(text());
    button.replaceChildren(icon(ok ? COPIED_ICON : COPY_ICON));
    button.setAttribute("aria-label", ok ? t("code.copied") : t("code.failed"));
    button.title = ok ? t("code.copied") : t("code.failed");
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.replaceChildren(icon(COPY_ICON));
      button.setAttribute("aria-label", label);
      button.title = t("tokens.copy");
    }, COPIED_MS);
  });
  return button;
}

/**
 * Wraps each code block (`pre > code`) under `root` with a Copy button in its top-right corner.
 * The wrapper holds the button, so it stays put while a long line scrolls sideways.
 */
export function addCopyButtons(root: HTMLElement): void {
  for (const pre of root.querySelectorAll<HTMLPreElement>("pre")) {
    const code = pre.querySelector(":scope > code");
    if (!code || pre.parentElement?.classList.contains("code-block")) continue;
    // Read at the click: colouring (code-highlight.ts) keeps the text as it is.
    const button = copyButton(() => code.textContent ?? "", t("code.copy"));
    const wrapper = h("div", { class: "code-block" });
    pre.replaceWith(wrapper);
    wrapper.append(pre, button);
  }
}
