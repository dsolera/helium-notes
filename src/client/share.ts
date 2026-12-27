/**
 * Receiving what other apps share (Requirements: 35, Android's share sheet). The service worker
 * keeps the shared title, text, link and files in the `share-inbox` cache and opens /share
 * (sw.ts); this page makes a new note of them, named by the date and time as New note names one,
 * at the top of the notes folder, with the files attached next to it, and opens it for editing.
 * Offline, the text becomes a note created on this device, opened for editing and created on the
 * server once it is back (keepSharedOffline, draft-sync.ts); files need a connection.
 * Any website can post to /share too, and the worker cannot tell it from Android: only the installed
 * app, where Android opens shares, saves at once; in a browser tab the user is asked first.
 * See docs/decisions.md, "Sharing to Helium Notes".
 */
import { t } from "../shared/i18n";
import { api, errorMessage, NetworkError } from "./api";
import { withName } from "./attachment-names";
import { h } from "./dom";
import { attachmentMarkdown, noteUrl } from "../shared/links";
import { defaultNoteName } from "./new-note";
import { editWhenOpened } from "./edit-next";
import { showToast } from "./toast";
import { wasSignedIn } from "./signed-in";
import { createNumbered } from "./draft-sync";
import { drafts } from "./drafts";
import { keptIndex } from "./offline-notes";
import { isInstalled, type View, type ViewContext } from "./views";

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

/** A note's content: the text as written, ending with a line break as files usually do. */
function noteContent(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/**
 * Offline (main.ts, and the share page losing the server): the text shared becomes a note created
 * on this device, named by the date and time ("… 2" when the device knows that name), created on
 * the server once it is back. Answers its path (to open it in the editor) and what to tell the
 * user (files not kept, or nothing kept); null when nothing was shared.
 */
export async function keepSharedOffline(now = new Date()): Promise<{ path: string | null; message: string | null } | null> {
  const shared = await readShared();
  await clearShared();
  if (!shared) return null;
  const text = sharedMarkdown(shared);
  const files = shared.files.length;
  const lost = files ? t("share.filesLost", { count: files }) : null;
  if (!text || !wasSignedIn()) return { path: null, message: t("share.nothingKept") };
  const base = defaultNoteName(now);
  const taken = new Set([...(await keptIndex()).notes, ...drafts.paths()].map((p) => p.toLowerCase()));
  let path = base;
  for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${base} ${n}`;
  drafts.set(path, { content: noteContent(text), base: null, updated: now.getTime() });
  return { path, message: lost };
}

/**
 * The page the share opens: makes the note, then opens it for editing. Files are attached first
 * (the note's folder is all they need), so the note is written once, with their links. A file
 * that cannot be attached is reported, with a link to the note made from the rest.
 */
export function shareView(ctx: ViewContext): View {
  const status = h("p", { role: "status" }, t("share.saving"));
  const content = h("section", { class: "card narrow share" }, status);

  void (async () => {
    const shared = await readShared();
    if (!shared) {
      status.textContent = t("share.nothing");
      content.append(h("p", {}, h("a", { href: "/", "data-nav": true }, t("nav.home"))));
      return;
    }
    if (!isInstalled()) {
      if (!(await askToSave(shared))) {
        await clearShared();
        history.replaceState(null, "", "/");
        ctx.restart();
        return;
      }
      content.replaceChildren(status);
    }
    const now = new Date();
    const base = defaultNoteName(now);
    const links: string[] = [];
    const failed: string[] = [];
    for (const [i, picked] of shared.files.entries()) {
      const file = withName(picked, now);
      if (shared.files.length > 1) status.textContent = t("attach.attachingOf", { name: file.name, n: i + 1, total: shared.files.length });
      try {
        const query = `note=${encodeURIComponent(base)}&name=${encodeURIComponent(file.name)}`;
        const { name } = await api<{ name: string }>("POST", `/api/attachment?${query}`, file);
        links.push(attachmentMarkdown(name));
      } catch (err) {
        if (err instanceof NetworkError && !links.length) return offline(err);
        failed.push(t("attach.failedFile", { name: file.name, error: errorMessage(err) }));
      }
    }
    const text = [sharedMarkdown(shared), ...links].filter(Boolean).join("\n\n");
    if (!text) {
      await clearShared();
      return showFailures(null);
    }
    let path: string;
    try {
      path = await createNumbered(base, noteContent(text));
    } catch (err) {
      if (err instanceof NetworkError && !links.length) return offline(err);
      status.textContent = t("share.notSaved", { error: errorMessage(err) });
      return;
    }
    await clearShared();
    if (failed.length) return showFailures(path);
    // The note replaces this page in the history, so Back does not share again.
    editWhenOpened(path);
    history.replaceState(null, "", noteUrl(path));
    ctx.restart();

    function showFailures(note: string | null): void {
      status.textContent = note ? t("share.savedSomeFailed", { name: note }) : failed.length ? t("share.nothingSaved") : t("share.nothingShared");
      content.append(
        h("ul", {}, ...failed.map((f) => h("li", {}, f))),
        h("p", {}, h("a", { href: note ? noteUrl(note) : "/", "data-nav": true }, note ? t("share.openNote") : t("nav.home"))),
      );
    }
  })();

  /** Shows what was received, as text, and asks whether to save it. */
  function askToSave(shared: Shared): Promise<boolean> {
    const text = sharedMarkdown(shared);
    return new Promise((resolve) => {
      content.replaceChildren(
        h("p", {}, t("share.ask")),
        ...(text ? [h("pre", { class: "received-text" }, text)] : []),
        ...(shared.files.length ? [h("ul", {}, ...shared.files.map((f) => h("li", {}, f.name)))] : []),
        h(
          "div",
          { class: "dialog-actions" },
          h("button", { type: "button", onclick: () => resolve(false) }, t("note.discard")),
          h("button", { type: "button", class: "primary", onclick: () => resolve(true) }, t("share.save")),
        ),
      );
    });
  }

  /** Lost the connection before anything was saved: the same as sharing offline. */
  async function offline(err: unknown): Promise<void> {
    const kept = await keepSharedOffline();
    if (kept?.path) {
      if (kept.message) showToast(kept.message);
      history.replaceState(null, "", noteUrl(kept.path));
      ctx.restart();
      return;
    }
    status.textContent = kept?.message ?? errorMessage(err);
    content.append(h("p", {}, h("a", { href: "/", "data-nav": true }, t("nav.home"))));
  }

  return { title: t("share.title"), content };
}
