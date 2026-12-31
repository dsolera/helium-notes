/**
 * What can be found with "Find a setting" (settings-find.ts): every setting of the Settings and
 * Account pages, with the text it is found by. A new row on either page needs an entry here, with
 * its id in the row's `data-setting`, so that it is found from the other page too, and by other
 * words than its own (`settingsFind.words.*`).
 */
import { configOption, type ConfigKey } from "../shared/config-options";
import { t } from "../shared/i18n";
import { matchesWords } from "./match-words";

export type FindPage = "settings" | "account";

export const FIND_PAGES: Record<FindPage, { path: string; title: () => string }> = {
  settings: { path: "/settings/config", title: () => t("menu.settings") },
  account: { path: "/settings/account", title: () => t("menu.account") },
};

export interface Findable {
  /** The row's `data-setting` (a whole group's, where its rows come and go: devices, tokens). */
  id: string;
  page: FindPage;
  group: () => string;
  label: () => string;
  /** The line under it, when it says more than its name. */
  hint?: () => string;
  /** Other words for it, never shown. */
  words: () => string;
}

const setting = (key: ConfigKey, group: () => string, words: () => string, hint?: () => string, label = configOption(key).label): Findable => ({
  id: key,
  page: "settings",
  group,
  label,
  hint,
  words,
});

const appearance = () => t("settings.groupAppearance");
const notifications = () => t("settings.groupNotifications");
const notes = () => t("settings.groupNotes");
const history = () => t("settings.groupHistory");
const agents = () => t("settings.groupAgents");
const sharing = () => t("settings.groupSharing");

/** In the order of the pages. */
export const FINDABLE: readonly Findable[] = [
  setting("appearance.palette", appearance, () => t("settingsFind.words.palette"), () => t("settings.paletteHint")),
  setting("appearance.font", appearance, () => t("settingsFind.words.font"), () => t("settings.fontHint")),
  { id: "text-size", page: "settings", group: appearance, label: () => t("settings.textSize"), hint: () => t("settings.textSizeHint"), words: () => t("settingsFind.words.textSize") },
  { id: "content-width", page: "settings", group: appearance, label: () => t("settings.width"), hint: () => t("settings.widthHint"), words: () => t("settingsFind.words.width") },
  { id: "editor-toolbar", page: "settings", group: appearance, label: () => t("settings.toolbar"), hint: () => t("settings.toolbarHint"), words: () => t("settingsFind.words.toolbar") },
  setting("appearance.language", appearance, () => t("settingsFind.words.language"), () => t("settings.languageHint")),
  setting("appearance.dates", appearance, () => t("settingsFind.words.dates")),
  setting("appearance.numbers", appearance, () => t("settingsFind.words.numbers")),
  setting("notifications.time", notifications, () => t("settingsFind.words.daily"), () => t("settings.dailyHint"), () => t("settings.daily")),
  setting("notifications.remind", notifications, () => t("settingsFind.words.reminders"), undefined, () => t("settings.reminders")),
  { id: "push", page: "settings", group: notifications, label: () => t("push.onThisDevice"), words: () => t("settingsFind.words.push") },
  { id: "push-send", page: "settings", group: notifications, label: () => t("push.sendNow"), words: () => t("settingsFind.words.push") },
  { id: "templates", page: "settings", group: notes, label: () => t("settings.templates"), hint: () => t("settings.templatesHint"), words: () => t("settingsFind.words.templates") },
  setting("journal.folder", notes, () => t("settingsFind.words.journal"), () => t("settings.journalHint")),
  setting("mermaid.enabled", notes, () => t("settingsFind.words.diagrams"), () => t("settings.diagramsHint")),
  setting("math.enabled", notes, () => t("settingsFind.words.math"), () => t("settings.mathHint")),
  setting("external-images", notes, () => t("settingsFind.words.externalImages"), () => t("settings.externalHint")),
  setting("maps", () => t("settings.groupLocations"), () => t("settingsFind.words.maps"), undefined, () => t("settings.maps")),
  setting("map-widget.enabled", () => t("settings.groupLocations"), () => t("settingsFind.words.mapWidget"), () => t("settings.mapWidgetHint")),
  setting("map-widget.tiles", () => t("settings.groupLocations"), () => t("settingsFind.words.mapTiles")),
  setting("map-widget.attribution", () => t("settings.groupLocations"), () => t("settingsFind.words.mapTiles"), () => t("settings.mapCreditHint")),
  setting("ignore", () => t("settings.groupFiles"), () => t("settingsFind.words.ignore"), () => t("settings.ignoreHint")),
  setting("history.interval", history, () => t("settingsFind.words.versions"), () => t("settings.intervalHint")),
  setting("history.max-age", history, () => t("settingsFind.words.versions"), () => t("settings.maxAgeHint")),
  setting("bin.keep-days", history, () => t("settingsFind.words.bin"), () => t("settings.keepDaysHint")),
  { id: "download", page: "settings", group: history, label: () => t("settings.downloadOrImport"), hint: () => t("settings.downloadOrImportHint"), words: () => t("settingsFind.words.download") },
  setting("mcp.enabled", agents, () => t("settingsFind.words.mcp"), () => t("settings.mcpHint")),
  setting("rest.enabled", agents, () => t("settingsFind.words.rest"), () => t("settings.restHint")),
  setting("sharing.enabled", sharing, () => t("settingsFind.words.sharing"), () => t("settings.sharingHint")),
  setting("instance.name", sharing, () => t("settingsFind.words.instance")),
  { id: "shares", page: "settings", group: sharing, label: () => t("shares.title"), hint: () => t("settings.sharesHint"), words: () => t("settingsFind.words.sharing") },
  { id: "devices", page: "account", group: () => t("account.devices"), label: () => t("account.devices"), hint: () => t("account.intro"), words: () => t("settingsFind.words.devices") },
  { id: "password", page: "account", group: () => t("account.login"), label: () => t("password.password"), hint: () => t("account.passwordHint"), words: () => t("settingsFind.words.password") },
  { id: "two-factor", page: "account", group: () => t("account.login"), label: () => t("twoFactor.title"), words: () => t("settingsFind.words.twoFactor") },
  { id: "tokens", page: "account", group: () => t("settings.groupAgents"), label: () => t("tokens.tokens"), hint: () => t("tokens.noneHint"), words: () => t("settingsFind.words.tokens") },
  { id: "storage", page: "account", group: () => t("account.data"), label: () => t("storage.title"), hint: () => t("account.storageHint"), words: () => t("settingsFind.words.storage") },
];

/** All the text a setting is found by. */
export function findText(f: Findable): string {
  return [f.label(), f.group(), f.hint?.() ?? "", f.words()].join(" ");
}

/** The settings of `page` found by `query`. */
export function findSettings(query: string, page: FindPage): Findable[] {
  return query.trim() ? FINDABLE.filter((f) => f.page === page && matchesWords(findText(f), query)) : [];
}

/** In the address of a page of settings, before a setting's id: shows that setting (settings-find.ts). */
export const FIND_HASH = "#find=";

/** The page a setting is on, by its id. */
export function settingPage(id: string): FindPage {
  return FINDABLE.find((f) => f.id === id)?.page ?? "settings";
}

/** The address that opens a setting, for what depends on it to lead there (setting-link.ts). */
export function settingUrl(id: string): string {
  return FIND_PAGES[settingPage(id)].path + FIND_HASH + id;
}
