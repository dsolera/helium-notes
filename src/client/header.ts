import { h } from "./dom";

const HOME_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg>';
const USER_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/></svg>';

export const EDIT_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
export const DONE_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>';

/** A fixed, trusted SVG icon. Never pass anything that comes from the server or the user. */
export function icon(svg: string): HTMLSpanElement {
  const el = h("span", { class: "icon", "aria-hidden": "true" });
  el.innerHTML = svg;
  return el;
}

export interface HeaderOptions {
  /** The current page's title (later: the open note's title). */
  title: string;
  /** Show Home and the user menu; false on the setup and login screens. */
  signedIn: boolean;
  onLogout: () => void;
  /** Buttons for the current page (such as Edit), shown before Home. */
  actions?: Node[];
}

/**
 * The top bar: the page title on the left, Home and the user menu on the right.
 *
 * The menu is a popover: the browser opens it on tap, and closes it on a tap outside or Escape,
 * without depending on hover.
 */
export function header({ title, signedIn, onLogout, actions = [] }: HeaderOptions): HTMLElement {
  const heading = h("h1", { class: "page-title" }, title);
  if (!signedIn) return h("header", { class: "topbar" }, heading);

  const menu = h(
    "div",
    { id: "user-menu", class: "menu", popover: "auto", role: "menu" },
    menuLink("/settings/sessions", "Sessions"),
    menuLink("/settings/password", "Change password"),
    h("hr", { role: "separator" }),
    h("button", { type: "button", role: "menuitem", onclick: onLogout }, "Log out"),
  );
  // Close the menu once an item is chosen.
  menu.addEventListener("click", (event) => {
    if ((event.target as Element).closest("a, button")) menu.hidePopover();
  });

  return h(
    "header",
    { class: "topbar" },
    heading,
    ...actions,
    h(
      "a",
      {
        href: "/",
        "data-nav": true,
        class: "icon-button",
        "aria-label": "Home",
        title: "Home",
        "aria-current": location.pathname === "/" && "page",
      },
      icon(HOME_ICON),
    ),
    h(
      "button",
      {
        type: "button",
        class: "icon-button",
        popovertarget: "user-menu",
        "aria-haspopup": "menu",
        "aria-label": "User menu",
        title: "User menu",
      },
      icon(USER_ICON),
    ),
    menu,
  );
}

function menuLink(path: string, label: string): HTMLAnchorElement {
  return h(
    "a",
    { href: path, "data-nav": true, role: "menuitem", "aria-current": location.pathname === path && "page" },
    label,
  );
}
