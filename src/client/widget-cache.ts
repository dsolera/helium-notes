/**
 * Widgets' last results on this device (decisions.md, "Widgets drawn at once"): a note's widgets
 * are drawn from them the moment the note is, then fetched again and redrawn only if they
 * changed; offline, they are shown read only. Kept in memory for drawing without waiting, and in
 * IndexedDB with the note (offline-notes.ts), dropped with it and wiped with the session.
 *
 * `loadKeptWidgets` is awaited with the note, before it is drawn; `keptWidget` is then
 * synchronous.
 */
import { keepWidgets, keptWidgets, type KeptWidget, type NoteStore } from "./offline-notes";

const memory = new Map<string, Record<string, KeptWidget>>();

/** A widget's key in its note: its kind, settings and text, so an edited widget never shows another's results. */
export function widgetKey(el: HTMLElement): string {
  return `${el.dataset.kind ?? ""}\n${el.dataset.info ?? ""}\n${el.dataset.query ?? ""}`;
}

/** Reads the last results of the widgets in the note at `path` into memory (once per note). */
export async function loadKeptWidgets(path: string, store?: NoteStore): Promise<void> {
  if (memory.has(path)) return;
  const kept = await keptWidgets(path, store);
  if (!memory.has(path)) memory.set(path, kept?.widgets ?? {});
}

/** Whether the last results of the widgets in the note at `path` are in memory (loadKeptWidgets has run). */
export function keptWidgetsLoaded(path: string): boolean {
  return memory.has(path);
}

/** A widget's last results, if this device has them in memory. */
export function keptWidget(path: string, key: string): KeptWidget | null {
  return memory.get(path)?.[key] ?? null;
}

/** Keeps a widget's results, just fetched, in memory and on the device. */
export function keepWidget(path: string, key: string, body: unknown, store?: NoteStore, now = Date.now()): void {
  const widgets = { ...memory.get(path), [key]: { body, kept: now } };
  memory.set(path, widgets);
  void keepWidgets({ path, widgets }, store);
}

/**
 * Forgets the results of widgets no longer in the note (edited or removed), so they do not pile
 * up. Written with the next results kept.
 */
export function retainWidgets(path: string, keys: Set<string>): void {
  const widgets = memory.get(path);
  if (!widgets) return;
  for (const key of Object.keys(widgets)) if (!keys.has(key)) delete widgets[key];
}

/** Forgets what is in memory: the session wipe (wipe.ts), and tests. */
export function clearWidgetMemory(): void {
  memory.clear();
}
