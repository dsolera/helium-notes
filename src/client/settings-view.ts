/**
 * The Settings page (`/settings/config`): the options of config.yaml, as rows in groups
 * (Appearance, Notifications, Notes, Locations, Files, History and bin, Agents and API access), each with its label, one short
 * line saying what it does, and its control on the right. The file stays the one place they are kept: the page reads it
 * (`GET /api/config`) and saves each change at once (`PATCH /api/config`), as notes are saved:
 * switches, choices and times when changed, text when Enter is pressed or the field is left. The
 * server changes only that option and keeps the file's comments (server/config-file.ts); a value
 * equal to the default takes the option out of the file, back to its commented-out example. A
 * change made to the file meanwhile is not overwritten. Environment variables are the
 * container's: not on the page. The page's words never name config.yaml or its option keys.
 *
 * Templates, files of their own rather than settings, have a row here opening their page
 * (template-view.ts). Notifications also has this device's switch and Send now (notifications.ts),
 * and Appearance this device's text size (appearance.ts), which are not options of the file: they
 * work even when it cannot be read.
 */
import { formatDate, formatNumber, withFormats } from "../shared/format";
import { api, ApiError, errorMessage } from "./api";
import { savedTextSize, setFont, setFormatChoice, setPalette, setTextSize, TEXT_SIZE_NAMES, TEXT_SIZES, type TextSize } from "./appearance";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { journalInfo } from "./journal";
import { notificationRows } from "./notifications";
import { TEMPLATES_PAGE } from "./template-view";
import { linkRow } from "./rows";
import { STORAGE_PAGE } from "./storage-view";
import { isInstalled, type NoteEntry, type View } from "./views";
import {
  configOption,
  MAX_REMIND_MINUTES,
  MAP_CHOICES,
  FONT_NAMES,
  FONTS,
  fontFamily,
  PALETTE_NAMES,
  PALETTES,
  type ConfigKey,
  type ConfigState,
  type ConfigValues,
} from "../shared/config-options";

let fields = 0;
const nextId = (what: string) => `settings-${what}-${++fields}`;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A switch: a checkbox drawn as one, read out as a switch. */
function toggle(label: string, onchange: () => void): HTMLInputElement {
  return h("input", { type: "checkbox", role: "switch", class: "switch", "aria-label": label, onchange });
}

/** Saves `onEnter` on Enter in a one-line field, as leaving it does (`change`). */
function commitOnEnter(input: HTMLInputElement, commit: () => void): void {
  input.addEventListener("change", commit);
  input.addEventListener("keydown", (event) => {
    // Not while the folder suggestions are open: Enter takes one of them first.
    if (event.key === "Enter" && input.getAttribute("aria-expanded") !== "true") {
      event.preventDefault();
      commit();
    }
  });
}

/** One option's row: its parts on the page, and how its control is filled from a value. */
interface Row<K extends ConfigKey = ConfigKey> {
  key: K;
  el: HTMLElement;
  /** The line under the label: its hint, replaced by an error, with Reset when it applies. */
  note: HTMLElement;
  hint: (Node | string)[];
  /** Where "Saved" shows for a moment. */
  saved: HTMLElement;
  fill: (value: ConfigValues[K]) => void;
  /** The value typed and not saved yet (a field still focused), to save before leaving. */
  pending?: () => ConfigValues[K] | undefined;
  /** Offers Reset while the value is not the default (the skipped names). */
  resettable?: boolean;
  controls: (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement)[];
}

/** A row's frame: label, the hint line and the control on the right, with what goes under it. */
function rowFrame(label: string, labelFor: string | null, control: Node | null, below: Node[] = []) {
  const note = h("p", { class: "settings-note" });
  const saved = h("span", { class: "settings-saved", role: "status" });
  const el = h(
    "div",
    { class: "settings-row" },
    h(
      "div",
      { class: "settings-row-main" },
      h("div", { class: "settings-row-text" }, labelFor ? h("label", { for: labelFor, class: "settings-label" }, label, saved) : h("span", { class: "settings-label" }, label, saved), note),
      control && h("div", { class: "settings-control" }, control),
    ),
    ...below,
  );
  return { el, note, saved };
}

export function settingsView(): View {
  let state: ConfigState | null = null;
  const message = h("p", { class: "error", role: "alert" });
  const rows: Row[] = [];
  /** Saves wait for the one before: each sends the file's version the previous one returned. */
  let saving = Promise.resolve();

  function save<K extends ConfigKey>(key: K, value: ConfigValues[K]): void {
    saving = saving.then(() => saveNow(key, value));
  }

  async function saveNow<K extends ConfigKey>(key: K, value: ConfigValues[K], retry = true): Promise<void> {
    if (!state || state.error) return;
    const row = rows.find((r) => r.key === key)!;
    const option = state.options[key];
    if (same(value, option.value) && !option.invalid) return;
    const isDefault = same(value, configOption(key).default);
    try {
      const next = await api<ConfigState>("PATCH", "/api/config", {
        etag: state.etag,
        set: isDefault ? {} : { [key]: value },
        reset: isDefault ? [key] : [],
      });
      show(next, key);
      flashSaved(row);
      if (key === "appearance.palette") setPalette(next.options["appearance.palette"].value);
      if (key === "appearance.font") setFont(next.options["appearance.font"].value);
      if (key === "appearance.dates" || key === "appearance.numbers") setFormatChoice(next.options["appearance.dates"].value, next.options["appearance.numbers"].value);
      if (key === "journal.folder") void journalInfo();
    } catch (err) {
      if (err instanceof ApiError && err.code === "config_changed") {
        const now = err.data.state as ConfigState;
        // Another option changed in the file meanwhile: this one is still as it was, so saved over that.
        if (retry && same(now.options[key], state.options[key])) {
          state = now;
          return saveNow(key, value, false);
        }
        show(now);
        message.textContent = "The settings were changed elsewhere meanwhile: they are shown as they are now, and your change was not saved.";
      } else if (err instanceof ApiError && err.data.key === key) {
        showNote(row, `${configOption(key).hint}.`, true);
      } else if (err instanceof ApiError && err.code === "config_invalid") {
        message.textContent = "The settings file in the data folder cannot be read, so nothing was saved. Fix it by hand, then reload this page.";
      } else if (err instanceof ApiError && (err.code === "config_unsupported" || err.code === "edit_failed")) {
        message.textContent = "The settings file in the data folder is written in a way this page cannot change safely, so nothing was saved. Change it by hand.";
      } else {
        showNote(row, errorMessage(err), true);
      }
    }
  }

  function flashSaved(row: Row): void {
    row.saved.textContent = "Saved";
    row.saved.classList.add("shown");
    setTimeout(() => {
      row.saved.classList.remove("shown");
      row.saved.textContent = "";
    }, 1500);
  }

  /** The line under a row's label: its hint, or an error in its place, and Reset when it applies. */
  function showNote(row: Row, error: string | null, keep = false): void {
    if (!state) return;
    const option = state.options[row.key];
    const text = error ?? (option.invalid ? `The saved value is not valid, so the default is in use. ${configOption(row.key).hint}.` : null);
    const offerReset = !state.error && (option.invalid !== null || (row.resettable && !same(option.value, configOption(row.key).default)));
    const reset = h("button", { type: "button", class: "link-button", onclick: () => save(row.key, structuredClone(configOption(row.key).default)) }, "Reset");
    row.note.classList.toggle("error", text !== null);
    row.note.replaceChildren(...(text !== null ? [text] : row.hint), ...(offerReset ? [" ", reset] : []));
    if (keep) row.note.setAttribute("role", "alert");
    else row.note.removeAttribute("role");
  }

  /**
   * Shows the settings as they are in the file. Each control is filled again only when its value
   * changed, or it is the one just saved, so a field being typed in elsewhere keeps what is typed.
   */
  function show(next: ConfigState, saved?: ConfigKey): void {
    const before = state;
    state = next;
    message.textContent = next.error
      ? `The settings file in the data folder cannot be read, so the defaults are in use and nothing can be saved here until it is fixed by hand: ${next.error}`
      : "";
    for (const row of rows) {
      const option = next.options[row.key];
      if (!before || row.key === saved || !same(before.options[row.key].value, option.value)) row.fill(structuredClone(option.value) as never);
      showNote(row, null);
      for (const control of row.controls) control.disabled = Boolean(next.error);
    }
  }

  // --- Appearance ----------------------------------------------------------------------------------

  /** The palette (Requirements: 53): a choice, saved at once and applied on this device at once, on the others at their next page. */
  function paletteRow(): Row<"appearance.palette"> {
    const id = nextId("palette");
    const select = h(
      "select",
      { id, onchange: () => save("appearance.palette", select.value as (typeof PALETTES)[number]) },
      ...PALETTES.map((p) => h("option", { value: p }, PALETTE_NAMES[p])),
    );
    const { el, note, saved } = rowFrame("Palette", id, select);
    return {
      key: "appearance.palette",
      el,
      note,
      hint: ["The colours, on every device, in light and dark: Slate's cool greys, neutral Grey, or warm Paper."],
      saved,
      controls: [select],
      fill(value) {
        select.value = value;
      },
    };
  }

  /**
   * The font (Requirements: 53), like the palette: on every device. Each choice is written in its
   * own font, so the list shows them (where the browser draws options with their own styles).
   */
  function fontRow(): Row<"appearance.font"> {
    const id = nextId("font");
    const select = h(
      "select",
      { id, onchange: () => save("appearance.font", select.value as (typeof FONTS)[number]) },
      ...FONTS.map((f) => h("option", { value: f, style: `font-family: "${fontFamily(f)}"` }, FONT_NAMES[f])),
    );
    const { el, note, saved } = rowFrame("Font", id, select);
    return {
      key: "appearance.font",
      el,
      note,
      hint: ["The one font, on every device: humanist Argon, neo-grotesque Neon, or slab serif Xenon."],
      saved,
      controls: [select],
      fill(value) {
        select.value = value;
      },
    };
  }

  /**
   * How dates and numbers are shown (Requirements: 54), on every device like the palette: ISO
   * and plain by default, or the language's own forms. Each choice shows today, or a number, in its form.
   */
  function formatRow<K extends "appearance.dates" | "appearance.numbers">(key: K, label: string, choices: [ConfigValues[K], string][], hint: string): Row<K> {
    const id = nextId(key.slice(11));
    const select = h(
      "select",
      { id, onchange: () => save(key, select.value as ConfigValues[K]) },
      ...choices.map(([value, name]) => h("option", { value }, name)),
    );
    const { el, note, saved } = rowFrame(label, id, select);
    return {
      key,
      el,
      note,
      hint: [hint],
      saved,
      controls: [select],
      fill(value) {
        select.value = value;
      },
    };
  }

  /** The text size, on this device only (a cookie, appearance.ts): not an option of the file, applied at once. */
  function textSizeRow(): HTMLElement {
    const id = nextId("text-size");
    const select = h(
      "select",
      {
        id,
        onchange: () => {
          setTextSize(select.value as TextSize);
          frame.saved.textContent = "Saved";
          frame.saved.classList.add("shown");
          setTimeout(() => {
            frame.saved.classList.remove("shown");
            frame.saved.textContent = "";
          }, 1500);
        },
      },
      ...TEXT_SIZES.map((t) => h("option", { value: t }, TEXT_SIZE_NAMES[t])),
    );
    select.value = savedTextSize();
    const frame = rowFrame("Text size", id, select);
    frame.note.textContent = "On this device only: pick what reads well on its screen.";
    return frame.el;
  }

  // --- Notifications -------------------------------------------------------------------------------

  const device = notificationRows(isInstalled(), (zone) => {
    notifications.hint = dailyHint(zone);
    if (state) showNote(notifications as Row, null);
  });

  function dailyHint(zone?: string): (Node | string)[] {
    return [`Tasks overdue or due today, once a day at this time${zone ? ` (${zone})` : ""}, to the devices that have them on.`];
  }

  function notificationsRow(): Row<"notifications.time"> {
    const timeId = nextId("time");
    const on = toggle("Daily notification", () => {
      timeRow.hidden = !on.checked;
      if (on.checked && !time.value) time.value = configOption("notifications.time").default;
      save("notifications.time", on.checked ? time.value : "off");
    });
    const time = h("input", { id: timeId, type: "time", class: "settings-time", onchange: () => time.value && save("notifications.time", time.value) });
    const timeRow = h("div", { class: "settings-sub settings-sub-inline" }, h("label", { for: timeId, class: "settings-sub-label" }, "Time"), time);
    const { el, note, saved } = rowFrame("Daily notification", null, on, [timeRow]);
    return {
      key: "notifications.time",
      el,
      note,
      hint: dailyHint(),
      saved,
      controls: [on, time],
      fill(value) {
        on.checked = value !== "off";
        time.value = value === "off" ? "" : value;
        timeRow.hidden = !on.checked;
        device.dailyChanged(on.checked);
      },
    };
  }

  /**
   * Reminders of tasks with a time (`notifications.remind`): a switch, and while on, how many
   * minutes before the task's time (0: at the time), saved when the field is left or Enter pressed.
   */
  function remindRow(): Row<"notifications.remind"> {
    const id = nextId("number");
    const on = toggle("Reminders", () => {
      leadRow.hidden = !on.checked;
      const n = read();
      save("notifications.remind", on.checked ? (n ?? configOption("notifications.remind").default as number) : "off");
    });
    const input = h("input", { id, type: "number", inputmode: "numeric", min: 0, max: MAX_REMIND_MINUTES, step: 1, class: "settings-time settings-number" });
    const read = () => {
      const n = Number(input.value);
      return input.value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= MAX_REMIND_MINUTES ? n : null;
    };
    const leadRow = h(
      "div",
      { class: "settings-sub settings-sub-inline" },
      h("label", { for: id, class: "settings-sub-label" }, "Before"),
      h("span", { class: "settings-number-field" }, input, h("span", { class: "muted" }, "minutes")),
    );
    const frame = rowFrame("Reminders", null, on, [leadRow]);
    const row: Row<"notifications.remind"> = {
      key: "notifications.remind",
      ...frame,
      hint: ["A task with a time, such as [due: 2026-12-15 14:30], gets a notification of its own, this many minutes before it (0: at the time)."],
      controls: [on, input],
      pending: () => (document.activeElement === input && read() !== null ? read()! : undefined),
      fill(value) {
        on.checked = value !== "off";
        // Off keeps the minutes shown last, so turning them on again brings them back.
        if (value !== "off") input.value = String(value);
        else if (!input.value) input.value = String(configOption("notifications.remind").default);
        leadRow.hidden = !on.checked;
        device.remindersChanged(on.checked);
      },
    };
    commitOnEnter(input, () => {
      const n = read();
      if (n === null) showNote(row as Row, `${configOption("notifications.remind").hint}.`, true);
      else save("notifications.remind", n);
    });
    return row;
  }

  // --- Notes ---------------------------------------------------------------------------------------

  function templatesRow(): HTMLElement {
    const summary = h("span", { class: "settings-note" }, "What new notes and journal entries start from.");
    const count = h("span", { class: "settings-value" });
    void api<{ templates: string[] }>("GET", "/api/templates").then(
      ({ templates }) => {
        const names = ["Default", "Journal", ...templates.filter((t) => t !== "Default" && t !== "Journal")];
        summary.textContent = names.join(", ");
        count.textContent = String(names.length);
      },
      () => {},
    );
    return linkRow(TEMPLATES_PAGE, "Templates", summary, count);
  }

  function journalRow(): Row<"journal.folder"> {
    const folderId = nextId("journal-folder");
    const on = toggle("Journal", () => {
      folderRow.hidden = !on.checked;
      if (on.checked && !folder.value.trim()) folder.value = "Journal";
      save("journal.folder", read());
    });
    const folder = h("input", { id: folderId, type: "text", autocapitalize: "sentences", spellcheck: "false", enterkeyhint: "done" });
    suggestFolders(folder, api<{ notes: NoteEntry[] }>("GET", "/api/notes").then(({ notes }) => folderOptions(notes.map((n) => n.path))));
    const read = () => (on.checked ? folder.value.trim().replace(/^\/+|\/+$/g, "") || null : null);
    commitOnEnter(folder, () => {
      if (read()) save("journal.folder", read());
    });
    const folderRow = h("div", { class: "settings-sub" }, h("label", { for: folderId, class: "settings-sub-label" }, "Folder"), folder);
    const { el, note, saved } = rowFrame("Journal", null, on, [folderRow]);
    return {
      key: "journal.folder",
      el,
      note,
      hint: ["One note per day, opened by Today."],
      saved,
      controls: [on, folder],
      pending: () => (document.activeElement === folder && read() ? read() : undefined),
      fill(value) {
        on.checked = value !== null;
        folder.value = value ?? "";
        folderRow.hidden = !on.checked;
      },
    };
  }

  /** Math and calculations (Requirements: 48): a switch, saved at once; off loses nothing, they show as written. */
  function mathRow(): Row<"math.enabled"> {
    const on = toggle("Math", () => save("math.enabled", on.checked));
    const { el, note, saved } = rowFrame("Math", null, on);
    return {
      key: "math.enabled",
      el,
      note,
      hint: ["Typesets $…$, $$ … $$ and ```math formulas, and works out ```calc lines and `=expression`, when reading a note. Off, they show as written."],
      saved,
      controls: [on],
      fill(value) {
        on.checked = value;
      },
    };
  }

  /** Mermaid diagrams (Requirements: 46): a switch, saved at once; off loses nothing, the blocks show as code. */
  function diagramsRow(): Row<"mermaid.enabled"> {
    const on = toggle("Diagrams", () => save("mermaid.enabled", on.checked));
    const { el, note, saved } = rowFrame("Diagrams", null, on);
    return {
      key: "mermaid.enabled",
      el,
      note,
      hint: ["Draws ```mermaid code blocks as diagrams when reading a note. Off, they show as code."],
      saved,
      controls: [on],
      fill(value) {
        on.checked = value;
      },
    };
  }

  // --- Locations -----------------------------------------------------------------------------------

  function mapsRow(): Row<"maps"> {
    const selectId = nextId("maps");
    const urlId = nextId("maps-url");
    const CUSTOM = "custom";
    const select = h(
      "select",
      {
        id: selectId,
        onchange: () => {
          customRow.hidden = select.value !== CUSTOM;
          if (select.value !== CUSTOM) save("maps", select.value);
          else url.focus();
        },
      },
      ...MAP_CHOICES.map((m) => h("option", { value: m.url }, m.name)),
      h("option", { value: CUSTOM }, "Custom address…"),
    );
    const url = h("input", { id: urlId, type: "url", spellcheck: "false", autocapitalize: "off", enterkeyhint: "done", placeholder: "https://…{lat}…{lon}" });
    commitOnEnter(url, () => {
      if (url.value.trim()) save("maps", url.value.trim());
    });
    const customRow = h(
      "div",
      { class: "settings-sub" },
      h("label", { for: urlId, class: "settings-sub-label" }, "Address"),
      url,
      h("p", { class: "settings-note" }, "{lat} and {lon} stand for the place's latitude and longitude."),
    );
    const { el, note, saved } = rowFrame("Open places in", selectId, select, [customRow]);
    return {
      key: "maps",
      el,
      note,
      hint: ["Where a [location: …] opens."],
      saved,
      controls: [select, url],
      pending: () => (document.activeElement === url && url.value.trim() ? url.value.trim() : undefined),
      fill(value) {
        const known = MAP_CHOICES.some((m) => m.url === value);
        select.value = known ? value : CUSTOM;
        url.value = known ? "" : value;
        customRow.hidden = known;
      },
    };
  }

  // --- Agents and API access ----------------------------------------------------------------------

  /**
   * What turning an interface off revokes, as the confirmation says it: the tokens made only for
   * it, those made for both (which keep the other), and for MCP the connected apps.
   */
  async function offMessage(iface: "mcp" | "rest", label: string): Promise<string> {
    const [{ tokens }, { grants }] = await Promise.all([
      api<{ tokens: { interfaces: string[] }[] }>("GET", "/api/tokens"),
      api<{ grants: { interfaces: string[] }[] }>("GET", "/api/oauth/grants"),
    ]);
    const only = tokens.filter((t) => t.interfaces.length === 1 && t.interfaces[0] === iface).length;
    const both = tokens.filter((t) => t.interfaces.length > 1 && t.interfaces.includes(iface)).length;
    const apps = grants.filter((g) => g.interfaces.includes(iface)).length;
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const gone = [only && count(only, "token", "tokens"), apps && count(apps, "connected app", "connected apps")].filter(Boolean).join(" and ");
    const other = iface === "mcp" ? "REST API" : "MCP server";
    return [
      `Turn off the ${label}?`,
      gone ? `${gone} will be revoked: turning it on again does not bring ${only + apps === 1 ? "it" : "them"} back.` : "",
      both ? `${count(both, "token", "tokens")} also made for the ${other} will keep working there.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  /**
   * A switch for agent access or the REST API, with the address clients use, saved at once like
   * the others: on, it opens nothing by itself, as access still needs a token or an app allowed,
   * each with the password. Off, after a confirmation, the server revokes the tokens and apps
   * that worked there.
   */
  function accessRow(key: "mcp.enabled" | "rest.enabled", hint: string): Row<typeof key> {
    const label = configOption(key).label;
    const iface = key === "mcp.enabled" ? "mcp" : "rest";
    // Where clients reach it: this page's own address (so the right one behind a proxy too).
    const address = `${location.origin}${iface === "mcp" ? "/api/mcp" : "/api/v1"}`;
    const on = toggle(label, async () => {
      if (on.checked) return save(key, true);
      on.checked = true; // Until confirmed.
      let message: string;
      try {
        message = await offMessage(iface, label);
      } catch (err) {
        showNote(row as Row, errorMessage(err), true);
        return;
      }
      if (!confirm(message)) return;
      on.checked = false;
      save(key, false);
    });
    const { el, note, saved } = rowFrame(label, null, on);
    const row: Row<typeof key> = {
      key,
      el,
      note,
      hint: [
        hint,
        " Its address: ",
        h("code", { class: "settings-address" }, address),
        ". Tokens are made in ",
        h("a", { href: "/settings/account", "data-nav": true }, "Account"),
        ".",
      ],
      saved,
      controls: [on],
      fill(value) {
        on.checked = value;
      },
    };
    return row;
  }

  // --- Files ---------------------------------------------------------------------------------------

  function ignoreRow(): Row<"ignore"> {
    const boxId = nextId("ignore");
    const names = h("textarea", { id: boxId, rows: "5", spellcheck: "false", autocapitalize: "off" });
    const read = () => names.value.split("\n").map((n) => n.trim()).filter(Boolean);
    names.addEventListener("change", () => save("ignore", read()));
    const summary = h("span", { class: "settings-value" });
    const open = h(
      "button",
      {
        type: "button",
        class: "settings-expand",
        "aria-expanded": "false",
        "aria-controls": `${boxId}-panel`,
        onclick: () => {
          const opening = panel.hidden;
          panel.hidden = !opening;
          open.setAttribute("aria-expanded", String(opening));
          if (opening) names.focus();
        },
      },
      summary,
      foldChevron(),
    );
    const panel = h(
      "div",
      { id: `${boxId}-panel`, class: "settings-sub", hidden: true },
      h("label", { for: boxId, class: "settings-sub-label" }, "Names, one per line"),
      names,
      h("p", { class: "settings-note" }, "Matched at any depth; * and ? match any text. Names starting with a dot are always skipped. Saved when you leave the box."),
    );
    const { el, note, saved } = rowFrame("Skipped files and folders", null, open, [panel]);
    // The whole row opens and folds the box, as every fold does (fold.ts); the button stays the
    // control for the keyboard and screen readers.
    const main = el.querySelector<HTMLElement>(".settings-row-main")!;
    main.classList.add("fold-row");
    main.addEventListener("click", (e) => {
      if (!open.contains(e.target as Node)) open.click();
    });
    const row: Row<"ignore"> = {
      key: "ignore",
      el,
      note,
      hint: [],
      saved,
      resettable: true,
      controls: [names, open],
      pending: () => (document.activeElement === names ? read() : undefined),
      fill(value) {
        names.value = value.join("\n");
        summary.textContent = String(value.length);
        row.hint = [value.length ? value.join(", ") : "None: every file is listed."];
      },
    };
    return row;
  }

  // --- History and bin ---------------------------------------------------------------------------

  /**
   * A whole number of minutes or days (Requirements: 47), saved when the field is left or Enter is
   * pressed; a number out of range is refused in the row, with its hint.
   */
  function numberRow(key: "history.interval" | "history.max-age" | "bin.keep-days", unit: string, hint: string, min: number, max: number): Row<typeof key> {
    const id = nextId("number");
    const input = h("input", { id, type: "number", inputmode: "numeric", min, max, step: 1, class: "settings-time settings-number" });
    const read = () => {
      const n = Number(input.value);
      return input.value.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : null;
    };
    const row: Row<typeof key> = {
      key,
      ...rowFrame(configOption(key).label, id, h("span", { class: "settings-number-field" }, input, h("span", { class: "muted" }, unit))),
      hint: [hint],
      controls: [input],
      pending: () => (document.activeElement === input && read() !== null ? read()! : undefined),
      fill(value) {
        input.value = String(value);
      },
    };
    commitOnEnter(input, () => {
      const n = read();
      if (n === null) showNote(row as Row, `${configOption(key).hint}.`, true);
      else save(key, n);
    });
    return row;
  }

  const palette = paletteRow();
  const font = fontRow();
  const sample = new Date(2026, 11, 17, 15, 4);
  const sampleDate = (dates: "iso" | "local") => withFormats({ dates }, () => formatDate(sample, { time: "minutes" }));
  const sampleNumber = (numbers: "plain" | "local") => withFormats({ numbers }, () => formatNumber(12345.6));
  const dates = formatRow(
    "appearance.dates",
    "Dates",
    [
      ["iso", "ISO (default)"],
      ["local", "Local"],
    ],
    `How dates and times are shown, on every device: ${sampleDate("iso")} or ${sampleDate("local")}. Dates written in notes stay as written.`,
  );
  const numbers = formatRow(
    "appearance.numbers",
    "Numbers",
    [
      ["plain", "Plain (default)"],
      ["local", "Local"],
    ],
    `How numbers and sizes are shown, on every device: ${sampleNumber("plain")} or ${sampleNumber("local")}. Numbers written in notes stay as written.`,
  );
  const notifications = notificationsRow();
  const remind = remindRow();
  const journal = journalRow();
  const diagrams = diagramsRow();
  const math = mathRow();
  const maps = mapsRow();
  const ignore = ignoreRow();
  const mcp = accessRow(
    "mcp.enabled",
    "Lets an AI agent, such as Claude, search, read and edit your notes, with a token or by signing in.",
  );
  const rest = accessRow(
    "rest.enabled",
    "Lets scripts and shortcuts read and change your notes and files with a token.",
  );
  const interval = numberRow("history.interval", "minutes", "Saves from one device or agent within this time make one version of a note.", 1, 1440);
  const maxAge = numberRow("history.max-age", "days", "Earlier versions are thinned out as they age, then deleted after this.", 1, 36500);
  const keepDays = numberRow("bin.keep-days", "days", "Deleted notes and files stay in the bin this long.", 1, 36500);
  rows.push(...([palette, font, dates, numbers, notifications, remind, journal, diagrams, math, maps, ignore, mcp, rest, interval, maxAge, keepDays] as Row[]));

  const group = (title: string, ...items: HTMLElement[]) => {
    const id = nextId("group");
    return h("section", { class: "settings-group", "aria-labelledby": id }, h("h2", { id, class: "settings-group-title" }, title), h("div", { class: "settings-rows" }, ...items));
  };

  const page = h(
    "div",
    { class: "settings" },
    message,
    group("Appearance", palette.el, font.el, dates.el, numbers.el, textSizeRow()),
    group("Notifications", notifications.el, remind.el, ...device.rows),
    group("Notes", templatesRow(), journal.el, diagrams.el, math.el),
    group("Locations", maps.el),
    group("Files", ignore.el),
    group(
      "History and bin",
      interval.el,
      maxAge.el,
      keepDays.el,
      linkRow(STORAGE_PAGE, "Download or import", h("span", { class: "settings-note" }, "Download them with the data folder, or import a Markling download's, in Storage.")),
    ),
    group("Agents and API access", mcp.el, rest.el),
  );

  const loading = h("p", { class: "muted" }, "Loading…");
  const content = h("div", { class: "settings-page" }, loading);
  void api<ConfigState>("GET", "/api/config").then(
    (s) => {
      content.replaceChildren(page);
      show(s);
      setPalette(s.options["appearance.palette"].value);
      setFont(s.options["appearance.font"].value);
      setFormatChoice(s.options["appearance.dates"].value, s.options["appearance.numbers"].value);
    },
    (err) => (loading.textContent = errorMessage(err)),
  );

  /** Text typed in a field still focused: saved when leaving the page, as leaving the field does. */
  const savePending = () => {
    for (const row of rows) {
      const value = row.pending?.();
      if (value !== undefined) save(row.key, value as never);
    }
  };
  return { title: "Settings", content, dispose: savePending, onHide: savePending };
}
