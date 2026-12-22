/**
 * The Shares page (Requirements: 55), `/settings/shares`, linked from Settings: the folders shared
 * with other Helium Notes instances, each with the other side, how its syncs go and what needs the
 * user (deletions held back, the other side unreachable, the share ended there); Share a folder…
 * makes an invitation to send, Accept an invitation… previews one and accepts it into a folder.
 */
import { t, tNodes } from "../shared/i18n";
import { foldersOverlap } from "../shared/config-options";
import { formatSize } from "../shared/format";
import { api, ApiError, errorMessage } from "./api";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { folderOptions, suggestFolders } from "./folder-suggest";
import { liveCameraPossible, qrCode, scanPhoto, scanWithCamera } from "./qr";
import { group, note, row } from "./rows";
import { showToast } from "./toast";
import { type NoteEntry, passwordInput, revealablePasswordField, usernameHint, whenText, type View, type ViewContext } from "./views";

export const SHARES_PAGE = "/settings/shares";

type LinkState = "ok" | "error" | "held" | "folder_missing" | "ended";

/** `GET /api/shares` (server/sharing/routes.ts). */
interface ShareLink {
  id: string;
  role: "driver" | "passive";
  peerName: string;
  peerUrl: string;
  state: LinkState;
  detail: Record<string, unknown> | null;
  lastSyncAt: number | null;
  lastSeenAt: number | null;
  peerState: { state: LinkState; detail: Record<string, unknown> | null; at: number } | null;
  approveDeletes: boolean;
}

interface ShareInfo {
  id: string;
  root: string;
  exists: boolean;
  invitation: { expiresAt: number } | null;
  links: ShareLink[];
}

interface SharesState {
  enabled: boolean;
  instance: { id: string; name: string };
  shares: ShareInfo[];
}

/** `POST /api/shares/preview`. */
interface Preview {
  instance: { id: string; name: string };
  folder: string;
  notes: number;
  files: number;
  bytes: number;
  url: string;
}

/** A sharing error as the user reads it; others as errorMessage has them. */
function shareError(err: unknown): string {
  if (!(err instanceof ApiError)) return errorMessage(err);
  switch (err.code) {
    case "invalid_folder":
      return t("shares.errorFolder");
    case "already_shared":
      return t("shares.errorAlreadyShared");
    case "invalid_invitation":
      return t("shares.errorInvitation");
    case "own_invitation":
      return t("shares.errorOwnInvitation");
    case "peer_unreachable":
      return t("shares.errorUnreachable");
    case "peer_off":
      return t("shares.errorPeerOff");
    case "sharing_off":
      return t("shares.turnedOff");
    default:
      return errorMessage(err);
  }
}

/** Where a link stands, in a sentence: the other side, and how its syncs go. */
function statusText(link: ShareLink): string {
  const name = link.peerName;
  // The side that does not run the syncs shows what the other side reported last.
  const state = link.role === "passive" && link.state !== "ended" && link.peerState ? link.peerState.state : link.state;
  const detail = link.role === "passive" && link.state !== "ended" && link.peerState ? link.peerState.detail : link.detail;
  if (state === "ended") return t("shares.ended", { name });
  if (state === "held") return t("shares.held", { name, count: Number(detail?.count ?? 0), total: Number(detail?.total ?? 0) });
  if (link.role === "driver" && state === "folder_missing") return t("shares.folderMissing");
  if (state === "folder_missing") return t("shares.peerFolderMissing", { name });
  if (link.role === "driver" && state === "error") {
    const code = String(detail?.code ?? "");
    if (code === "unreachable") return t("shares.unreachable", { name, when: link.lastSyncAt ? whenText(link.lastSyncAt) : t("shares.never") });
    if (code === "off") return t("shares.peerOff", { name });
    if (code === "folder_missing") return t("shares.peerFolderMissing", { name });
    return t("shares.peerRefused", { name, code });
  }
  if (link.role === "passive") {
    return link.lastSyncAt ? t("shares.peerSynced", { name, when: whenText(link.lastSyncAt) }) : t("shares.peerNotYet", { name });
  }
  return link.lastSyncAt ? t("shares.synced", { name, when: whenText(link.lastSyncAt) }) : t("shares.notYet", { name });
}

/** The badge beside a shared folder's name, when something needs the user. */
function badgeText(link: ShareLink): string | null {
  const state = link.role === "passive" && link.state !== "ended" && link.peerState ? link.peerState.state : link.state;
  if (state === "held") return t("shares.badgeHeld");
  if (state === "ended") return t("shares.badgeEnded");
  if (state === "error" || state === "folder_missing") return t("shares.badgeProblem");
  return null;
}

export function sharesView(_ctx: ViewContext): View {
  const rows = h("div", { class: "settings-rows" }, row(t("shares.title"), note(t("common.loading"))));
  const message = h("p", { class: "error", role: "alert" });
  // Shown from the start, hidden only once the server says sharing is off: a slow or failed answer
  // never leaves the page without them (a dialog then says what the server answers).
  const shareButton = h("button", { type: "button", class: "small-button" }, t("shares.share"));
  const acceptButton = h("button", { type: "button", class: "small-button" }, t("shares.accept"));
  const instanceNote = h("p", { class: "settings-intro" });

  async function load(): Promise<void> {
    try {
      const state = await api<SharesState>("GET", "/api/shares");
      shareButton.hidden = acceptButton.hidden = !state.enabled;
      instanceNote.replaceChildren(
        ...tNodes("shares.instanceName", {
          name: h("strong", {}, state.instance.name),
          settings: h("a", { href: "/settings/config", "data-nav": true }, t("menu.settings")),
        }),
      );
      const off = state.enabled
        ? []
        : [row(t("shares.turnedOff"), note(...tNodes("shares.turnOn", { settings: h("a", { href: "/settings/config", "data-nav": true }, t("menu.settings")) })))];
      const none = state.enabled && !state.shares.length ? [row(t("shares.none"), note(t("shares.noneHint")))] : [];
      rows.replaceChildren(...off, ...none, ...state.shares.map(shareRow));
      message.textContent = "";
    } catch (err) {
      message.textContent = shareError(err);
    }
  }

  /** A button that calls the API, disabled while it does, the list loaded again after. */
  function action(label: string, run: () => Promise<void>, danger = false): HTMLButtonElement {
    const button = h("button", { type: "button", class: danger ? "small-button danger" : "small-button" }, label);
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await run();
        await load();
      } catch (err) {
        message.textContent = shareError(err);
      } finally {
        button.disabled = false;
      }
    });
    return button;
  }

  function shareRow(share: ShareInfo): HTMLElement {
    const link = share.links[0];
    const remove = (question: string, done: string) =>
      action(
        link?.state === "ended" ? t("shares.remove") : link ? t("shares.stop") : t("common.cancel"),
        async () => {
          if (!confirm(question)) return;
          const { told } = await api<{ told: boolean }>("DELETE", `/api/shares/${encodeURIComponent(share.id)}`);
          showToast(told ? done : t("shares.stoppedNotTold"));
        },
        true,
      );
    if (!link) {
      const waiting = share.invitation && share.invitation.expiresAt > Date.now();
      return withActions(
        row(share.root, note(waiting ? t("shares.invitationWaiting", { when: whenText(share.invitation!.expiresAt) }) : t("shares.invitationExpired"))),
        [remove(t("shares.cancelQuestion", { folder: share.root }), t("shares.cancelled"))],
      );
    }
    const badge = badgeText(link);
    const controls: HTMLElement[] = [];
    const held = (link.role === "passive" && link.peerState?.state === "held") || link.state === "held";
    if (held && !link.approveDeletes) {
      controls.push(
        action(t("shares.allowDeletions"), async () => {
          if (!confirm(t("shares.allowQuestion"))) return;
          await api("POST", `/api/shares/${encodeURIComponent(share.id)}/allow-deletions`);
          showToast(t("shares.allowed"));
        }),
      );
    }
    if (link.state !== "ended") {
      controls.push(
        action(t("shares.syncNow"), async () => {
          const { reached } = await api<{ reached: boolean }>("POST", `/api/shares/${encodeURIComponent(share.id)}/sync`);
          showToast(reached ? t("shares.syncAsked") : link.role === "driver" ? t("shares.syncFailed") : t("shares.syncLater", { name: link.peerName }));
        }),
      );
    }
    controls.push(
      link.state === "ended"
        ? remove(t("shares.removeQuestion", { folder: share.root }), t("shares.removed"))
        : remove(t("shares.stopQuestion", { folder: share.root, name: link.peerName }), t("shares.stopped")),
    );
    return withActions(
      row([share.root, badge ? h("span", { class: "badge" }, badge) : null], note(statusText(link), share.exists ? null : [" ", t("shares.folderGone")].join(""))),
      controls,
    );
  }

  shareButton.addEventListener("click", () => showShareDialog(() => void load()));
  acceptButton.addEventListener("click", () => showAcceptDialog(() => void load()));
  void load();

  const section = group(t("shares.title"), []);
  section.querySelector(".settings-rows")!.replaceWith(rows);
  section.append(message);
  const content = h(
    "div",
    { class: "settings peer-folders" },
    h("p", { class: "settings-intro" }, t("shares.intro")),
    instanceNote,
    h("div", { class: "settings-actions peer-buttons" }, shareButton, acceptButton),
    section,
  );
  return { title: t("shares.title"), content };
}

/** A row with its buttons under its text, where they leave the text the whole width on a phone. */
function withActions(el: HTMLElement, buttons: HTMLElement[]): HTMLElement {
  el.append(h("div", { class: "settings-actions peer-actions" }, ...buttons));
  return el;
}

/**
 * A folder field, with the folders of the notes suggested but those that cannot be shared: the
 * shared ones, and those inside or around one (the server refuses them too). `check` says so of
 * the folder in the field in `error`, and keeps `submit` off; run as it changes, and by the caller.
 * `invited`: a folder whose invitation is still waiting may be given (it gets a new one).
 */
function folderField(error: HTMLElement, submit: HTMLButtonElement, invited: boolean): { input: HTMLInputElement; check: () => void } {
  const input = h("input", { type: "text", name: "folder", required: true, autocapitalize: "sentences", spellcheck: "false", autocomplete: "off" });
  let shares: ShareInfo[] = [];
  const taken = (folder: string) =>
    shares.some((s) => foldersOverlap(s.root, folder) && !(invited && !s.links.length && s.root.toLowerCase() === folder.toLowerCase()));
  let refused = false;
  const check = () => {
    const folder = input.value.trim().replace(/^\/+|\/+$/g, "");
    const now = folder !== "" && taken(folder);
    if (now) error.textContent = t("shares.errorAlreadyShared");
    else if (refused) error.textContent = "";
    if (now !== refused) submit.disabled = now;
    refused = now;
  };
  input.addEventListener("input", check);
  input.addEventListener("change", check);
  // Without the list (offline, an error), nothing is left out: the server's answer says it.
  const known = api<SharesState>("GET", "/api/shares").then((state) => ((shares = state.shares), check()), () => {});
  const notes = api<{ notes: NoteEntry[]; folders?: string[] }>("GET", "/api/notes");
  suggestFolders(
    input,
    Promise.all([notes, known]).then(([{ notes, folders }]) => folderOptions(notes.map((n) => n.path), folders).filter((o) => !taken(o.folder))),
    { openOnFocus: false },
  );
  return { input, check };
}

/** A modal dialog with a form, removed once closed. */
function formDialog(titleId: string, cls: string): { dialog: HTMLDialogElement; form: HTMLFormElement } {
  const form = h("form", { class: "form" });
  const dialog = h("dialog", { class: `dialog ${cls}`, "aria-labelledby": titleId }, form);
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  return { dialog, form };
}

/** Share a folder: the folder and the password, then the invitation to copy and send. */
function showShareDialog(done: () => void): void {
  if (document.querySelector(".invite-dialog")) return;
  const { dialog, form } = formDialog("invite-title", "invite-dialog");
  const password = passwordInput("current", "current-password");
  const error = h("p", { class: "error", role: "alert" });
  const submit = h("button", { type: "submit", class: "primary" }, t("shares.makeInvitation"));
  const { input: folder } = folderField(error, submit, true);
  form.append(
    dialogHead("invite-title", t("shares.shareTitle"), () => dialog.close()),
    h("p", { class: "muted" }, t("shares.shareText")),
    h("label", { class: "field" }, h("span", {}, t("settings.folder")), folder),
    usernameHint(),
    revealablePasswordField(t("tokens.yourPassword"), password),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), submit),
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    try {
      const { invitation, expiresAt } = await api<{ invitation: string; expiresAt: number }>("POST", "/api/shares", { folder: folder.value.trim(), password: password.value });
      done();
      showInvitation(invitation, expiresAt);
    } catch (err) {
      error.textContent = shareError(err);
      submit.disabled = false;
      if (err instanceof ApiError && err.code === "wrong_password") password.select();
    }
  });

  /** The invitation, once: to copy and send to the other person. */
  function showInvitation(invitation: string, expiresAt: number): void {
    const field = h("textarea", { readonly: true, rows: "4", class: "token-secret", "aria-label": t("shares.invitation"), spellcheck: "false" }, invitation);
    const copy = h("button", { type: "button" }, t("tokens.copy"));
    copy.addEventListener("click", async () => {
      field.select();
      try {
        await navigator.clipboard.writeText(invitation);
        showToast(t("tokens.copied"));
      } catch {
        // No clipboard access (plain HTTP): the invitation is selected, to copy by hand.
      }
    });
    // The same invitation as a QR code, for the other side to scan from this screen (qr.ts).
    const qr = h("div", { class: "invitation-qr" });
    void qrCode(invitation, t("shares.qrLabel")).then(
      (svg) => qr.replaceChildren(svg),
      () => qr.remove(),
    );
    form.replaceChildren(
      dialogHead("invite-title", t("shares.invitationTitle"), () => dialog.close()),
      h("p", {}, t("shares.invitationText", { when: whenText(expiresAt) })),
      qr,
      h("p", { class: "muted" }, t("shares.qrHint")),
      h("div", { class: "field" }, field),
      h("div", { class: "dialog-actions" }, copy, h("button", { type: "button", class: "primary", onclick: () => dialog.close() }, t("note.done"))),
    );
    field.focus();
    field.select();
  }

  dialog.showModal();
  folder.focus();
}

/** Accept an invitation: pasted, then previewed (who shares what), the folder here chosen and the password given. */
function showAcceptDialog(done: () => void): void {
  if (document.querySelector(".accept-invitation-dialog")) return;
  const { dialog, form } = formDialog("accept-invitation-title", "accept-invitation-dialog");
  const pasted = h("textarea", { rows: "4", required: true, spellcheck: "false", autocapitalize: "off", "aria-label": t("shares.invitation"), placeholder: "helium-share:…" });
  const error = h("p", { class: "error", role: "alert" });
  const next = h("button", { type: "submit", class: "primary" }, t("shares.next"));
  // Scanning the invitation's QR code from the other side's screen: the camera live where the
  // browser allows it (HTTPS), otherwise a photo taken with the camera app (qr.ts).
  const scanButton = h("button", { type: "button", class: "small-button" }, t("shares.scan"));
  const photoInput = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  const photoButton = h("button", { type: "button", class: "small-button", hidden: true, onclick: () => photoInput.click() }, t("shares.scanPhoto"));
  const video = h("video", { class: "qr-video", "aria-label": t("shares.scanning") });
  const stopButton = h("button", { type: "button", class: "small-button" }, t("shares.scanStop"));
  const scanner = h("div", { class: "qr-scanner", hidden: true }, video, h("p", { class: "muted" }, t("shares.scanning")), stopButton);
  let scan: { stop: () => void } | null = null;
  const stopScan = () => {
    scan?.stop();
    scan = null;
    scanner.hidden = true;
    scanButton.hidden = false;
  };
  /** A code read: an invitation fills the field and goes on to its preview; anything else is said. */
  const useCode = (text: string): boolean => {
    if (!text.replace(/\s+/g, "").startsWith("helium-share:")) {
      error.textContent = t("shares.scanNotInvitation");
      return false;
    }
    error.textContent = "";
    stopScan();
    pasted.value = text;
    form.requestSubmit();
    return true;
  };
  scanButton.addEventListener("click", async () => {
    error.textContent = "";
    if (!liveCameraPossible()) return photoInput.click();
    scanButton.hidden = true;
    scanner.hidden = false;
    try {
      scan = await scanWithCamera(video, useCode);
      if (!dialog.open) stopScan();
    } catch {
      // Refused, no camera, or in use elsewhere: a photo instead (a new tap, as browsers ask for one).
      stopScan();
      error.textContent = t("shares.scanNoCamera");
      photoButton.hidden = false;
    }
  });
  stopButton.addEventListener("click", stopScan);
  photoInput.addEventListener("change", async () => {
    const file = photoInput.files?.[0];
    photoInput.value = "";
    if (!file) return;
    const text = await scanPhoto(file);
    if (text) useCode(text);
    else error.textContent = t("shares.scanNotFound");
  });
  dialog.addEventListener("close", stopScan);
  form.append(
    dialogHead("accept-invitation-title", t("shares.acceptTitle"), () => dialog.close()),
    h("p", { class: "muted" }, t("shares.acceptText")),
    h("div", { class: "field" }, pasted),
    h("div", { class: "settings-actions" }, scanButton, photoButton, photoInput),
    scanner,
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")), next),
  );
  let preview: Preview | null = null;
  const accept = h("button", { type: "submit", class: "primary" }, t("shares.acceptButton"));
  const { input: folder, check: checkFolder } = folderField(error, accept, false);
  const password = passwordInput("current", "current-password");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    if (!preview) {
      next.disabled = true;
      try {
        preview = await api<Preview>("POST", "/api/shares/preview", { invitation: pasted.value });
        showPreview(preview);
      } catch (err) {
        error.textContent = shareError(err);
        next.disabled = false;
      }
      return;
    }
    accept.disabled = true;
    try {
      await api("POST", "/api/shares/accept", { invitation: pasted.value, folder: folder.value.trim(), password: password.value });
      showToast(t("shares.accepted", { name: preview.instance.name }));
      dialog.close();
      done();
    } catch (err) {
      error.textContent = shareError(err);
      accept.disabled = false;
      if (err instanceof ApiError && err.code === "wrong_password") password.select();
    }
  });

  function showPreview(p: Preview): void {
    folder.value = p.folder;
    form.replaceChildren(
      dialogHead("accept-invitation-title", t("shares.acceptTitle"), () => dialog.close()),
      h(
        "p",
        {},
        t("shares.previewText", {
          name: p.instance.name,
          address: p.url,
          folder: p.folder,
          notes: t("count.notes", { count: p.notes }),
          files: t("count.files", { count: p.files }),
          size: formatSize(p.bytes),
        }),
      ),
      h("label", { class: "field" }, h("span", {}, t("shares.folderHere")), folder),
      h("p", { class: "muted" }, t("shares.folderHereHint")),
      usernameHint(),
      revealablePasswordField(t("tokens.yourPassword"), password),
      error,
      h(
        "div",
        { class: "dialog-actions" },
        h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")),
        accept,
      ),
    );
    // The name it has there may be a shared folder's here: said at once.
    checkFolder();
    folder.focus();
  }

  dialog.showModal();
  pasted.focus();
}
