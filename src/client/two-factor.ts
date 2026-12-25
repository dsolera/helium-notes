/**
 * Two-factor login on the Account page (Requirements: 58), a row of its Login group: turned on in a
 * dialog (the password, then the key as a QR code, as text and as a link that opens the
 * authenticator app on this device, then its first code), which ends with the recovery codes,
 * shown once; then new recovery codes, and turning it off, each with a code.
 */
import { t } from "../shared/i18n";
import { api, errorMessage } from "./api";
import { dialogHead } from "./dialog-head";
import { h } from "./dom";
import { codeField, identityField, setTwoFactor } from "./identity";
import { qrCode } from "./qr";
import { note, row } from "./rows";
import { showToast } from "./toast";

/** `GET /api/auth/totp`; `recoveryCodes` is null while off, or when the server cannot read its file. */
interface TwoFactorState {
  on: boolean;
  recoveryCodes: number | null;
}

/** At this many recovery codes left, or fewer, the row warns. */
const FEW_CODES = 3;

export function twoFactorRow(): HTMLElement {
  const text = note(t("common.loading"));
  const buttons = h("div", { class: "two-factor-buttons" });
  const badge = h("span", { class: "badge", hidden: true }, t("twoFactor.on"));

  async function load(): Promise<void> {
    try {
      const { on, recoveryCodes } = await api<TwoFactorState>("GET", "/api/auth/totp");
      setTwoFactor(on);
      badge.hidden = !on;
      const few = recoveryCodes !== null && recoveryCodes <= FEW_CODES;
      text.classList.toggle("two-factor-few", few);
      text.textContent = !on
        ? t("twoFactor.offHint")
        : [recoveryCodes === null ? "" : t("twoFactor.left", { count: recoveryCodes }), few ? t("twoFactor.few") : ""].filter(Boolean).join(" ");
      buttons.replaceChildren(
        ...(on
          ? [button(t("twoFactor.newCodes"), () => showNewCodesDialog(reload)), button(t("twoFactor.turnOff"), () => showTurnOffDialog(reload), true)]
          : [button(t("twoFactor.turnOn"), () => showTurnOnDialog(reload))]),
      );
    } catch (err) {
      text.textContent = errorMessage(err);
    }
  }
  const reload = () => void load();

  reload();
  return row([t("twoFactor.title"), badge], text, buttons);
}

function button(label: string, run: () => void, danger = false): HTMLButtonElement {
  return h("button", { type: "button", class: danger ? "small-button danger" : "small-button", onclick: run }, label);
}

interface Dialog {
  dialog: HTMLDialogElement;
  form: HTMLFormElement;
  error: HTMLElement;
  /** What the form's button does now: the dialog goes through steps in the same form. */
  onSubmit: (run: () => Promise<void>, failed?: (err: unknown) => void) => void;
  submit: (label: string, danger?: boolean) => HTMLButtonElement;
  cancel: () => HTMLButtonElement;
}

function openDialog(done: () => void): Dialog | null {
  if (document.querySelector(".two-factor-dialog")) return null;
  const form = h("form", { class: "form" });
  const error = h("p", { class: "error", role: "alert" });
  const dialog = h("dialog", { class: "dialog two-factor-dialog", "aria-labelledby": "two-factor-title" }, form);
  let run: () => Promise<void> = async () => {};
  let failed: ((err: unknown) => void) | undefined;
  let busy = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error.textContent = "";
    try {
      await run();
    } catch (err) {
      error.textContent = errorMessage(err);
      failed?.(err);
    } finally {
      busy = false;
    }
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    done();
  });
  document.body.append(dialog);
  return {
    dialog,
    form,
    error,
    onSubmit: (r, f) => ((run = r), (failed = f)),
    submit: (label, danger) => h("button", { type: "submit", class: danger ? "danger" : "primary" }, label),
    cancel: () => h("button", { type: "button", onclick: () => dialog.close() }, t("common.cancel")),
  };
}

function showTurnOnDialog(done: () => void): void {
  const d = openDialog(done);
  if (!d) return;
  const identity = identityField();
  d.form.replaceChildren(
    dialogHead("two-factor-title", t("twoFactor.title"), () => d.dialog.close()),
    h("p", { class: "muted" }, t("twoFactor.intro")),
    identity.element,
    d.error,
    h("div", { class: "dialog-actions" }, d.cancel(), d.submit(t("twoFactor.continue"))),
  );
  d.onSubmit(async () => showKey(d, await api<{ key: string; uri: string }>("POST", "/api/auth/totp", identity.body())), identity.failed);
  d.dialog.showModal();
  identity.focus();
}

/** The key, three ways, and the field for its first code. */
function showKey(d: Dialog, { key, uri }: { key: string; uri: string }): void {
  const qr = h("div", { class: "invitation-qr" });
  void qrCode(uri, t("twoFactor.qrLabel")).then(
    (svg) => qr.replaceChildren(svg),
    () => qr.remove(),
  );
  const text = h("textarea", { readonly: true, rows: "2", class: "two-factor-key", "aria-label": t("twoFactor.key"), spellcheck: "false" }, key.match(/.{1,4}/g)!.join(" "));
  const copy = h("button", { type: "button" }, t("tokens.copy"));
  copy.addEventListener("click", () => void copyFrom(text, key, t("twoFactor.keyCopied")));
  const code = codeField(false);
  d.form.replaceChildren(
    dialogHead("two-factor-title", t("twoFactor.title"), () => d.dialog.close()),
    h("p", {}, t("twoFactor.scan")),
    qr,
    h("p", {}, h("a", { href: uri }, t("twoFactor.openApp"))),
    h("p", { class: "muted" }, t("twoFactor.keyHint")),
    h("div", { class: "field" }, text, copy),
    code.element,
    d.error,
    h("div", { class: "dialog-actions" }, d.cancel(), d.submit(t("twoFactor.turnOnNow"))),
  );
  d.onSubmit(
    async () => {
      const { recoveryCodes } = await api<{ recoveryCodes: string[] }>("POST", "/api/auth/totp/confirm", { code: code.input.value });
      setTwoFactor(true);
      showToast(t("twoFactor.turnedOn"));
      showRecoveryCodes(d, recoveryCodes);
    },
    () => code.input.select(),
  );
  code.input.focus({ preventScroll: true });
}

/** The recovery codes, once: to copy or download. */
function showRecoveryCodes(d: Dialog, codes: string[]): void {
  const all = codes.join("\n");
  const list = h("textarea", { readonly: true, rows: String(codes.length), class: "two-factor-codes", "aria-label": t("twoFactor.recoveryCodes"), spellcheck: "false" }, all);
  const copy = h("button", { type: "button" }, t("tokens.copy"));
  copy.addEventListener("click", () => void copyFrom(list, all, t("twoFactor.codesCopied")));
  const download = h("button", { type: "button" }, t("twoFactor.download"));
  download.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([`Helium Notes, ${location.host}\n${t("twoFactor.recoveryCodes")}\n\n${all}\n`], { type: "text/plain" }));
    h("a", { href: url, download: "helium-notes-recovery-codes.txt" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  d.form.replaceChildren(
    dialogHead("two-factor-title", t("twoFactor.recoveryCodes"), () => d.dialog.close()),
    h("p", {}, t("twoFactor.recoveryText")),
    h("div", { class: "field" }, list),
    h("div", { class: "dialog-actions" }, copy, download, d.submit(t("note.done"))),
  );
  d.onSubmit(async () => d.dialog.close());
  d.dialog.scrollTop = 0;
}

function showNewCodesDialog(done: () => void): void {
  const d = openDialog(done);
  if (!d) return;
  const identity = identityField();
  d.form.replaceChildren(
    dialogHead("two-factor-title", t("twoFactor.newCodesTitle"), () => d.dialog.close()),
    h("p", { class: "muted" }, t("twoFactor.newCodesText")),
    identity.element,
    d.error,
    h("div", { class: "dialog-actions" }, d.cancel(), d.submit(t("twoFactor.makeCodes"))),
  );
  d.onSubmit(
    async () => showRecoveryCodes(d, (await api<{ recoveryCodes: string[] }>("POST", "/api/auth/totp/recovery-codes", identity.body())).recoveryCodes),
    identity.failed,
  );
  d.dialog.showModal();
  identity.focus();
}

function showTurnOffDialog(done: () => void): void {
  const d = openDialog(done);
  if (!d) return;
  const identity = identityField();
  d.form.replaceChildren(
    dialogHead("two-factor-title", t("twoFactor.turnOffTitle"), () => d.dialog.close()),
    h("p", { class: "muted" }, t("twoFactor.turnOffText")),
    identity.element,
    d.error,
    h("div", { class: "dialog-actions" }, d.cancel(), d.submit(t("twoFactor.turnOffNow"), true)),
  );
  d.onSubmit(async () => {
    await api("DELETE", "/api/auth/totp", identity.body());
    setTwoFactor(false);
    showToast(t("twoFactor.turnedOff"));
    d.dialog.close();
  }, identity.failed);
  d.dialog.showModal();
  identity.focus();
}

async function copyFrom(field: HTMLTextAreaElement, text: string, copied: string): Promise<void> {
  field.select();
  try {
    await navigator.clipboard.writeText(text);
    showToast(copied);
  } catch {
    // No clipboard access (plain HTTP): the text is selected, to copy by hand.
  }
}
