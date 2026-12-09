/**
 * The Settings page (`/settings/config`): the options of config.yaml, as a form. The file stays
 * the one place they are kept: the page reads it (`GET /api/config`) and saves to it
 * (`PATCH /api/config`), which changes only the options changed and keeps the file's comments
 * (server/config-file.ts). A value equal to the default takes the option out of the file, back to
 * its commented-out example. Environment variables are the container's: not on the page. The
 * page's words never name config.yaml or its option keys: it speaks of settings.
 */
import { api, ApiError, errorMessage } from "./api";
import { h } from "./dom";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { journalInfo } from "./journal";
import { showToast } from "./toast";
import { TEMPLATES_PAGE } from "./template-view";
import type { NoteEntry, View } from "./views";
import {
  configOption,
  MAP_CHOICES,
  type ConfigKey,
  type ConfigOptionState,
  type ConfigState,
  type ConfigValues,
} from "../shared/config-options";

/** One option's part of the form: its controls, and how to read and fill them. */
interface Control<K extends ConfigKey = ConfigKey> {
  key: K;
  body: Node[];
  read: () => ConfigValues[K];
  fill: (value: ConfigValues[K]) => void;
}

let fields = 0;

function radio(name: string, label: string, onchange: () => void): { el: HTMLLabelElement; input: HTMLInputElement } {
  const input = h("input", { type: "radio", name, onchange });
  return { el: h("label", { class: "choice" }, input, h("span", {}, label)), input };
}

function journalControl(changed: () => void): Control<"journal.folder"> {
  const id = `settings-field-${++fields}`;
  const on = h("input", { type: "checkbox", onchange: () => (sync(), changed()) });
  const folder = h("input", { id, type: "text", autocapitalize: "sentences", spellcheck: "false", oninput: changed });
  const folderField = h("div", { class: "field" }, h("label", { for: id }, "Folder, inside the notes folder"), folder);
  suggestFolders(folder, api<{ notes: NoteEntry[] }>("GET", "/api/notes").then(({ notes }) => folderOptions(notes.map((n) => n.path))));
  function sync(): void {
    folderField.hidden = !on.checked;
    if (on.checked && !folder.value.trim()) folder.value = "Journal";
  }
  return {
    key: "journal.folder",
    body: [
      h("p", {}, "One note per day, opened by Today. New entries start from the Journal template."),
      h("label", { class: "choice" }, on, h("span", {}, "Keep a journal")),
      folderField,
    ],
    read: () => (on.checked ? folder.value.trim().replace(/^\/+|\/+$/g, "") || null : null),
    fill(value) {
      on.checked = value !== null;
      folder.value = value ?? "";
      sync();
    },
  };
}

function ignoreControl(changed: () => void): Control<"ignore"> {
  const id = `settings-field-${++fields}`;
  const names = h("textarea", { id, rows: "4", spellcheck: "false", autocapitalize: "off", oninput: changed });
  return {
    key: "ignore",
    body: [
      h("p", {}, "Files and folders not listed, indexed or opened. One name per line, matched at any depth; * and ? match any text. Names starting with a dot are always skipped."),
      h("div", { class: "field" }, h("label", { for: id }, "Names"), names),
    ],
    read: () => names.value.split("\n").map((n) => n.trim()).filter(Boolean),
    fill: (value) => void (names.value = value.join("\n")),
  };
}

function mapsControl(changed: () => void): Control<"maps"> {
  const name = `settings-maps-${++fields}`;
  const choices = MAP_CHOICES.map((m) => ({ ...radio(name, m.name, () => (sync(), changed())), url: m.url }));
  const other = radio(name, "Another address", () => (sync(), changed()));
  const url = h("input", { type: "url", spellcheck: "false", autocapitalize: "off", "aria-label": "Map address", oninput: changed });
  function sync(): void {
    url.hidden = !other.input.checked;
  }
  return {
    key: "maps",
    body: [
      h("p", {}, "Where a [location: …] opens, in view mode. In another address, {lat} and {lon} stand for the place."),
      h("div", { class: "choices", role: "radiogroup", "aria-label": "Maps" }, ...choices.map((c) => c.el), other.el, url),
    ],
    read: () => choices.find((c) => c.input.checked)?.url ?? url.value.trim(),
    fill(value) {
      const known = choices.find((c) => c.url === value);
      for (const c of choices) c.input.checked = c === known;
      other.input.checked = !known;
      url.value = known ? "" : value;
      sync();
    },
  };
}

function notificationsControl(changed: () => void): Control<"notifications.time"> {
  const name = `settings-time-${++fields}`;
  const at = radio(name, "Every day at", () => (sync(), changed()));
  const off = radio(name, "Off", () => (sync(), changed()));
  const time = h("input", { type: "time", "aria-label": "Time", oninput: changed });
  function sync(): void {
    time.disabled = off.input.checked;
    if (at.input.checked && !time.value) time.value = configOption("notifications.time").default;
  }
  return {
    key: "notifications.time",
    body: [
      h("p", {}, "The notification of tasks due, in the server's time zone, to the devices that turned it on in Account."),
      h("div", { class: "choices", role: "radiogroup", "aria-label": "Notifications of tasks due" }, h("div", { class: "choice-row" }, at.el, time), off.el),
    ],
    read: () => (off.input.checked ? "off" : time.value || "off"),
    fill(value) {
      off.input.checked = value === "off";
      at.input.checked = value !== "off";
      time.value = value === "off" ? "" : value;
      sync();
    },
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function settingsView(): View {
  let state: ConfigState | null = null;
  /** Options the "Use the default" button was pressed for: taken out of the file, invalid ones too. */
  const resets = new Set<ConfigKey>();
  const message = h("p", { class: "error", role: "alert" });
  const save = h("button", { type: "submit", class: "primary" }, "Save");
  const discard = h("button", { type: "button", onclick: () => state && show(state) }, "Discard");
  const bar = h("div", { class: "dialog-actions settings-save" }, discard, save);

  const changed = () => {
    // Always shown; usable only while something is changed (and the settings can be saved).
    save.disabled = discard.disabled = !state || Boolean(state.error) || !changes().length;
    // "Use the default" shows while an option is not at its default, or its saved value is not valid.
    for (const control of controls) {
      const reset = sections.get(control.key)?.reset;
      const invalid = state?.options[control.key].invalid && !resets.has(control.key);
      if (reset) reset.hidden = !state || (same(control.read(), configOption(control.key).default) && !invalid);
    }
  };
  const controls: Control[] = [
    journalControl(changed),
    ignoreControl(changed),
    mapsControl(changed),
    notificationsControl(changed),
  ] as Control[];
  const sections = new Map<ConfigKey, { error: HTMLElement; reset: HTMLButtonElement }>();

  const form = h(
    "form",
    { class: "settings", novalidate: true },
    ...controls.map((control) => {
      const option = configOption(control.key);
      const headingId = `settings-${option.key.replace(".", "-")}`;
      const error = h("p", { class: "error", role: "alert" });
      const reset = h("button", { type: "button", class: "settings-reset", hidden: true }, "Use the default");
      reset.addEventListener("click", () => {
        control.fill(structuredClone(option.default));
        resets.add(control.key);
        changed();
      });
      sections.set(control.key, { error, reset });
      return h(
        "section",
        { "aria-labelledby": headingId },
        h("h2", { id: headingId }, option.label),
        ...control.body,
        error,
        reset,
      );
    }),
    message,
    bar,
  );

  /** What saving would do: the options to write, and those to take out (their value is the default). */
  function changes(): { key: ConfigKey; value: unknown; reset: boolean }[] {
    if (!state) return [];
    const out: { key: ConfigKey; value: unknown; reset: boolean }[] = [];
    for (const control of controls) {
      const value = control.read();
      const current = state.options[control.key] as ConfigOptionState;
      const isDefault = same(value, configOption(control.key).default);
      if (isDefault ? current.set || (current.invalid && resets.has(control.key)) : !same(value, current.value)) out.push({ key: control.key, value, reset: isDefault });
    }
    return out;
  }

  function show(next: ConfigState): void {
    state = next;
    resets.clear();
    message.textContent = next.error
      ? `The settings file in the data folder cannot be read, so the defaults are in use and nothing can be saved here until it is fixed by hand: ${next.error}`
      : "";
    for (const control of controls) {
      const option = next.options[control.key] as ConfigOptionState;
      control.fill(structuredClone(option.value) as never);
      sections.get(control.key)!.error.textContent = option.invalid ? `The saved value is not valid, so the default is in use. ${configOption(control.key).hint}.` : "";
    }
    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>("input, textarea, button").forEach((el) => {
      el.disabled = Boolean(next.error);
    });
    // Disabled controls (the time while off) follow their choice again.
    if (!next.error) for (const control of controls) control.fill(control.read() as never);
    changed();
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void submit();
  });

  async function submit(): Promise<void> {
    if (!state) return;
    const list = changes();
    if (!list.length) return;
    message.textContent = "";
    for (const { error } of sections.values()) error.textContent = "";
    save.disabled = true;
    try {
      const next = await api<ConfigState>("PATCH", "/api/config", {
        etag: state.etag,
        set: Object.fromEntries(list.filter((c) => !c.reset).map((c) => [c.key, c.value])),
        reset: list.filter((c) => c.reset).map((c) => c.key),
      });
      show(next);
      showToast("Settings saved.");
      void journalInfo();
    } catch (err) {
      if (err instanceof ApiError && err.code === "config_changed") {
        show(err.data.state as ConfigState);
        message.textContent = "The settings were changed elsewhere meanwhile: they are shown as they are now, and nothing was saved. Make your changes again.";
      } else if (err instanceof ApiError && typeof err.data.key === "string" && sections.has(err.data.key as ConfigKey)) {
        sections.get(err.data.key as ConfigKey)!.error.textContent = `${configOption(err.data.key as ConfigKey).hint}.`;
      } else if (err instanceof ApiError && err.code === "config_invalid") {
        message.textContent = "The settings file in the data folder cannot be read, so nothing was saved. Fix it by hand, then reload this page.";
      } else if (err instanceof ApiError && (err.code === "config_unsupported" || err.code === "edit_failed")) {
        message.textContent = "The settings file in the data folder is written in a way this page cannot change safely, so nothing was saved. Change it by hand.";
      } else {
        message.textContent = errorMessage(err);
      }
    } finally {
      changed();
    }
  }

  // Templates are files of their own, not settings: a page of their own, linked from here.
  const templates = h(
    "section",
    { class: "settings settings-templates", "aria-labelledby": "settings-templates" },
    h("h2", { id: "settings-templates" }, "Templates"),
    h("p", {}, "What new notes and journal entries start from."),
    h("a", { href: TEMPLATES_PAGE, "data-nav": true, class: "button-link" }, "Edit templates"),
  );
  const loading = h("p", { class: "muted" }, "Loading…");
  const content = h("div", { class: "settings-page" }, loading);
  void api<ConfigState>("GET", "/api/config").then(
    (s) => {
      content.replaceChildren(form, templates);
      show(s);
    },
    (err) => (loading.textContent = errorMessage(err)),
  );
  return {
    title: "Settings",
    content,
    dispose() {
      if (changes().length && confirm("Save the changed settings before leaving?")) void submit();
    },
  };
}
