/**
 * Draws the icons of a note shown in view mode (Requirements: 51): each `span.note-icon` the renderer
 * left (markdown.ts) gets its icon's SVG, from Font Awesome Free's sets (shared/icons.ts), each
 * loaded the first time a note uses it and kept by the service worker from then on. An unknown
 * name, or a set that cannot be loaded (offline before its first use), shows the text as written,
 * underlined, with the reason on hover.
 */
import { t } from "../shared/i18n";
import { iconPrefix, iconProblem, iconSet, iconSvg, iconText } from "../shared/icons";

export function drawIcons(root: HTMLElement): void {
  const byPrefix = new Map<string, HTMLElement[]>();
  for (const span of root.querySelectorAll<HTMLElement>("span.note-icon[data-icon]")) {
    const prefix = iconPrefix(span.hasAttribute("data-outline"));
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), span]);
  }
  for (const [prefix, spans] of byPrefix) {
    iconSet(prefix).then(
      (set) => {
        for (const span of spans) {
          const name = span.dataset.icon!;
          const svg = iconSvg(set, name);
          if (svg) {
            // Safe: the bundled set's markup, found by a name the parser allowed (icons.ts).
            span.innerHTML = svg;
            span.classList.add("icon-drawn");
          } else {
            asText(span);
            void iconProblem({ text: span.textContent!, prefix, name }).then((problem) => {
              if (problem) span.title = problem;
            });
          }
        }
      },
      () => {
        for (const span of spans) {
          asText(span);
          span.title = t("icons.notLoaded");
        }
      },
    );
  }
}

/** The icon as written, read as text rather than as an image. */
function asText(span: HTMLElement): void {
  span.textContent = iconText(span.dataset.icon!, span.hasAttribute("data-outline"));
  span.classList.add("icon-unknown");
  span.removeAttribute("role");
  span.removeAttribute("aria-label");
}
