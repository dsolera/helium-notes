/**
 * Banners: the messages above a page's content, all with one look (styles.css, `.banner`): an icon
 * saying what kind it is, the text, and its buttons, beside a short text or under a long one. For
 * what must be read or decided (a conflict, edits to restore, an error) and for the state of the
 * whole app (offline, a demo); what just happened is a toast instead (toast.ts).
 */
import { h } from "./dom";

export type BannerKind = "notice" | "error" | "offline" | "demo";

const svg = (paths: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const ICONS: Record<BannerKind, string> = {
  notice: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11.5V16M12 8v.01"/>'),
  error: svg('<path d="M10.3 4.5 2.9 17.3A2 2 0 0 0 4.6 20.3h14.8a2 2 0 0 0 1.7-3L13.7 4.5a2 2 0 0 0-3.4 0zM12 9.5v4M12 16.8v.01"/>'),
  // A cloud, crossed out.
  offline: svg('<path d="M3 3l18 18M6 7.2A6.5 6.5 0 0 0 9 19h8.5c.4 0 .8-.1 1.2-.2M21.3 16.6A4.5 4.5 0 0 0 17.5 10h-1.7A6.5 6.5 0 0 0 10 5.6"/>'),
  // A laboratory flask.
  demo: svg('<path d="M8.5 3h7M10 3v6.5L4.8 18a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9.5V3M7.3 14.5h9.4"/>'),
};

export interface BannerOptions {
  /** Its buttons, in order; `false` ones are left out. */
  actions?: (HTMLButtonElement | false)[];
  /** `alert` for an error, else `status`; `note` for what is always there. */
  role?: "alert" | "status" | "note";
  /** Its tooltip. */
  title?: string;
}

/** A banner; `content` is its text, or elements when it holds more than one paragraph. */
export function messageBanner(kind: BannerKind, content: string | HTMLElement[], options: BannerOptions = {}): HTMLElement {
  const icon = h("span", { class: "banner-icon", "aria-hidden": "true" });
  icon.innerHTML = ICONS[kind];
  const actions = (options.actions ?? []).filter((a) => a !== false);
  return h(
    "div",
    { class: `banner banner-${kind}`, role: options.role ?? (kind === "error" ? "alert" : "status"), title: options.title },
    icon,
    h(
      "div",
      { class: "banner-body" },
      h("div", { class: "banner-text" }, ...(typeof content === "string" ? [h("p", {}, content)] : content)),
      actions.length > 0 && h("div", { class: "banner-actions" }, ...actions),
    ),
  );
}
