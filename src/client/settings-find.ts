/**
 * "Find a setting", on the Settings and Account pages (Requirements: 59): a button in the top bar,
 * where a note has Edit, turns the title into a field, focused, that leaves only the page's rows
 * matching it, still working, then those of the other page as links, which open it at the setting.
 * × (the same button), Escape and the browser's Back close it and bring the page back as it was.
 * What is found by which words: settings-index.ts.
 */
import { t } from "../shared/i18n";
import { isDemo } from "./demo";
import { h } from "./dom";
import { EditEntry } from "./edit-entry";
import { icon, SEARCH_ICON } from "./header";
import { matchesWords } from "./match-words";
import { linkRow, note } from "./rows";
import { FIND_PAGES, FINDABLE, findSettings, findText, type FindPage } from "./settings-index";

/** A magnifier over lines: finding in this list, unlike the plain one, which searches the notes. */
const FIND_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h5"/><path d="M4 18h5"/><circle cx="15" cy="14.5" r="3.5"/><path d="m17.6 17.1 3.2 3.2"/></svg>';
const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg>';

/** In the address of a setting found from the other page; taken out once shown. */
const HASH = "#find=";
/** How long the setting opened is highlighted (styles.css, `.setting-found`). */
const FOUND_MS = 2500;

export interface SettingsFind {
  /** For the view: its buttons, its step in the history, its end. */
  actions: Node[];
  onPop: () => boolean;
  dispose: () => void;
  /** The page's rows are drawn: filters them if the field is open, or shows the setting in the address. */
  ready: () => void;
}

/** `content`: the page, whose `.settings-group`s are filtered. */
export function settingsFind(page: FindPage, content: HTMLElement): SettingsFind {
  const other: FindPage = page === "settings" ? "account" : "settings";
  const entry = new EditEntry();
  let open = false;
  let scrolled = 0;

  const input = h("input", {
    type: "text",
    class: "settings-find-input",
    "aria-label": t("settingsFind.button"),
    placeholder: t("settingsFind.button"),
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
    enterkeyhint: "search",
    oninput: () => {
      filter();
      window.scrollTo(0, 0);
    },
  });
  const form = h(
    "form",
    {
      class: "settings-find",
      role: "search",
      hidden: true,
      onsubmit: (e: Event) => {
        e.preventDefault();
        // The matches are shown already: Enter puts a phone's keyboard away.
        if (matchMedia("(pointer: coarse)").matches) input.blur();
      },
    },
    icon(SEARCH_ICON),
    input,
  );
  const button = h("button", { type: "button", class: "icon-button", onclick: () => (open ? close() : show()) });
  const none = h("p", { class: "muted settings-find-none", role: "status" });
  const elsewhere = h("div", { class: "settings-find-elsewhere" });

  function drawButton(): void {
    button.replaceChildren(icon(open ? CLOSE_ICON : FIND_ICON));
    button.title = open ? t("dialog.close") : t("settingsFind.button");
    button.setAttribute("aria-label", button.title);
  }

  function show(): void {
    if (!open) {
      open = true;
      scrolled = window.scrollY;
      form.hidden = false;
      button.closest(".topbar-row")?.classList.add("is-finding");
      drawButton();
      entry.open();
    }
    // In the tap itself: phones open the keyboard only then.
    input.focus();
    input.select();
  }

  /** The page as it was, scrolled where it was. */
  function hide(): void {
    if (!open) return;
    open = false;
    const focused = document.activeElement === input;
    input.value = "";
    form.hidden = true;
    button.closest(".topbar-row")?.classList.remove("is-finding");
    drawButton();
    filter();
    window.scrollTo(0, scrolled);
    if (focused) button.focus({ preventScroll: true });
  }

  function close(): void {
    hide();
    void entry.close();
  }

  /** Leaves only what matches: a group by its title too, and a group whose rows come and go as a whole. */
  function filter(): void {
    const query = input.value.trim();
    content.classList.toggle("settings-filtered", query !== "");
    let shown = 0;
    for (const group of content.querySelectorAll<HTMLElement>(".settings-group")) {
      if (elsewhere.contains(group)) continue;
      const title = group.querySelector(".settings-group-title")?.textContent ?? "";
      const whole = group.dataset.setting !== undefined;
      let any = false;
      for (const el of whole ? [group] : group.querySelectorAll<HTMLElement>(".settings-row")) {
        const known = FINDABLE.find((f) => f.id === el.dataset.setting);
        const match = !query || matchesWords(`${title} ${el.textContent} ${known ? findText(known) : ""}`, query);
        el.classList.toggle("not-found", !match);
        // Rows a demo hides (styles.css) are not results.
        if (match && !(isDemo() && el.closest(".not-in-demo"))) any = true;
      }
      group.classList.toggle("not-found", !any && query !== "");
      if (any) shown++;
    }
    // A demo has no Account page.
    const links = isDemo() ? [] : findSettings(query, other);
    elsewhere.replaceChildren(
      ...(links.length
        ? [
            h(
              "section",
              { class: "settings-group" },
              h("h2", { class: "settings-group-title" }, FIND_PAGES[other].title()),
              h("div", { class: "settings-rows" }, ...links.map((f) => linkRow(FIND_PAGES[other].path + HASH + f.id, f.label(), note(f.group())))),
            ),
          ]
        : []),
    );
    none.textContent = query && !shown && !links.length ? t("settingsFind.none", { query }) : "";
    if (!elsewhere.isConnected) content.append(none, elsewhere);
  }

  /** The setting named in the address, opened from the other page: scrolled to, and highlighted for a moment. */
  function reveal(): void {
    if (!location.hash.startsWith(HASH)) return;
    const id = decodeURIComponent(location.hash.slice(HASH.length));
    history.replaceState(history.state, "", location.pathname + location.search);
    const el = [...content.querySelectorAll<HTMLElement>("[data-setting]")].find((e) => e.dataset.setting === id);
    if (!el) return;
    el.scrollIntoView({ block: el.classList.contains("settings-group") ? "start" : "center" });
    el.classList.add("setting-found");
    setTimeout(() => el.classList.remove("setting-found"), FOUND_MS);
  }

  input.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    close();
  });
  /** Ctrl+F (⌘F), as in the editor; pressed again in the field, the browser's own find. */
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "f") return;
    if (document.activeElement === input || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    show();
  };
  document.addEventListener("keydown", onKey);
  drawButton();

  return {
    actions: [form, button],
    onPop() {
      const pop = entry.pop();
      if (pop === "left") hide();
      else if (pop === "forward") show();
      return pop !== null;
    },
    dispose() {
      document.removeEventListener("keydown", onKey);
      entry.dispose();
    },
    ready() {
      if (open) filter();
      reveal();
    },
  };
}
