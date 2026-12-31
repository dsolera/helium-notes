import { t } from "../shared/i18n";
import { formatSize } from "../shared/format";
import { NAME_CHARACTERS } from "../shared/links";
import { wipeLocalData } from "./wipe";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly data: Record<string, unknown>,
  ) {
    super(`${code} (HTTP ${status})`);
  }
}

let onSessionEnded: () => void = () => {};

/** Called when a request is refused because this device's session has ended. */
export function setSessionEndedHandler(handler: () => void): void {
  onSessionEnded = handler;
}

let noteWritten: () => void = () => {};

/**
 * Called after the server accepts a change to the notes or attachments (a save, a ticked task,
 * a rename, a delete): what depends on them all, such as the due dot (due.ts), is asked again.
 */
export function onNoteWrite(handler: () => void): void {
  noteWritten = handler;
}

let serverVersion: (version: string) => void = () => {};

/** Called at each answer with the version the server runs, which an update changes under an open page (update.ts). */
export function onServerVersion(handler: (version: string) => void): void {
  serverVersion = handler;
}

let frontSignIn: (needed: boolean) => void = () => {};

/** Called with true when a sign-in page in front of the server answers in its place, with false when the server answers (front-sign-in.ts). */
export function onFrontSignIn(handler: (needed: boolean) => void): void {
  frontSignIn = handler;
}

/**
 * How long a request may take before it counts as failed, as if offline. Without a limit, a
 * server whose machine does not answer at all (rather than refusing the connection) keeps a
 * request waiting until the browser gives up, often 20 seconds or more.
 */
export const REQUEST_TIMEOUT_MS = 8000;

/** Extra time per byte sent, so large notes on a slow connection are not cut off (about 20 KB/s). */
const MS_PER_BYTE_SENT = 1 / 20;

/** A request that failed without an answer from the server: offline, unreachable or too slow. */
export class NetworkError extends Error {}

/**
 * Stopped by a sign-in page in front of the server (Cloudflare Access and the like), whose session
 * has ended. The server was not reached, so what works offline works the same, and is tried again.
 */
export class FrontSignInError extends NetworkError {}

/**
 * Whether an answer without the server's own header comes from a sign-in page in front of it: a
 * redirect (Helium Notes' API never makes one), a 401, Cloudflare's challenge, or a web page where
 * data was asked. Not any 403: a firewall may refuse one request alone, and signing in would not help.
 */
function fromFrontSignIn(res: Response): boolean {
  if (res.type === "opaqueredirect" || res.status === 401) return true;
  if (res.headers.get("cf-mitigated") === "challenge") return true;
  return res.ok && /^text\/html\b/i.test(res.headers.get("Content-Type") ?? "");
}

/**
 * Calls the API, with a JSON body, or a file's bytes when `body` is a Blob. `keepalive` lets a request finish while the page is being hidden or closed
 * (used to save edits); browsers allow it only for small bodies, so it is dropped for big ones.
 * Fails with NetworkError at once when the device knows it is offline, and after a time limit
 * when the server does not answer.
 */
export async function api<T>(method: string, path: string, body?: unknown, options: { keepalive?: boolean } = {}): Promise<T> {
  // A file (a Blob) is sent as it is: an attachment. Anything else as JSON.
  const raw = body instanceof Blob ? body : undefined;
  const json = raw !== undefined || body === undefined ? undefined : JSON.stringify(body);
  const size = raw?.size ?? json?.length ?? 0;
  if (navigator.onLine === false) throw new NetworkError("offline");
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      // Not followed: a redirect is a sign-in page in front of the server (fromFrontSignIn).
      redirect: "manual",
      headers: raw ? { "Content-Type": "application/octet-stream" } : json === undefined ? undefined : { "Content-Type": "application/json" },
      body: raw ?? json,
      keepalive: options.keepalive === true && json !== undefined && size < 60_000,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS + size * MS_PER_BYTE_SENT),
    });
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : String(err));
  }
  // None in an answer that is not Helium Notes' own (a proxy's error page).
  const version = res.headers.get("X-Helium-Version");
  if (version) {
    serverVersion(version);
    frontSignIn(false);
  } else if (fromFrontSignIn(res)) {
    frontSignIn(true);
    throw new FrontSignInError(`sign-in in front of the server (HTTP ${res.status})`);
  }
  let data: Record<string, unknown>;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch (err) {
    // Cut off while reading (timed out): no usable answer. An error page without JSON is fine.
    if (res.ok || (err instanceof DOMException && err.name === "TimeoutError")) {
      throw new NetworkError(err instanceof Error ? err.message : String(err));
    }
    data = {};
  }
  if (!res.ok) {
    const code = typeof data.error === "string" ? data.error : `http_${res.status}`;
    if (res.status === 401 && code === "unauthenticated") {
      await wipeLocalData();
      onSessionEnded();
    }
    throw new ApiError(res.status, code, data);
  }
  if (method !== "GET" && /^\/api\/(note|attachment|import)\b/.test(path)) noteWritten();
  return data as T;
}

/** A message for the user explaining a failed request. */
/** A failure that is not the server's, whose message says what to do (`near:here` without a position). */
export class MessageError extends Error {}

export function errorMessage(err: unknown): string {
  if (err instanceof MessageError) return err.message;
  if (err instanceof FrontSignInError) return t("frontSignIn.text");
  if (err instanceof ApiError) {
    switch (err.code) {
      case "wrong_password":
        return t("error.wrongPassword");
      case "wrong_setup_code":
        return t("error.wrongSetupCode");
      case "weak_password":
        return typeof err.data.message === "string" ? err.data.message : t("error.weakPassword");
      case "too_many_attempts":
        return tooManyAttempts(Number(err.data.retryAfter));
      case "already_set":
        return t("error.alreadySet");
      case "unauthenticated":
        return t("error.unauthenticated");
      case "too_large":
        return t("error.tooLarge");
      case "storage_full":
        return t("error.storageFull", { used: formatSize(Number(err.data.used)), limit: formatSize(Number(err.data.limit)) });
      case "notes_and_tasks":
        return t("error.notesAndTasks");
      case "password_required":
        return t("error.passwordRequired");
      case "code_required":
        return t("error.codeRequired");
      case "wrong_code":
        return t("error.wrongCode");
      case "code_used":
        return t("error.codeUsed");
      case "clock_off":
        return t("error.clockOff", { count: Number(err.data.minutes) });
      case "two_factor_expired":
        return t("error.twoFactorExpired");
      case "two_factor_on":
        return t("error.twoFactorOn");
      case "two_factor_off":
        return t("error.twoFactorOff");
      case "two_factor_unreadable":
        return t("error.twoFactorUnreadable");
      case "interface_off":
        return t("error.interfaceOff", { settings: t("menu.settings") });
      case "too_many_tokens":
        return t("error.tooManyTokens");
      case "name_characters":
        return t("rename.nameCharacters", { characters: NAME_CHARACTERS });
      case "folder_characters":
        return t("rename.folderCharacters", { characters: NAME_CHARACTERS });
      case "note_file":
        return t("error.noteFile");
      case "demo":
        return t("demo.notAvailable");
      default:
        return t("error.other", { code: err.code });
    }
  }
  return t("error.offline");
}

/** Too many attempts, and how long to wait: a moment, seconds, or minutes. */
function tooManyAttempts(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 1) return t("error.tooManyAttemptsMoment");
  if (seconds < 90) return t("error.tooManyAttemptsSeconds", { count: seconds });
  return t("error.tooManyAttemptsMinutes", { count: Math.ceil(seconds / 60) });
}
