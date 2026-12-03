/**
 * Receiving what other apps share (Requirements: 35, Android's share sheet). The service worker
 * keeps the shared title, text, link and files in the `share-inbox` cache and opens /share
 * (sw.ts); this page makes a new note of them, named by the date and time as New note names one,
 * at the top of the notes folder, with the files attached next to it, and opens it for editing.
 * Offline, the text becomes a quick note (quick-notes.ts); files need a connection.
 * See docs/decisions.md, "Sharing to Markling".
 */
import { api, errorMessage, NetworkError } from "./api";
import { withName } from "./attachment-names";
import { h } from "./dom";
import { attachmentMarkdown, noteUrl } from "../shared/links";
import { defaultNoteName } from "./new-note";
import { editWhenOpened } from "./edit-next";
import { createNumberedNote, keepQuickNote, quickNoteContent, wasSignedIn } from "./quick-notes";
import type { View, ViewContext } from "./views";

export const SHARE_PAGE = "/share";
const SHARE_CACHE = "share-inbox";

export interface Shared {
  title: string;
  text: string;
  url: string;
  files: File[];
}

/** What the service worker kept, or null when nothing is waiting. */
async function readShared(): Promise<Shared | null> {
  if (!("caches" in window)) return null;
  try {
    const cache = await caches.open(SHARE_CACHE);
    const meta = await cache.match("/share-inbox/meta");
    if (!meta) return null;
    const m = (await meta.json()) as { title?: string; text?: string; url?: string; files?: { name: string; type: string; key: string }[] };
    const files: File[] = [];
    for (const f of m.files ?? []) {
      const res = await cache.match(f.key);
      if (res) files.push(new File([await res.blob()], f.name, { type: f.type }));
    }
    return { title: m.title ?? "", text: m.text ?? "", url: m.url ?? "", files };
  } catch {
    return null;
  }
}

async function clearShared(): Promise<void> {
  if ("caches" in window) await caches.delete(SHARE_CACHE).catch(() => false);
}

const URL_ONLY = /^https?:\/\/\S+$/i;

/** A link's target, in angle brackets when it has characters that would end it. */
function linkTarget(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
}

/**
 * The note's text from what was shared, without the files. A web page from Chrome comes as its
 * title and its address (in `url`, or alone in `text`): a link with the title as its text. Text
 * with a title (a note from another app, an email's subject) gets the title as its heading.
 */
export function sharedMarkdown(s: Pick<Shared, "title" | "text" | "url">): string {
  const title = s.title.trim();
  let text = s.text.trim();
  let url = s.url.trim();
  if (!url && URL_ONLY.test(text)) [url, text] = [text, ""];
  if (url) text = text.replace(url, "").trim();
  const parts: string[] = [];
  if (url) parts.push(`[${(title || url).replace(/([[\]\\])/g, "\\$1")}](${linkTarget(url)})`);
  else if (title && text && !text.startsWith(title)) parts.push(`# ${title}`);
  else if (title && !text) parts.push(title);
  if (text) parts.push(text);
  return parts.join("\n\n");
}

/**
 * Offline (main.ts, before the "Cannot connect" screen): the text shared becomes a quick note,
 * sent once the server is back. Answers what to tell the user, or null when nothing was shared.
 */
export async function keepSharedOffline(): Promise<string | null> {
  const shared = await readShared();
  await clearShared();
  if (!shared) return null;
  const text = sharedMarkdown(shared);
  const kept = text && wasSignedIn() && keepQuickNote(text, Date.now());
  const files = shared.files.length;
  const lost = files ? ` ${files === 1 ? "The file was" : `The ${files} files were`} not kept: sharing files needs a connection.` : "";
  return kept ? `What you shared is kept as a quick note, saved once the server is back.${lost}` : `Nothing was kept: sharing needs a connection.`;
}

/**
 * The page the share opens: makes the note, then opens it for editing. Files are attached first
 * (the note's folder is all they need), so the note is written once, with their links. A file
 * that cannot be attached is reported, with a link to the note made from the rest.
 */
export function shareView(ctx: ViewContext): View {
  const status = h("p", { role: "status" }, "Saving what was shared…");
  const content = h("section", { class: "card narrow share" }, status);

  void (async () => {
    const shared = await readShared();
    if (!shared) {
      status.textContent = "Nothing was shared, or it was already saved.";
      content.append(h("p", {}, h("a", { href: "/", "data-nav": true }, "Home")));
      return;
    }
    const now = new Date();
    const base = defaultNoteName(now);
    const links: string[] = [];
    const failed: string[] = [];
    for (const [i, picked] of shared.files.entries()) {
      const file = withName(picked, now);
      if (shared.files.length > 1) status.textContent = `Attaching "${file.name}" (${i + 1} of ${shared.files.length})…`;
      try {
        const query = `note=${encodeURIComponent(base)}&name=${encodeURIComponent(file.name)}`;
        const { name } = await api<{ name: string }>("POST", `/api/attachment?${query}`, file);
        links.push(attachmentMarkdown(name));
      } catch (err) {
        if (err instanceof NetworkError && !links.length) return offline(err);
        failed.push(`"${file.name}": ${errorMessage(err)}`);
      }
    }
    const text = [sharedMarkdown(shared), ...links].filter(Boolean).join("\n\n");
    if (!text) {
      await clearShared();
      return showFailures(null);
    }
    let path: string;
    try {
      path = await createNumberedNote(base, quickNoteContent(text));
    } catch (err) {
      if (err instanceof NetworkError && !links.length) return offline(err);
      status.textContent = `The note could not be saved. ${errorMessage(err)}`;
      return;
    }
    await clearShared();
    if (failed.length) return showFailures(path);
    // The note replaces this page in the history, so Back does not share again.
    editWhenOpened(path);
    history.replaceState(null, "", noteUrl(path));
    ctx.restart();

    function showFailures(note: string | null): void {
      status.textContent = note ? `Saved as "${note}", but some files could not be attached:` : failed.length ? "Nothing could be saved:" : "Nothing was shared.";
      content.append(
        h("ul", {}, ...failed.map((f) => h("li", {}, f))),
        h("p", {}, h("a", { href: note ? noteUrl(note) : "/", "data-nav": true }, note ? "Open the note" : "Home")),
      );
    }
  })();

  /** Lost the connection before anything was saved: the same as sharing offline. */
  async function offline(err: unknown): Promise<void> {
    status.textContent = (await keepSharedOffline()) ?? errorMessage(err);
    content.append(h("p", {}, h("a", { href: "/", "data-nav": true }, "Home")));
  }

  return { title: "Share", content };
}
