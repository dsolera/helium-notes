import { api } from "./api";
import { setMapsUrl, setMapSource } from "./maps";
import type { MapSource } from "../shared/location";
import { setExternalImages } from "./external-images";
import { setDiagramsOn } from "./diagram-switch";
import { setMathOn } from "./math-switch";
import { setFont, setFormatChoice, setLanguageChoice, setPalette } from "./appearance";
import { noteUrl } from "../shared/links";
import { editWhenOpened } from "./edit-next";
import { localDate } from "../shared/values";
import type { ViewContext } from "./views";

/**
 * The journal calendar page (journal-view.ts), from the menu: content, not a setting, so a page
 * of its own (reserved in links.ts). Until 0.22, `/settings/journal`, which still leads here.
 */
export const JOURNAL_PAGE = "/calendar";

/**
 * The journal folder (null when the journal is off: no `journal.folder` in config.yaml) and
 * today's date, as the server sees them (`GET /api/journal`).
 */
export interface JournalInfo {
  folder: string | null;
  today: string;
  /** Where locations open (`maps` in config.yaml), kept by maps.ts. */
  maps?: string;
  /** Where a Map widget's images come from (`map-widget`), null while maps are off, kept by maps.ts. */
  mapWidget?: MapSource | null;
  /** When images of other sites are loaded (`external-images`), kept by external-images.ts. */
  externalImages?: string;
  /** Whether diagrams are drawn (`mermaid.enabled`), kept by diagram-switch.ts. */
  mermaid?: boolean;
  /** Whether math is typeset and calculations evaluated (`math.enabled`), kept by math-switch.ts. */
  math?: boolean;
  /** The app's colours (`appearance.palette`), kept by appearance.ts. */
  palette?: string;
  /** The app's font (`appearance.font`), kept by appearance.ts. */
  font?: string;
  /** The interface's language (`appearance.language`), kept by appearance.ts. */
  language?: string;
  /** How dates and numbers are shown (`appearance.dates`, `appearance.numbers`), kept by appearance.ts. */
  dates?: string;
  numbers?: string;
}

/** Called when the server's answer changed the language (main.ts draws the page again). */
let languageChanged: (() => void) | null = null;

export function onLanguageChanged(run: () => void): void {
  languageChanged = run;
}

/**
 * The journal folder as last answered, kept on this device (localStorage, cleared by the session
 * wipe), so Today works offline after the app was closed (Requirements: 25, 34).
 */
const FOLDER_KEY = "helium:journal-folder";

function storedFolder(): string | null | undefined {
  try {
    const raw = localStorage.getItem(FOLDER_KEY);
    return raw === null ? undefined : (JSON.parse(raw) as string | null);
  } catch {
    return undefined;
  }
}

function storeFolder(folder: string | null): void {
  try {
    localStorage.setItem(FOLDER_KEY, JSON.stringify(folder));
  } catch {
    // Storage unavailable: Today offline only within this page.
  }
}

/**
 * The last answer, for the Today button's highlight, and if the server cannot be asked; at first
 * the folder kept on this device, with this device's date, until the server answers.
 */
let known: JournalInfo | null = (() => {
  const folder = storedFolder();
  return folder === undefined ? null : { folder, today: localDate(new Date()) };
})();

/** Today's entry path, as far as already known (no request): null before the first answer, or when off. */
export function knownTodayPath(): string | null {
  return known?.folder ? `${known.folder}/${known.today}` : null;
}

/** The journal folder and today's date as last answered, or null before the first answer (no request). */
export function knownJournal(): JournalInfo | null {
  return known;
}

/**
 * Whether the journal is on, as far as already known (no request). Off until the server has
 * answered once, so Today and Journal never show for a journal that is not there.
 */
export function journalKnownOn(): boolean {
  return Boolean(known?.folder);
}

// The buttons of the first page follow the folder kept on the device, before the server answers.
if (typeof document !== "undefined") queueMicrotask(() => reflect());

/**
 * Shows or hides what only makes sense with a journal (Today, the menu's Journal: `.needs-journal`),
 * through a class on the page's root, so the buttons already on screen follow at once.
 */
function reflect(): void {
  document.documentElement.classList.toggle("journal-on", journalKnownOn());
}

/**
 * Asks the server for the journal folder and today's date. Offline, the last answer (kept on the
 * device; off when there was none) with this device's date: Today opens that entry as any note
 * offline (note-view.ts: its kept copy, or a new entry from the journal template kept here).
 * Run at every navigation (main.ts), so a change to config.yaml shows without a reload.
 */
export async function journalInfo(): Promise<JournalInfo> {
  try {
    known = await api<JournalInfo>("GET", "/api/journal");
    storeFolder(known.folder);
    setMapsUrl(known.maps);
    setMapSource(known.mapWidget);
    setExternalImages(known.externalImages);
    setDiagramsOn(known.mermaid);
    setMathOn(known.math);
    setPalette(known.palette);
    setFont(known.font);
    setFormatChoice(known.dates, known.numbers);
    // Another language than this device's copy: the page is drawn again in it.
    if (await setLanguageChoice(known.language)) languageChanged?.();
  } catch {
    known = { folder: known?.folder ?? null, today: localDate(new Date()) };
  }
  reflect();
  return known;
}

/**
 * Today (Requirements: 25): opens today's journal entry in the editor, ready to write. When there
 * is none yet, the note view starts it from the journal template and saves it at once, typed in
 * or not (Discard deletes it).
 * With the journal off, the calendar page, which says how to turn it on.
 */
export async function openToday(ctx: ViewContext): Promise<void> {
  const { folder, today } = await journalInfo();
  if (!folder) return ctx.navigate(JOURNAL_PAGE);
  const path = `${folder}/${today}`;
  editWhenOpened(path, { fresh: false });
  ctx.navigate(noteUrl(path));
}
