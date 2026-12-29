import { t } from "../shared/i18n";
import { h } from "./dom";
import { CHEVRON_ICON } from "./fold";
import { api } from "./api";
import { JOURNAL_PAGE, knownTodayPath } from "./journal";
import { noteUrl } from "../shared/links";
import { savedTheme, setTheme, type Theme } from "./theme";
import { showHelpDialog } from "./help";
import { attachmentsMenuItem, dueMenuItem } from "./due";

const HOME_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg>';
export const SEARCH_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
const NEW_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
/** A calendar page: the journal's calendar, Journal in the menu (Requirements: 25). */
const JOURNAL_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M8 14.5h3"/></svg>';

/**
 * Today (Requirements: 25): a calendar page showing today's day of the month, as phone calendar
 * apps do, so it reads as "today" and not as the calendar (JOURNAL_ICON). This device's date,
 * when the bar is drawn (at every page). The number is in the page's font, at its strong weight.
 */
function todayIcon(now = new Date()): string {
  return (
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 8.5h18"/><path d="M8 2.5v3.5"/><path d="M16 2.5v3.5"/>' +
    `<text x="12" y="18.7" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" stroke="none">${now.getDate()}</text></svg>`
  );
}
/** Three lines: the menu (due tasks, attachments, theme, settings, account and log out). With a dot while tasks are due (due.ts, styles.css). */
const MENU_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.5h16"/><path d="M4 12h16"/><path d="M4 17.5h16"/></svg>';

/** A paperclip: attaching files (toolbar.ts), and the attachment manager in the menu. */
export const ATTACH_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m20 11.5-8.1 8.1a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></svg>';

/* Menu icons (header): drawn like the bar's, in the same 24-unit box. */
/** A head and shoulders: Account (the devices logged in, the password). */
const ACCOUNT_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg>';
/** Three sliders: Settings (the options of config.yaml). */
const SETTINGS_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h9"/><path d="M17 6h3"/><circle cx="15" cy="6" r="2"/><path d="M4 12h3"/><path d="M11 12h9"/><circle cx="9" cy="12" r="2"/><path d="M4 18h11"/><path d="M19 18h1"/><circle cx="17" cy="18" r="2"/></svg>';
/** A half-filled circle: the theme, light or dark. */
const THEME_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/></svg>';
/** A door with an arrow leaving it: Log out. */
const LOGOUT_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5.5v16H10"/><path d="M14 8l4 4-4 4"/><path d="M18 12H9"/></svg>';
/** A question mark in a circle: Help, in the menu and the editor's toolbar. */
export const HELP_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6"/><path d="M12 17h.01"/></svg>';

export const EDIT_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
/** An arrow up out of a tray: upload (a missing file, in the attachment manager). */
export const UPLOAD_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>';

/** A bin: Delete, in the Rename dialogs of notes and attachments, and the Bin in the menu. */
export const BIN_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>';

/** A clock with an arrow going back: a note's History, in its Rename dialog. */
export const HISTORY_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>';

/** A chevron pointing right (fold.ts, where folds use it too). */
export { CHEVRON_ICON };

export const DONE_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>';

/** A fixed, trusted SVG icon. Never pass anything that comes from the server or the user. */
export function icon(svg: string): HTMLSpanElement {
  const el = h("span", { class: "icon", "aria-hidden": "true" });
  el.innerHTML = svg;
  return el;
}

/** The `›` at the end of a row that opens something (Settings, Templates). */
export function chevron(): HTMLSpanElement {
  const el = icon(CHEVRON_ICON);
  el.classList.add("settings-chevron");
  return el;
}

export interface HeaderOptions {
  /** The current page's title (later: the open note's title). */
  title: string;
  /** Show Search, Home and the menu; false on the setup and login screens. */
  signedIn: boolean;
  onLogout: () => void;
  /** Buttons for the current page (such as Edit), shown before Home. */
  actions?: Node[];
  /** Makes the title a button: tapping a note's name renames it (note-view.ts). */
  onTitle?: { label: string; run: () => void };
  /** The `+` button: opens the New note dialog (new-note.ts). */
  onNewNote?: () => void;
  /** Today: opens today's journal entry (journal.ts). */
  onToday?: () => void;
  /**
   * Without a session because the server cannot be reached, on a device that had one: Home,
   * Search, New note and Today stay (notes are read, listed and created offline, Requirements: 34).
   */
  offline?: boolean;
}

/** Whether today's journal entry is the page shown, as far as already known. */
function showingToday(): boolean {
  const path = knownTodayPath();
  return path !== null && location.pathname === noteUrl(path);
}

/**
 * The top bar: the page title on the left, then the page's own buttons (Edit, or Done while
 * editing), then Home, Search, New, Today and the menu. Today, and Journal in the menu, show only while the
 * journal is on (`.needs-journal`, journal.ts). On phones those five move to the bottom
 * bar (bottomBar, Requirements: 32) and the top bar keeps the title and the page's buttons. While
 * a note is edited, the shell has the `is-editing` class and only the page's own buttons show.
 *
 * The menu is a popover: the browser opens it on tap, and closes it on a tap outside or Escape,
 * without depending on hover.
 */
export function header({ title, signedIn, onLogout, actions = [], onTitle, onNewNote, onToday, offline }: HeaderOptions): HTMLElement {
  const heading = h(
    "h1",
    { class: "page-title" },
    onTitle
      ? h("button", { type: "button", class: "title-button", title: onTitle.label, "aria-label": `${title}: ${onTitle.label}`, onclick: onTitle.run }, title)
      : title,
  );
  // Without a session (setup, login): no menu or navigation, only the screen's own buttons.
  // Offline on a device that had one, Home, Search, New note and Today stay (below; on phones in
  // the bottom bar), but not the menu, whose pages need the server.
  if (!signedIn && !offline) return h("header", { class: "topbar" }, h("div", { class: "topbar-row" }, heading, ...actions));
  const online = signedIn;

  const menu =
    online &&
    h(
      "div",
      { id: "main-menu", class: "menu", popover: "auto", role: "menu" },
      dueMenuItem(icon),
      h("hr", { role: "separator" }),
      menuLink(JOURNAL_PAGE, JOURNAL_ICON, t("menu.journal"), "needs-journal"),
      attachmentsMenuItem(icon, ATTACH_ICON),
      menuLink("/settings/bin", BIN_ICON, t("menu.bin")),
      h("hr", { role: "separator" }),
      themeChoice(),
      h("hr", { role: "separator" }),
      menuLink("/settings/config", SETTINGS_ICON, t("menu.settings")),
      // Neither in a demo (client/demo.ts): visitors have no account, and nothing to log out of.
      menuLink("/settings/account", ACCOUNT_ICON, t("menu.account"), "not-in-demo"),
      h("button", { type: "button", role: "menuitem", class: "not-in-demo", onclick: onLogout }, icon(LOGOUT_ICON), t("menu.logOut")),
      h("hr", { role: "separator" }),
      helpItem(),
    );
  // Close the menu once an item is chosen; it stays open on a theme change, to see the result.
  if (menu) {
    menu.addEventListener("click", (event) => {
      const item = (event.target as Element).closest("a, button");
      if (item && !item.closest(".menu-theme")) menu.hidePopover();
    });
  }

  return h(
    "header",
    { class: "topbar" },
    h(
      "div",
      { class: "topbar-row" },
      heading,
      // While editing with a mouse, where the menu is hidden: Help, at its Writing section, before
      // Done (styles.css). On touch screens it ends the formatting toolbar instead (toolbar.ts).
      h(
        "button",
        {
          type: "button",
          class: "icon-button editing-help",
          "aria-label": t("menu.help"),
          title: t("menu.help"),
          // The cursor stays in the note, and goes back there when the dialog closes.
          onmousedown: (e: Event) => e.preventDefault(),
          onclick: () => showHelpDialog("writing"),
        },
        icon(HELP_ICON),
      ),
      ...actions,
      h(
        "a",
        {
          href: "/",
          "data-nav": true,
          class: "icon-button nav-button",
          "aria-label": t("nav.home"),
          title: t("nav.home"),
          "aria-current": location.pathname === "/" && "page",
        },
        icon(HOME_ICON),
      ),
      h(
        "a",
        {
          href: "/search",
          "data-nav": true,
          class: "icon-button nav-button",
          "aria-label": t("nav.search"),
          title: t("nav.searchShortcut"),
          "aria-current": location.pathname === "/search" && "page",
        },
        icon(SEARCH_ICON),
      ),
      onNewNote &&
        h(
          "button",
          { type: "button", class: "icon-button nav-button", "aria-label": t("nav.newNote"), title: t("nav.newNote"), onclick: onNewNote },
          icon(NEW_ICON),
        ),
      onToday &&
        h(
          "button",
          {
            type: "button",
            class: "icon-button nav-button needs-journal",
            "aria-label": t("nav.today"),
            title: t("nav.todayTitle"),
            "aria-current": showingToday() && "page",
            onclick: onToday,
          },
          icon(todayIcon()),
        ),
      online &&
        h(
          "button",
          {
            type: "button",
            class: "icon-button nav-button menu-button",
            popovertarget: "main-menu",
            "aria-haspopup": "menu",
            "aria-label": t("nav.menu"),
            title: t("nav.menu"),
          },
          icon(MENU_ICON),
        ),
      menu,
    ),
  );
}

const THEMES: [Theme, () => string, () => string][] = [
  ["system", () => t("menu.themeAuto"), () => t("menu.themeAutoTitle")],
  ["light", () => t("menu.themeLight"), () => t("menu.themeLightTitle")],
  ["dark", () => t("menu.themeDark"), () => t("menu.themeDarkTitle")],
];

/** Theme for this device: Auto follows the system setting. */
function themeChoice(): HTMLElement {
  const current = savedTheme();
  const buttons = THEMES.map(([theme, label, tip]) =>
    h(
      "button",
      {
        type: "button",
        role: "menuitemradio",
        "aria-checked": String(theme === current),
        title: tip(),
        onclick: (event: MouseEvent) => {
          setTheme(theme);
          for (const b of buttons) b.setAttribute("aria-checked", String(b === event.currentTarget));
        },
      },
      label(),
    ),
  );
  return h("div", { class: "menu-theme", role: "group", "aria-label": t("menu.theme") }, icon(THEME_ICON), ...buttons);
}

/** A map pin: the editor's location button. */
export const LOCATION_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

/** A menu item leading to a page: its icon, then its name. */
function menuLink(path: string, svg: string, label: string, className?: string): HTMLAnchorElement {
  return h(
    "a",
    { href: path, "data-nav": true, class: className, role: "menuitem", "aria-current": location.pathname === path && "page" },
    icon(svg),
    label,
  );
}

/**
 * Helium Notes' version, asked of the server once per page load (the public health check), so the
 * client bundle carries nothing from package.json.
 */
let version: Promise<string | null> | null = null;

/**
 * Help, the last item of the menu, with Helium Notes' version at the end of its row (small and
 * muted, as Due's counts), once known: none offline.
 */
function helpItem(): HTMLButtonElement {
  const tag = h("span", { class: "menu-version", hidden: true });
  version ??= api<{ version: string }>("GET", "/api/health").then(
    (r) => r.version,
    () => ((version = null), null), // Offline: ask again next time.
  );
  void version.then((v) => {
    if (!v) return;
    tag.replaceChildren(h("span", { class: "visually-hidden" }, t("menu.version")), v);
    tag.hidden = false;
  });
  return h("button", { type: "button", role: "menuitem", onclick: () => showHelpDialog() }, icon(HELP_ICON), t("menu.help"), tag);
}

/**
 * The bottom bar on phones (Requirements: 32): Home, Search, New, Today and the menu, where thumbs
 * reach, each a full-height target: icons only, their names for screen readers and as tooltips. Hidden on wider screens (where
 * the same buttons are in the top bar), while a note is edited (the formatting toolbar takes its
 * place) and while the on-screen keyboard is open (keyboard.ts). Opens the same menu as the top bar's.
 */
/** `offline`: no menu, which needs the server (header). */
export function bottomBar({ onNewNote, onToday, offline = false }: { onNewNote: () => void; onToday: () => void; offline?: boolean }): HTMLElement {
  const named = (label: string) => ({ "aria-label": label, title: label });
  return h(
    "nav",
    { class: "bottombar", "aria-label": t("nav.main") },
    h("a", { href: "/", "data-nav": true, "aria-current": location.pathname === "/" && "page", ...named(t("nav.home")) }, icon(HOME_ICON)),
    h("a", { href: "/search", "data-nav": true, "aria-current": location.pathname === "/search" && "page", ...named(t("nav.search")) }, icon(SEARCH_ICON)),
    h("button", { type: "button", onclick: onNewNote, ...named(t("nav.newNote")) }, icon(NEW_ICON)),
    h("button", { type: "button", class: "needs-journal", onclick: onToday, "aria-current": showingToday() && "page", ...named(t("nav.today")) }, icon(todayIcon())),
    !offline && h("button", { type: "button", class: "menu-button", popovertarget: "main-menu", "aria-haspopup": "menu", ...named(t("nav.menu")) }, icon(MENU_ICON)),
  );
}

