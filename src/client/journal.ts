import { api } from "./api";
import { DEFAULT_JOURNAL_FOLDER } from "../shared/journal";
import { noteUrl } from "../shared/links";
import { localDate } from "../shared/values";
import type { ViewContext } from "./views";

/** The journal folder and today's date, as the server sees them (`GET /api/journal`). */
export interface JournalInfo {
  folder: string;
  today: string;
}

/** The last answer, for the Today button's highlight, and if the server cannot be asked. */
let known: JournalInfo | null = null;

/** Today's entry path, as far as already known (no request): null before the first answer. */
export function knownTodayPath(): string | null {
  return known && `${known.folder}/${known.today}`;
}

/**
 * Asks the server for the journal folder and today's date. Offline, the last answer (or the
 * default folder) with this device's date: the note then reports that it cannot be loaded.
 */
export async function journalInfo(): Promise<JournalInfo> {
  try {
    known = await api<JournalInfo>("GET", "/api/journal");
  } catch {
    known = { folder: known?.folder ?? DEFAULT_JOURNAL_FOLDER, today: localDate(new Date()) };
  }
  return known;
}

/**
 * Today (Requirements: 25): opens today's journal entry. When there is none yet, the note view
 * starts it from the journal template, and the file is only created once something is written.
 */
export async function openToday(ctx: ViewContext): Promise<void> {
  const { folder, today } = await journalInfo();
  ctx.navigate(noteUrl(`${folder}/${today}`));
}
