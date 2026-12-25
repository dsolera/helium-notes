/**
 * Who is asking, again (Requirements: 58): the field of the dialogs that open the notes to others
 * (making a token, allowing an app, sharing a folder) and of two-factor login's own. The password,
 * or, with two-factor login on, a code of the authenticator app instead, or a recovery code.
 * The server decides (confirmIdentity in server/auth/routes.ts): when it asks for the other one,
 * as two-factor login was turned on or off on another device meanwhile, the field changes.
 */
import { t } from "../shared/i18n";
import { ApiError } from "./api";
import { h } from "./dom";
import { passwordInput, revealablePasswordField, usernameHint } from "./views";

/** Whether two-factor login is on, as the server last said (`GET /api/auth/status`). */
let twoFactor = false;

export function setTwoFactor(on: boolean): void {
  twoFactor = on;
}

export function isTwoFactor(): boolean {
  return twoFactor;
}

export interface CodeField {
  element: HTMLElement;
  input: HTMLInputElement;
}

let fields = 0;

/**
 * The field for a code of the authenticator app: digits on a phone's keyboard, filled by password
 * managers that hold the key. With `recovery`, a button under it changes it to one for a recovery
 * code, and back.
 */
export function codeField(recovery = true): CodeField {
  const input = h("input", { type: "text", name: "code", id: `code-${++fields}`, required: true, spellcheck: "false", autocapitalize: "characters" });
  const label = h("label", { for: input.id });
  const other = h("button", { type: "button", class: "link-button" });
  let asksRecovery = false;
  const show = () => {
    label.textContent = asksRecovery ? t("twoFactor.recoveryCode") : t("twoFactor.code");
    other.textContent = asksRecovery ? t("twoFactor.useApp") : t("twoFactor.useRecovery");
    input.inputMode = asksRecovery ? "text" : "numeric";
    input.setAttribute("autocomplete", asksRecovery ? "off" : "one-time-code");
    input.placeholder = asksRecovery ? "XXXX-XXXX-XXXX" : "";
  };
  other.addEventListener("click", () => {
    asksRecovery = !asksRecovery;
    input.value = "";
    show();
    input.focus();
  });
  show();
  return { element: h("div", { class: "field" }, label, input, recovery && other), input };
}

export interface IdentityField {
  element: HTMLElement;
  /** What to send with the request: `password` or `code`. */
  body: () => { password: string } | { code: string };
  focus: () => void;
  /** After a request that failed: the field the server asks for, or what was typed selected to type again. */
  failed: (err: unknown) => void;
}

export function identityField(): IdentityField {
  const element = h("div", { class: "identity" });
  let input: HTMLInputElement;
  let asksCode: boolean;
  const show = (code: boolean) => {
    asksCode = code;
    if (code) {
      const field = codeField();
      input = field.input;
      element.replaceChildren(field.element);
    } else {
      input = passwordInput("current", "current-password");
      element.replaceChildren(usernameHint(), revealablePasswordField(t("tokens.yourPassword"), input));
    }
  };
  show(twoFactor);
  return {
    element,
    body: () => (asksCode ? { code: input.value } : { password: input.value }),
    focus: () => input.focus(),
    failed(err) {
      if (!(err instanceof ApiError)) return;
      const other = err.code === "code_required" ? true : err.code === "password_required" ? false : null;
      if (other !== null && other !== asksCode) {
        setTwoFactor(other);
        show(other);
        input.focus();
      } else if (["wrong_password", "wrong_code", "code_used"].includes(err.code)) input.select();
    },
  };
}
