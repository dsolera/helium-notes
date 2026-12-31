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
 * and Appearance this device's text size, content width and editor toolbar (appearance.ts), which are not options of the file: they
 * work even when it cannot be read.
 */
import { DEFAULT_TILES_URL } from "../shared/location";
import { settingsFind } from "./settings-find";
import { t, tNodes } from "../shared/i18n";
import { setExternalImages } from "./external-images";
import { formatDate, formatNumber, withFormats } from "../shared/format";
import { baseLanguage, LANGUAGE_NAMES, LANGUAGES, type Language } from "../shared/i18n/languages";
import { api, ApiError, errorMessage } from "./api";
import { contentWidthName, CONTENT_WIDTHS, savedContentWidth, savedTextSize, setContentWidth, setFont, setFormatChoice, setLanguageChoice, setPalette, setTextSize, setToolbarShown, textSizeName, toolbarShown, TEXT_SIZES, type ContentWidth, type TextSize } from "./appearance";
import { messageBanner } from "./banner";
import { h } from "./dom";
import { foldChevron } from "./fold";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { journalInfo } from "./journal";
import { notificationRows, type NotificationRows } from "./notifications";
import { isDemo } from "./demo";
import { TEMPLATES_PAGE } from "./template-view";
import { linkRow } from "./rows";
import { STORAGE_PAGE } from "./storage-view";
import { SHARES_PAGE } from "./shares-view";
import { isInstalled, type NoteEntry, type View } from "./views";
import {
  configOption,
  MAX_REMIND_MINUTES,
  MAP_CHOICES, MAX_CREDIT_LENGTH,
  fontName,
  FONTS,
  fontFamily,
  paletteName,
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
  /** Where "Saving…" shows, then "Saved" for a moment (showMark). */
  saved: HTMLElement;
  /** Its changes not answered yet. */
  saving?: number;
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

/** "Saving…" shows only for a save that takes this long, so a quick one does not flicker. */
const SAVING_DELAY_MS = 200;
const SAVED_MS = 1500;
const markTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** By an option's label: "Saving…" (soon, unless answered before), "Saved" for a moment, or nothing. */
function showMark(el: HTMLElement, mark: "saving" | "saved" | null): void {
  clearTimeout(markTimers.get(el));
  const write = (text: string) => {
    el.textContent = text;
    el.classList.toggle("shown", text !== "");
  };
  if (mark === "saving") markTimers.set(el, setTimeout(() => write(t("save.saving")), SAVING_DELAY_MS));
  else if (mark === "saved") {
    write(t("settings.saved"));
    markTimers.set(el, setTimeout(() => write(""), SAVED_MS));
  } else write("");
}

export function settingsView(): View {
  let state: ConfigState | null = null;
  const message = h("p", { class: "error", role: "alert" });
  const rows: Row[] = [];
  /** Saves wait for the one before: each sends the file's version the previous one returned. */
  let saving = Promise.resolve();

  function save<K extends ConfigKey>(key: K, value: ConfigValues[K]): void {
    const row = rows.find((r) => r.key === key)!;
    row.saving = (row.saving ?? 0) + 1;
    showMark(row.saved, "saving");
    saving = saving
      .then(() => saveNow(key, value))
      .then((saved) => {
        // Not saved (an error says why) or nothing to save; one more of its changes keeps "Saving…".
        if (--row.saving! === 0 && !saved) showMark(row.saved, null);
      });
  }

  /** Whether it was saved. */
  async function saveNow<K extends ConfigKey>(key: K, value: ConfigValues[K], retry = true): Promise<boolean> {
    if (!state || state.error) return false;
    const row = rows.find((r) => r.key === key)!;
    const option = state.options[key];
    if (same(value, option.value) && !option.invalid) return false;
    const isDefault = same(value, configOption(key).default);
    try {
      const next = await api<ConfigState>("PATCH", "/api/config", {
        etag: state.etag,
        set: isDefault ? {} : { [key]: value },
        reset: isDefault ? [key] : [],
      });
      show(next, key);
      if (row.saving === 1) showMark(row.saved, "saved");
      if (key === "appearance.palette") setPalette(next.options["appearance.palette"].value);
      if (key === "appearance.font") setFont(next.options["appearance.font"].value);
      if (key === "appearance.language" && (await setLanguageChoice(next.options["appearance.language"].value))) location.reload();
      if (key === "appearance.dates" || key === "appearance.numbers") setFormatChoice(next.options["appearance.dates"].value, next.options["appearance.numbers"].value);
      if (key === "external-images") setExternalImages(next.options["external-images"].value);
      if (key === "journal.folder") void journalInfo();
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === "config_changed") {
        const now = err.data.state as ConfigState;
        // Another option changed in the file meanwhile: this one is still as it was, so saved over that.
        if (retry && same(now.options[key], state.options[key])) {
          state = now;
          return saveNow(key, value, false);
        }
        show(now);
        message.textContent = t("settings.changedElsewhere");
      } else if (err instanceof ApiError && err.data.key === key) {
        showNote(row, t("settings.giveHint", { hint: configOption(key).hint() }), true);
      } else if (err instanceof ApiError && err.code === "config_invalid") {
        message.textContent = t("settings.invalidNotSaved");
      } else if (err instanceof ApiError && (err.code === "config_unsupported" || err.code === "edit_failed")) {
        message.textContent = t("settings.unsupported");
      } else {
        showNote(row, errorMessage(err), true);
      }
      return false;
    }
  }

  /** The line under a row's label: its hint, or an error in its place, and Reset when it applies. */
  function showNote(row: Row, error: string | null, keep = false): void {
    if (!state) return;
    const option = state.options[row.key];
    const text = error ?? (option.invalid ? t("settings.invalidValue", { hint: configOption(row.key).hint() }) : null);
    const offerReset = !state.error && !isDemo() && (option.invalid !== null || (row.resettable && !same(option.value, configOption(row.key).default)));
    const reset = h("button", { type: "button", class: "link-button", onclick: () => save(row.key, structuredClone(configOption(row.key).default)) }, t("settings.reset"));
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
      ? t("settings.invalidFile", { error: next.error })
      : "";
    for (const row of rows) {
      const option = next.options[row.key];
      if (!before || row.key === saved || !same(before.options[row.key].value, option.value)) row.fill(structuredClone(option.value) as never);
      showNote(row, null);
      // A demo's settings apply to every visitor: shown, not changed (Requirements: 56).
      for (const control of row.controls) control.disabled = Boolean(next.error) || isDemo();
    }
  }

  // --- Appearance ----------------------------------------------------------------------------------

  /** The palette (Requirements: 53): a choice, saved at once and applied on this device at once, on the others at their next page. */
  function paletteRow(): Row<"appearance.palette"> {
    const id = nextId("palette");
    const select = h(
      "select",
      { id, onchange: () => save("appearance.palette", select.value as (typeof PALETTES)[number]) },
      ...PALETTES.map((p) => h("option", { value: p }, paletteName(p))),
    );
    const { el, note, saved } = rowFrame(configOption("appearance.palette").label(), id, select);
    return {
      key: "appearance.palette",
      el,
      note,
      hint: [t("settings.paletteHint")],
      saved,
      controls: [select],
      fill(value) {
        select.value = value;
      },
    };
  }

  /**
   * The font (Requirements: 53), like the palette: on every device. Each choice is written in its
   * own font, so the list shows them (where the browser draws options with their own styles), and
   * the select shows the one chosen in it. Only the font in use is downloaded elsewhere, so here
   * each font's regular face is loaded first: without it, an option falls back to another font.
   */
  function fontRow(): Row<"appearance.font"> {
    const id = nextId("font");
    const family = (f: string) => `"${fontFamily(f as (typeof FONTS)[number])}", var(--font-mono)`;
    const show = () => (select.style.fontFamily = family(select.value));
    const select = h(
      "select",
      { id, onchange: () => (show(), save("appearance.font", select.value as (typeof FONTS)[number])) },
      ...FONTS.map((f) => h("option", { value: f, style: `font-family: ${family(f)}` }, fontName(f))),
    );
    if ("fonts" in document) for (const f of FONTS) void document.fonts.load(`1em "${fontFamily(f)}"`, fontName(f)).catch(() => {});
    const { el, note, saved } = rowFrame(configOption("appearance.font").label(), id, select);
    return {
      key: "appearance.font",
      el,
      note,
      hint: [t("settings.fontHint")],
      saved,
      controls: [select],
      fill(value) {
        select.value = value;
        show();
      },
    };
  }

  /**
   * How dates and numbers are shown (Requirements: 54), on every device like the palette: ISO
   * and plain by default, or the language's own forms. Each choice shows today, or a number, in its form.
   * Also when images of other sites are loaded (Requirements: 69), a choice as well.
   */
  function formatRow<K extends "appearance.dates" | "appearance.numbers" | "external-images">(key: K, label: string, choices: [ConfigValues[K], string][], hint: string): Row<K> {
    const id = nextId(key.replace(".", "-"));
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
        // In a demo they are never loaded by themselves, whatever config.yaml says (server/settings.ts).
        select.value = key === "external-images" && isDemo() ? "tap" : value;
      },
    };
  }

  /**
   * The interface's language (Requirements: 54), on every device like the palette: each named in
   * itself. A tag written by hand in config.yaml (`en-GB`) is kept, shown as its language. A
   * change draws this page again in it.
   */
  function languageRow(): Row<"appearance.language"> {
    const id = nextId("language");
    const select = h(
      "select",
      { id, onchange: () => save("appearance.language", select.value) },
      ...LANGUAGES.map((l) => h("option", { value: l, lang: l }, LANGUAGE_NAMES[l])),
    );
    const { el, note, saved } = rowFrame(configOption("appearance.language").label(), id, select);
    return {
      key: "appearance.language",
      el,
      note,
      hint: [t("settings.languageHint")],
      saved,
      controls: [select],
      fill(value) {
        const base = baseLanguage(value);
        // A regional tag of a language listed: shown as that language, kept until another is chosen.
        if (value !== base && !select.querySelector(`option[value="${CSS.escape(value)}"]`)) {
          select.append(h("option", { value }, `${LANGUAGE_NAMES[base as Language] ?? base} (${value})`));
        }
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
          showMark(frame.saved, "saved");
        },
      },
      ...TEXT_SIZES.map((size) => h("option", { value: size }, textSizeName(size))),
    );
    select.value = savedTextSize();
    const frame = rowFrame(t("settings.textSize"), id, select);
    frame.note.textContent = t("settings.textSizeHint");
    frame.el.dataset.setting = "text-size";
    return frame.el;
  }

  /** The width of the text column, on this device only, as the text size is. */
  function contentWidthRow(): HTMLElement {
    const id = nextId("content-width");
    const select = h(
      "select",
      {
        id,
        onchange: () => {
          setContentWidth(select.value as ContentWidth);
          showMark(frame.saved, "saved");
        },
      },
      ...CONTENT_WIDTHS.map((width) => h("option", { value: width }, contentWidthName(width))),
    );
    select.value = savedContentWidth();
    const frame = rowFrame(t("settings.width"), id, select);
    frame.note.textContent = t("settings.widthHint");
    frame.el.dataset.setting = "content-width";
    return frame.el;
  }

  /** Whether the editor's toolbar shows, on this device only: its own last button hides it too (toolbar.ts). */
  function editorToolbarRow(): HTMLElement {
    const input = toggle(t("settings.toolbar"), () => {
      setToolbarShown(input.checked);
      showMark(frame.saved, "saved");
    });
    input.checked = toolbarShown();
    const frame = rowFrame(t("settings.toolbar"), null, input);
    frame.note.textContent = t("settings.toolbarHint");
    frame.el.dataset.setting = "editor-toolbar";
    return frame.el;
  }

  // --- Notifications -------------------------------------------------------------------------------

  // A demo has no notifications (Requirements: 56): its group is hidden, and this device is not asked.
  const device: NotificationRows = isDemo()
    ? { rows: [], dailyChanged: () => {}, remindersChanged: () => {} }
    : notificationRows(isInstalled(), (zone) => {
        notifications.hint = dailyHint(zone);
        if (state) showNote(notifications as Row, null);
      });

  function dailyHint(zone?: string): (Node | string)[] {
    return [zone ? t("settings.dailyHintZone", { zone }) : t("settings.dailyHint")];
  }

  function notificationsRow(): Row<"notifications.time"> {
    const timeId = nextId("time");
    const on = toggle(t("settings.daily"), () => {
      timeRow.hidden = !on.checked;
      if (on.checked && !time.value) time.value = configOption("notifications.time").default;
      save("notifications.time", on.checked ? time.value : "off");
    });
    const time = h("input", { id: timeId, type: "time", class: "settings-time", onchange: () => time.value && save("notifications.time", time.value) });
    const timeRow = h("div", { class: "settings-sub settings-sub-inline" }, h("label", { for: timeId, class: "settings-sub-label" }, t("settings.time")), time);
    const { el, note, saved } = rowFrame(t("settings.daily"), null, on, [timeRow]);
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
    const on = toggle(t("settings.reminders"), () => {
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
      h("label", { for: id, class: "settings-sub-label" }, t("settings.before")),
      h("span", { class: "settings-number-field" }, input, h("span", { class: "muted" }, t("settings.minutesUnit"))),
    );
    const frame = rowFrame(t("settings.reminders"), null, on, [leadRow]);
    const row: Row<"notifications.remind"> = {
      key: "notifications.remind",
      ...frame,
      hint: [t("settings.remindersHint", { example: "[due: 2026-12-15 14:30]" })],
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
      if (n === null) showNote(row as Row, t("settings.giveHint", { hint: configOption("notifications.remind").hint() }), true);
      else save("notifications.remind", n);
    });
    return row;
  }

  // --- Notes ---------------------------------------------------------------------------------------

  function templatesRow(): HTMLElement {
    const summary = h("span", { class: "settings-note" }, t("settings.templatesHint"));
    const count = h("span", { class: "settings-value" });
    void api<{ templates: string[] }>("GET", "/api/templates").then(
      ({ templates }) => {
        const names = ["Default", "Journal", ...templates.filter((t) => t !== "Default" && t !== "Journal")];
        summary.textContent = names.join(", ");
        count.textContent = String(names.length);
      },
      () => {},
    );
    return linkRow(TEMPLATES_PAGE, t("settings.templates"), summary, count);
  }

  function journalRow(): Row<"journal.folder"> {
    const folderId = nextId("journal-folder");
    const on = toggle(configOption("journal.folder").label(), () => {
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
    const folderRow = h("div", { class: "settings-sub" }, h("label", { for: folderId, class: "settings-sub-label" }, t("settings.folder")), folder);
    const { el, note, saved } = rowFrame(configOption("journal.folder").label(), null, on, [folderRow]);
    return {
      key: "journal.folder",
      el,
      note,
      hint: [t("settings.journalHint")],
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
    const on = toggle(configOption("math.enabled").label(), () => save("math.enabled", on.checked));
    const { el, note, saved } = rowFrame(configOption("math.enabled").label(), null, on);
    return {
      key: "math.enabled",
      el,
      note,
      hint: [t("settings.mathHint")],
      saved,
      controls: [on],
      fill(value) {
        on.checked = value;
      },
    };
  }

  /** Mermaid diagrams (Requirements: 46): a switch, saved at once; off loses nothing, the blocks show as code. */
  function diagramsRow(): Row<"mermaid.enabled"> {
    const on = toggle(configOption("mermaid.enabled").label(), () => save("mermaid.enabled", on.checked));
    const { el, note, saved } = rowFrame(configOption("mermaid.enabled").label(), null, on);
    return {
      key: "mermaid.enabled",
      el,
      note,
      hint: [t("settings.diagramsHint")],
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
      h("option", { value: CUSTOM }, t("settings.mapsCustom")),
    );
    const url = h("input", { id: urlId, type: "url", spellcheck: "false", autocapitalize: "off", enterkeyhint: "done", placeholder: "https://…{lat}…{lon}" });
    commitOnEnter(url, () => {
      if (url.value.trim()) save("maps", url.value.trim());
    });
    const customRow = h(
      "div",
      { class: "settings-sub" },
      h("label", { for: urlId, class: "settings-sub-label" }, t("settings.mapsAddress")),
      url,
      h("p", { class: "settings-note" }, t("settings.mapsAddressHint", { lat: "{lat}", lon: "{lon}" })),
    );
    const { el, note, saved } = rowFrame(t("settings.maps"), selectId, select, [customRow]);
    return {
      key: "maps",
      el,
      note,
      hint: [t("settings.mapsHint", { example: "[location: …]" })],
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

  /** The Map widget (Requirements: 67): a switch, saved at once; off, nothing is asked of the maps' provider and widgets list the places. */
  function mapWidgetRow(): Row<"map-widget.enabled"> {
    const on = toggle(configOption("map-widget.enabled").label(), () => save("map-widget.enabled", on.checked));
    const { el, note, saved } = rowFrame(configOption("map-widget.enabled").label(), null, on);
    return {
      key: "map-widget.enabled",
      el,
      note,
      hint: [t("settings.mapWidgetHint")],
      saved,
      controls: [on],
      fill(value) {
        on.checked = value;
      },
    };
  }

  /**
   * Where the map's images come from: OpenStreetMap, or an address, with the credit that goes with
   * it: an option of its own, inside this row and shown only with an address.
   */
  function mapTilesRows(): [Row<"map-widget.tiles">, Row<"map-widget.attribution">] {
    const [selectId, urlId, creditId] = [nextId("map-tiles"), nextId("map-tiles-url"), nextId("map-credit")];
    const CUSTOM = "custom";
    const select = h(
      "select",
      {
        id: selectId,
        onchange: () => {
          customRow.hidden = select.value !== CUSTOM;
          if (select.value !== CUSTOM) save("map-widget.tiles", select.value);
          else url.focus();
        },
      },
      h("option", { value: DEFAULT_TILES_URL }, "OpenStreetMap"),
      h("option", { value: CUSTOM }, t("settings.mapsCustom")),
    );
    const url = h("input", { id: urlId, type: "text", inputmode: "url", spellcheck: "false", autocapitalize: "off", enterkeyhint: "done", placeholder: "https://…/{z}/{x}/{y}.png" });
    commitOnEnter(url, () => {
      if (url.value.trim()) save("map-widget.tiles", url.value.trim());
    });
    const credit = h("input", { id: creditId, type: "text", maxlength: MAX_CREDIT_LENGTH, spellcheck: "false", enterkeyhint: "done" });
    commitOnEnter(credit, () => save("map-widget.attribution", credit.value.trim()));
    const creditNote = h("p", { class: "settings-note" });
    const creditSaved = h("span", { class: "settings-saved", role: "status" });
    const creditRow = h("div", { class: "settings-sub" }, h("label", { for: creditId, class: "settings-sub-label" }, configOption("map-widget.attribution").label(), creditSaved), credit, creditNote);
    const customRow = h(
      "div",
      { class: "settings-sub" },
      h("label", { for: urlId, class: "settings-sub-label" }, t("settings.mapsAddress")),
      url,
      h("p", { class: "settings-note" }, t("settings.mapTilesAddressHint", { z: "{z}", x: "{x}", y: "{y}" })),
      creditRow,
    );
    const { el, note, saved } = rowFrame(configOption("map-widget.tiles").label(), selectId, select, [customRow]);
    return [
      {
        key: "map-widget.tiles",
        el,
        note,
        hint: [t("settings.mapTilesHint")],
        saved,
        controls: [select, url],
        pending: () => (document.activeElement === url && url.value.trim() ? url.value.trim() : undefined),
        fill(value) {
          const known = value === DEFAULT_TILES_URL;
          select.value = known ? value : CUSTOM;
          url.value = known ? "" : value;
          customRow.hidden = known;
        },
      },
      {
        key: "map-widget.attribution",
        el: creditRow,
        note: creditNote,
        hint: [t("settings.mapCreditHint")],
        saved: creditSaved,
        controls: [credit],
        pending: () => (document.activeElement === credit ? credit.value.trim() : undefined),
        fill(value) {
          credit.value = value;
        },
      },
    ];
  }

  // --- Agents and API access ----------------------------------------------------------------------

  /**
   * What turning an interface off revokes, as the confirmation says it: the tokens made only for
   * it, those made for both (which keep the other), and for MCP the connected apps.
   */
  async function offMessage(iface: "mcp" | "rest"): Promise<string> {
    const [{ tokens }, { grants }] = await Promise.all([
      api<{ tokens: { interfaces: string[] }[] }>("GET", "/api/tokens"),
      api<{ grants: { interfaces: string[] }[] }>("GET", "/api/oauth/grants"),
    ]);
    const only = tokens.filter((t) => t.interfaces.length === 1 && t.interfaces[0] === iface).length;
    const both = tokens.filter((t) => t.interfaces.length > 1 && t.interfaces.includes(iface)).length;
    const apps = grants.filter((g) => g.interfaces.includes(iface)).length;
    const mcp = iface === "mcp";
    return [
      mcp ? t("settings.offMcp") : t("settings.offRest"),
      only && apps
        ? t("settings.offRevokedBoth", { tokens: t("settings.offTokens", { count: only }), apps: t("settings.offApps", { count: apps }) })
        : only
          ? t("settings.offRevokedTokens", { count: only })
          : apps
            ? t("settings.offRevokedApps", { count: apps })
            : "",
      both ? (mcp ? t("settings.offBothRest", { count: both }) : t("settings.offBothMcp", { count: both })) : "",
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
    const label = configOption(key).label();
    const iface = key === "mcp.enabled" ? "mcp" : "rest";
    // Where clients reach it: this page's own address (so the right one behind a proxy too).
    const address = `${location.origin}${iface === "mcp" ? "/api/mcp" : "/api/v1"}`;
    const on = toggle(label, async () => {
      if (on.checked) return save(key, true);
      on.checked = true; // Until confirmed.
      let message: string;
      try {
        message = await offMessage(iface);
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
        " ",
        ...tNodes("settings.accessAddress", {
          address: h("code", { class: "settings-address" }, address),
          account: h("a", { href: "/settings/account", "data-nav": true }, t("menu.account")),
        }),
      ],
      saved,
      controls: [on],
      fill(value) {
        on.checked = value;
      },
    };
    return row;
  }

  // --- Shared folders ------------------------------------------------------------------------------

  /** Shared folders (Requirements: 55): a switch, saved at once; off, nothing syncs and the other sides cannot reach this one. */
  function sharingRow(): Row<"sharing.enabled"> {
    const on = toggle(configOption("sharing.enabled").label(), () => save("sharing.enabled", on.checked));
    const { el, note, saved } = rowFrame(configOption("sharing.enabled").label(), null, on);
    return {
      key: "sharing.enabled",
      el,
      note,
      hint: [t("settings.sharingHint")],
      saved,
      controls: [on],
      fill(value) {
        on.checked = value;
      },
    };
  }

  /** This instance's name, as the other side of a shared folder shows it; empty, its address. */
  function instanceRow(): Row<"instance.name"> {
    const id = nextId("instance-name");
    const input = h("input", { id, type: "text", maxlength: 60, spellcheck: "false", enterkeyhint: "done", placeholder: location.host });
    commitOnEnter(input, () => save("instance.name", input.value.trim()));
    // The field under the row, as the journal's folder: a name needs the width.
    const sub = h("div", { class: "settings-sub" }, h("label", { for: id, class: "settings-sub-label" }, t("rename.name")), input);
    const { el, note, saved } = rowFrame(configOption("instance.name").label(), null, null, [sub]);
    return {
      key: "instance.name",
      el,
      note,
      hint: [t("settings.instanceNameHint", { address: location.host })],
      saved,
      controls: [input],
      pending: () => (document.activeElement === input ? input.value.trim() : undefined),
      fill(value) {
        input.value = value;
      },
    };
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
      h("label", { for: boxId, class: "settings-sub-label" }, t("settings.ignoreNames")),
      names,
      h("p", { class: "settings-note" }, t("settings.ignoreHint")),
    );
    const { el, note, saved } = rowFrame(configOption("ignore").label(), null, open, [panel]);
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
        row.hint = [value.length ? value.join(", ") : t("settings.ignoreNone")];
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
      ...rowFrame(configOption(key).label(), id, h("span", { class: "settings-number-field" }, input, h("span", { class: "muted" }, unit))),
      hint: [hint],
      controls: [input],
      pending: () => (document.activeElement === input && read() !== null ? read()! : undefined),
      fill(value) {
        input.value = String(value);
      },
    };
    commitOnEnter(input, () => {
      const n = read();
      if (n === null) showNote(row as Row, t("settings.giveHint", { hint: configOption(key).hint() }), true);
      else save(key, n);
    });
    return row;
  }

  const palette = paletteRow();
  const font = fontRow();
  const language = languageRow();
  const sample = new Date(2026, 11, 17, 15, 4);
  const sampleDate = (dates: "iso" | "local") => withFormats({ dates }, () => formatDate(sample, { time: "minutes" }));
  const sampleNumber = (numbers: "plain" | "local") => withFormats({ numbers }, () => formatNumber(12345.6));
  const dates = formatRow(
    "appearance.dates",
    configOption("appearance.dates").label(),
    [
      ["iso", t("settings.datesIso")],
      ["local", t("settings.local")],
    ],
    t("settings.datesHint", { iso: sampleDate("iso"), local: sampleDate("local") }),
  );
  const numbers = formatRow(
    "appearance.numbers",
    configOption("appearance.numbers").label(),
    [
      ["plain", t("settings.numbersPlain")],
      ["local", t("settings.local")],
    ],
    t("settings.numbersHint", { plain: sampleNumber("plain"), local: sampleNumber("local") }),
  );
  const notifications = notificationsRow();
  const remind = remindRow();
  const journal = journalRow();
  const diagrams = diagramsRow();
  const math = mathRow();
  const external = formatRow(
    "external-images",
    configOption("external-images").label(),
    [
      ["show", t("settings.externalShow")],
      ["tap", t("settings.externalTap")],
    ],
    t("settings.externalHint"),
  );
  const maps = mapsRow();
  const mapWidget = mapWidgetRow();
  const [mapTiles, mapCredit] = mapTilesRows();
  const ignore = ignoreRow();
  const mcp = accessRow(
    "mcp.enabled",
    t("settings.mcpHint"),
  );
  const rest = accessRow(
    "rest.enabled",
    t("settings.restHint"),
  );
  const sharing = sharingRow();
  const instance = instanceRow();
  const interval = numberRow("history.interval", t("settings.minutesUnit"), t("settings.intervalHint"), 1, 1440);
  const maxAge = numberRow("history.max-age", t("settings.daysUnit"), t("settings.maxAgeHint"), 1, 36500);
  const keepDays = numberRow("bin.keep-days", t("settings.daysUnit"), t("settings.keepDaysHint"), 1, 36500);
  rows.push(...([palette, font, language, dates, numbers, notifications, remind, journal, diagrams, math, external, maps, mapWidget, mapTiles, mapCredit, ignore, mcp, rest, sharing, instance, interval, maxAge, keepDays] as Row[]));
  for (const row of rows) row.el.dataset.setting = row.key;

  /** A group of rows; `demo: false` hides it in a demo (client/demo.ts), which has no use for it. */
  const group = (title: string, ...items: (HTMLElement | { demo: false })[]) => {
    const id = nextId("group");
    const hidden = items.some((i) => !(i instanceof HTMLElement));
    return h(
      "section",
      { class: hidden ? "settings-group not-in-demo" : "settings-group", "aria-labelledby": id },
      h("h2", { id, class: "settings-group-title" }, title),
      h("div", { class: "settings-rows" }, ...items.filter((i): i is HTMLElement => i instanceof HTMLElement)),
    );
  };
  /** A row that is not one of the options, found by its id (settings-index.ts). */
  const found = (id: string, el: HTMLElement) => {
    el.dataset.setting = id;
    return el;
  };
  const storageLink = found("download", linkRow(STORAGE_PAGE, t("settings.downloadOrImport"), h("span", { class: "settings-note" }, t("settings.downloadOrImportHint"))));
  storageLink.classList.add("not-in-demo");

  const page = h(
    "div",
    { class: "settings" },
    message,
    isDemo() && messageBanner("notice", t("demo.settingsLocked"), { role: "note" }),
    group(t("settings.groupAppearance"), palette.el, font.el, textSizeRow(), contentWidthRow(), editorToolbarRow(), language.el, dates.el, numbers.el),
    group(t("settings.groupNotifications"), { demo: false }, notifications.el, remind.el, ...device.rows.map((el, i) => found(i ? "push-send" : "push", el))),
    group(t("settings.groupNotes"), found("templates", templatesRow()), journal.el, diagrams.el, math.el, external.el),
    group(t("settings.groupLocations"), maps.el, mapWidget.el, mapTiles.el),
    group(t("settings.groupFiles"), ignore.el),
    group(
      t("settings.groupHistory"),
      interval.el,
      maxAge.el,
      keepDays.el,
      storageLink,
    ),
    group(t("settings.groupAgents"), { demo: false }, mcp.el, rest.el),
    group(
      t("settings.groupSharing"),
      { demo: false },
      sharing.el,
      instance.el,
      found("shares", linkRow(SHARES_PAGE, t("shares.title"), h("span", { class: "settings-note" }, t("settings.sharesHint")))),
    ),
  );

  const loading = h("p", { class: "muted" }, t("common.loading"));
  const content = h("div", { class: "settings-page" }, loading);
  const find = settingsFind("settings", content);
  void api<ConfigState>("GET", "/api/config").then(
    (s) => {
      content.replaceChildren(page);
      show(s);
      setPalette(s.options["appearance.palette"].value);
      setFont(s.options["appearance.font"].value);
      setFormatChoice(s.options["appearance.dates"].value, s.options["appearance.numbers"].value);
      find.ready();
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
  const dispose = () => {
    savePending();
    find.dispose();
  };
  return { title: t("menu.settings"), content, actions: find.actions, onPop: find.onPop, dispose, onHide: savePending };
}
