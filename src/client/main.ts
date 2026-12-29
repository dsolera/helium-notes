import "./frame-guard";
import { api, errorMessage, setSessionEndedHandler } from "./api";
import { AUTHORIZE_PAGE, oauthView } from "./oauth-view";
import { messageBanner } from "./banner";
import { closeDialogsOnTapOutside, h } from "./dom";
import { registerFonts } from "./fonts";
import { bottomBar, header } from "./header";
import { HOME_PATH } from "../shared/home";
import { notePathFromUrl, noteName, noteUrl } from "../shared/links";
import { JOURNAL_PAGE, journalInfo, journalKnownOn, onLanguageChanged, openToday } from "./journal";
import { startLanguage } from "./appearance";
import { showHelpDialog } from "./help";
import { installShortcuts } from "./shortcuts";
import { installPrint } from "./print";
import { journalView } from "./journal-view";
import { watchKeyboard } from "./keyboard";
import { keepTemplatesOffline, showNewNoteDialog } from "./new-note";
import { syncNotesOffline } from "./note-sync";
import { noteView } from "./note-view";
import { watchNoteDrops } from "./note-drop";
import { offlineView } from "./offline-view";
import { markSignedIn, wasSignedIn } from "./signed-in";
import { keepSharedOffline, SHARE_PAGE, shareView } from "./share";
import { searchView } from "./search-view";
import { applyTheme } from "./theme";
import { keepImagesAtOwnSize } from "./zoom";
import { clearDue, reflectDue, refreshDue, setPageTitle, watchDue } from "./due";
import { onEditEntry } from "./edit-entry";
import { attachmentsView } from "./attachments-view";
import { BIN_PAGE, binView } from "./bin-view";
import { HISTORY_PAGE, historyView } from "./history-view";
import { settingsView } from "./settings-view";
import { TEMPLATE_PAGE, TEMPLATES_PAGE, templatesView, templateView } from "./template-view";
import { accountView, isInstalled, loginView, setupView, type View, type ViewContext } from "./views";
import { STORAGE_PAGE, storageView } from "./storage-view";
import { SHARES_PAGE, sharesView } from "./shares-view";
import { watchUpdates } from "./update";
import { watchFrontSignIn } from "./front-sign-in";
import { wipeLocalData } from "./wipe";
import { isDemo, removeServiceWorkers, setDemo } from "./demo";
import { setTwoFactor } from "./identity";
import { adoptQuickNotes, onDraftsSent, sendDrafts } from "./draft-sync";
import { offlineNoteState } from "./offline-note-view";
import { showToast } from "./toast";
import { allQueuedListOps, loadListOutbox, onListSync, sendListOps, type ListSync } from "./list-outbox";
import { showProgress } from "./progress";
import { joinList, t } from "../shared/i18n";
import { plainItemText } from "../shared/checklist";

registerFonts();
applyTheme();
keepImagesAtOwnSize();
watchKeyboard();
installPrint();
watchDue();
const updateBanners = watchUpdates();
const frontSignIn = watchFrontSignIn();
closeDialogsOnTapOutside();

const app = document.getElementById("app")!;


// Quick notes an earlier version kept offline: notes created offline now, sent with the drafts.
adoptQuickNotes();
// List changes made offline and not sent yet: notes are drawn with them (list-outbox.ts).
void loadListOutbox();

/**
 * List changes that could not be made once sent (an item changed or removed elsewhere meanwhile,
 * or the note gone), and edits left offline that overlap changes made elsewhere: a banner above
 * whatever screen is shown, kept across screens until OK.
 */
const syncBanners = h("div", { class: "banners sync-banners" });
onListSync((sync) => {
  const text = listSyncMessage(sync);
  if (text) syncBanner(text, sync.note ? sync.path : null);
});

/** A banner above whatever screen is shown, with Open for the note `path` (not on its own screen) and OK. */
function syncBanner(text: string, path: string | null): void {
  const banner: HTMLElement = messageBanner("notice", text, {
    actions: [
      // Open, unless the note is the one on screen.
      path !== null &&
        notePathFromUrl(location.pathname) !== path &&
        h(
          "button",
          {
            type: "button",
            onclick: () => {
              banner.remove();
              ctx.navigate(noteUrl(path));
            },
          },
          t("attachments.open"),
        ),
      h("button", { type: "button", onclick: () => banner.remove() }, t("common.ok")),
    ],
  });
  syncBanners.append(banner);
}

/** Says what became of edits left offline (draft-sync.ts): saved in a toast, overlapping in a banner. */
onDraftsSent((sent) => {
  const saved = [...sent.saved, ...sent.merged];
  if (saved.length === 1) showToast(sent.merged.length ? t("draft.mergedOne", { note: noteName(saved[0]!) }) : t("draft.savedOne", { note: noteName(saved[0]!) }));
  else if (saved.length) showToast(t("draft.savedMany", { count: saved.length }));
  // Once per page: the draft stays until the note is opened, and is tried again at each start.
  for (const { from, to } of sent.renamed) syncBanner(t("draft.renamed", { note: noteName(from), saved: noteName(to) }), to);
  for (const path of sent.overlapping) {
    if (overlapShown.has(path)) continue;
    overlapShown.add(path);
    syncBanner(t("draft.overlapping", { note: noteName(path) }), path);
  }
});
const overlapShown = new Set<string>();

/**
 * Loads the editor once the app has started online, so the service worker keeps it (sw.ts keeps
 * what is loaded through it) and a note can be edited offline later. Only where a worker controls
 * the page, when the browser is idle.
 */
function keepEditorOffline(): void {
  if (!navigator.serviceWorker?.controller) return;
  const load = () => void import("./editor").catch(() => {});
  if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 10_000 });
  else setTimeout(load, 3000);
}

function listSyncMessage(sync: ListSync): string | null {
  const note = noteName(sync.path);
  if (sync.error) return t("list.notSent", { note, error: errorMessage(sync.error) });
  if (!sync.notMade.length) return null;
  const items = [...new Set(sync.notMade.map((e) => ("text" in e.op ? plainItemText(e.op.text) : "")).filter(Boolean))];
  return t("list.notMade", { count: sync.notMade.length, note, items: joinList(items) });
}

const routes: Record<string, (ctx: ViewContext) => View> = {
  "/search": searchView,
  "/settings/attachments": attachmentsView,
  [BIN_PAGE]: binView,
  [HISTORY_PAGE]: historyView,
  "/settings/account": accountView,
  [STORAGE_PAGE]: storageView,
  [SHARES_PAGE]: sharesView,
  "/settings/config": settingsView,
  [TEMPLATES_PAGE]: templatesView,
  [TEMPLATE_PAGE]: templateView,
  [JOURNAL_PAGE]: journalView,
  [SHARE_PAGE]: shareView,
  [AUTHORIZE_PAGE]: oauthView,
};

const ctx: ViewContext = {
  restart: () => void start(),
  navigate(path) {
    // Marked, so back() knows the entry before is the app's too.
    // Out of an open editor: in place of its own step (edit-entry.ts), so Back returns to the note.
    if (path !== location.pathname + location.search + location.hash) history[onEditEntry() ? "replaceState" : "pushState"]({ inApp: true }, "", path);
    void start();
  },
  back() {
    if ((history.state as { inApp?: boolean } | null)?.inApp) history.back();
    else {
      // Opened directly (a link, a reload): going back could leave Helium Notes.
      history.replaceState(null, "", "/");
      void start();
    }
  },
};

/** The screen shown now, told when it is replaced or the app is hidden. */
let current: View | null = null;

/** `offline`: no session because the server cannot be reached, on a device that had one (New note stays). */
function render(view: View, signedIn: boolean, offline = false): void {
  current?.dispose?.();
  current = view;
  setPageTitle(view.title);
  app.replaceChildren(
    h(
      "div",
      { class: "shell" },
      header({
        title: view.title,
        signedIn,
        onLogout: () => void logout(),
        actions: view.actions,
        onTitle: view.onTitle,
        onNewNote: () => showNewNoteDialog(ctx),
        onToday: () => void openToday(ctx),
        offline,
      }),
      h("main", { class: "content" }, signedIn && isDemo() && demoBanner(), updateBanners, syncBanners, view.content),
      (signedIn || offline) && bottomBar({ onNewNote: () => showNewNoteDialog(ctx), onToday: () => void openToday(ctx), offline: !signedIn }),
    ),
  );
  // In the top bar, which stays in sight as the page scrolls, also while editing.
  app.querySelector(".topbar")?.append(frontSignIn);
  reflectDue();
}

/** Above every screen of a demo (Requirements: 56): what it is, and that nothing written in it is private. */
function demoBanner(): HTMLElement {
  return messageBanner("demo", t("demo.banner"), { role: "note" });
}

/** Pages a demo has no use for (Requirements: 56): they open Home instead. */
const NOT_IN_DEMO = new Set(["/settings/account", STORAGE_PAGE, SHARES_PAGE, AUTHORIZE_PAGE]);

/** Pages that moved: their old address, kept working for bookmarks and the installed app. */
const MOVED: Record<string, string> = { "/settings/journal": JOURNAL_PAGE };

function showRoute(): void {
  const moved = MOVED[location.pathname];
  if (moved) history.replaceState(history.state, "", moved + location.search + location.hash);
  if (isDemo() && NOT_IN_DEMO.has(location.pathname)) history.replaceState(history.state, "", "/");
  const notePath = notePathFromUrl(location.pathname);
  if (notePath !== null) render(noteView(notePath, ctx), true);
  else render(routes[location.pathname]?.(ctx) ?? noteView(HOME_PATH, ctx), true);
  window.scrollTo(0, 0);
}

async function logout(): Promise<void> {
  // Changes made offline would be lost with the rest of this device's data.
  const unsent = allQueuedListOps();
  if (unsent && !confirm(t("list.logOutQuestion", { count: unsent }))) return;
  try {
    await api("POST", "/api/auth/logout");
  } catch {
    // Logged out locally anyway.
  }
  signedIn = false;
  await wipeLocalData();
  // Logging back in opens Home rather than a settings page (Change password, Sessions…),
  // which would look like the old session was still going.
  if (location.pathname.startsWith("/settings/")) history.replaceState(null, "", "/");
  void start();
}

/**
 * Installs the service worker (src/client/sw.ts), which makes the app installable and keeps the
 * app shell for opening offline. Only with a session: logging out or an ended session wipes the
 * device (wipe.ts), worker included. Browsers allow service workers over HTTPS (and localhost)
 * only, so not on the development server opened over the local network.
 */
function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register("/sw.js").catch(() => {
    // Not installable this time; tried again on the next start.
  });
}

/** Counts the calls to start(), so an offline one that waited does not cover a later one. */
let starts = 0;

/** The setup or login screen shown, if one is. */
let entryScreen: { state: string; view: View } | null = null;

/** The note the current address shows (Home at `/`), or null for another page. */
function routeNotePath(): string | null {
  const notePath = notePathFromUrl(location.pathname);
  if (notePath !== null) return notePath;
  return location.pathname in routes || location.pathname in MOVED ? null : HOME_PATH;
}

/** Whether an app screen (not setup or login) is shown. */
let signedIn = false;

/** The server could not be reached since the last start that reached it: what is kept on the device is refreshed. */
let wentOffline = false;
window.addEventListener("offline", () => (wentOffline = true));

/**
 * Asks the server whether this device still has a session, then shows the current route or the
 * setup/login screen. Run on start, on every navigation, when the app comes back to the
 * foreground and when the connection returns, so a session ended from another device is noticed
 * (and this device wiped) even on screens that make no other request.
 *
 * With a session a moment ago, a navigation does not wait for the answer: the route is shown at
 * once (a note from its kept copy), and replaced if the session turns out to have ended.
 */
async function start(options: { onlyIfEnded?: boolean } = {}): Promise<void> {
  const startedAt = options.onlyIfEnded ? starts : ++starts;
  let state: string;
  let demo: boolean | undefined;
  let twoFactor: boolean | undefined;
  // Not a share, taken only once (share.ts), nor offline, where what is shown depends on the answer.
  const shown = !options.onlyIfEnded && signedIn && !wentOffline && navigator.onLine !== false && location.pathname !== SHARE_PAGE;
  if (shown) showRoute();
  try {
    const status = api<{ state: string; demo?: boolean; twoFactor?: boolean }>("GET", "/api/auth/status");
    ({ state, demo, twoFactor } = await (options.onlyIfEnded || shown ? status : showProgress(status)));
  } catch (err) {
    // Offline: keep what is on screen (and on the device); it is checked again once back online
    // (Requirements: 34).
    wentOffline = true;
    if (options.onlyIfEnded) return;
    signedIn = false;
    // Shared from another app while offline (Requirements: 35): the text becomes a note created
    // on this device, opened in the editor below; with nothing to keep, a notice.
    let notice: string | null = null;
    if (location.pathname === SHARE_PAGE) {
      // In a browser tab it may come from any website: asked first, as online (share.ts).
      if (!isInstalled() && wasSignedIn()) {
        if (startedAt === starts) render(shareView(ctx), false, true);
        return;
      }
      const kept = await keepSharedOffline();
      history.replaceState(null, "", kept?.path ? noteUrl(kept.path) : "/");
      if (kept?.path && kept.message) showToast(kept.message);
      else notice = kept?.message ?? null;
    }
    // A note this device kept is shown, to read and edit (the note view finds the server gone
    // and shows its copy), and a note created offline or a new one opens in the editor
    // (offlineNoteState); Search lists the notes kept, by name; anything else is "Cannot connect".
    const retry = () => start({ onlyIfEnded: true });
    const known = notice === null && wasSignedIn();
    const notePath = known ? routeNotePath() : null;
    const kept = notePath !== null && (await offlineNoteState(notePath)) !== null;
    // Moved on meanwhile (a link tapped while the check was waiting): that navigation renders.
    if (startedAt !== starts) return;
    // Shown already, and being edited since: the editor stays, its edits kept on the device.
    if (shown && current?.busy?.()) return;
    if (known && location.pathname === "/search") render(searchView(ctx), false, true);
    else render(kept ? noteView(notePath!, ctx) : offlineView(err, retry, notice), false, wasSignedIn());
    if (kept) window.scrollTo(0, 0);
    return;
  }

  setDemo(demo === true);
  setTwoFactor(twoFactor === true);
  if (state === "authenticated") {
    markSignedIn();
    // A demo cannot be installed (Requirements: 56).
    if (isDemo()) removeServiceWorkers();
    else registerServiceWorker();
    // Back online while editing a note opened offline: the editor stays (its saver sends the edits).
    if ((!options.onlyIfEnded && !shown) || (options.onlyIfEnded && !signedIn && !current?.busy?.())) showRoute();
    signedIn = true;
    void sendListOps();
    // Edits left unsaved offline: saved now, merged with changes made elsewhere.
    void sendDrafts();
    keepEditorOffline();
    // The templates' text, to create notes offline (new-note.ts): asked again at once when back
    // online, since they may have changed elsewhere meanwhile.
    keepTemplatesOffline(wentOffline);
    // Every note, kept on this device as the server has it (note-sync.ts): at once when back online.
    syncNotesOffline(wentOffline);
    wentOffline = false;
    // Whether the journal is on (config.yaml may have changed): shows or hides Today and Journal.
    void journalInfo();
    // Tasks overdue or due today: the menu's dot, the app icon's count (due.ts).
    void refreshDue();
    return;
  }

  // Back on the login (or setup) screen, from the authenticator app or a password manager: it
  // stays as it was, with what is typed in it and the field for a code (Requirements: 58).
  if (options.onlyIfEnded && entryScreen?.state === state && entryScreen.view === current) return;

  // No valid session on this device: make sure nothing from an ended session stays on it.
  signedIn = false;
  await wipeLocalData();
  clearDue();
  const view = state === "setup" ? setupView(ctx) : loginView(ctx);
  entryScreen = { state, view };
  render(view, false);
}

setSessionEndedHandler(() => {
  // Nothing is shown before the server says what to show.
  signedIn = false;
  void start();
});

// Markdown files dropped on a page become notes (note-drop.ts); the editor attaches other files.
watchNoteDrops(ctx, () => signedIn);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void start({ onlyIfEnded: true });
  // Phones may kill a hidden app without warning: save edits now (Requirements: 6).
  else current?.onHide?.();
});
window.addEventListener("pagehide", () => current?.onHide?.());
window.addEventListener("online", () => void start({ onlyIfEnded: true }));

// In-app links: navigate without reloading the page.
document.addEventListener("click", (event) => {
  const link = (event.target as Element | null)?.closest?.("a[data-nav]");
  if (!(link instanceof HTMLAnchorElement) || event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  // With the query (a tag's link opens its search, `/search?q=%23tag`) and the line
  // (a task opens its note there, `#L23`).
  ctx.navigate(link.pathname + link.search + link.hash);
});

let started = false;
window.addEventListener("popstate", () => {
  if (started && !current?.onPop?.()) void start();
});

// A notification was tapped while the app was open (sw.ts): its search, or a reminder's note, opens here.
navigator.serviceWorker?.addEventListener("message", (event: MessageEvent<{ type?: string; path?: string }>) => {
  if (event.data?.type === "open" && event.data.path?.startsWith("/")) ctx.navigate(event.data.path);
});

// Keyboard shortcuts (shortcuts.ts), for hardware keyboards; the editor has its own.
installShortcuts({
  active: () => signedIn,
  run(shortcut) {
    switch (shortcut) {
      case "search":
        if (location.pathname === "/search") document.querySelector<HTMLInputElement>(".search-input")?.focus();
        else ctx.navigate("/search");
        break;
      case "help":
        showHelpDialog();
        break;
      case "new":
        showNewNoteDialog(ctx);
        break;
      case "edit":
        current?.edit?.();
        break;
      case "today":
        if (journalKnownOn()) void openToday(ctx);
        break;
      case "home":
        ctx.navigate("/");
        break;
      case "journal":
        if (journalKnownOn()) ctx.navigate(JOURNAL_PAGE);
        break;
    }
  },
});

// The interface's language first (its catalog, from this device's copy), so nothing is drawn in
// another; drawn again if the server says another (journal.ts).
onLanguageChanged(() => void start());
// Reloaded while editing: the note opens in view mode, so the editor's step is taken back first.
const ready = onEditEntry()
  ? new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
      setTimeout(resolve, 500);
      history.back();
    })
  : Promise.resolve();
void Promise.all([startLanguage(), ready]).then(() => {
  started = true;
  return start();
});
