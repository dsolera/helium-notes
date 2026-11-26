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
 * Calls the API. `keepalive` lets a request finish while the page is being hidden or closed
 * (used to save edits); browsers allow it only for small bodies, so it is dropped for big ones.
 * Fails with NetworkError at once when the device knows it is offline, and after a time limit
 * when the server does not answer.
 */
export async function api<T>(method: string, path: string, body?: unknown, options: { keepalive?: boolean } = {}): Promise<T> {
  const json = body === undefined ? undefined : JSON.stringify(body);
  if (navigator.onLine === false) throw new NetworkError("offline");
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: json === undefined ? undefined : { "Content-Type": "application/json" },
      body: json,
      keepalive: options.keepalive === true && (json?.length ?? 0) < 60_000,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS + (json?.length ?? 0) * MS_PER_BYTE_SENT),
    });
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : String(err));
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
  return data as T;
}

/** A message for the user explaining a failed request. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case "wrong_password":
        return "Wrong password.";
      case "wrong_setup_code":
        return "Wrong setup code. Check the server log for the current one.";
      case "weak_password":
        return typeof err.data.message === "string" ? err.data.message : "Choose a longer password.";
      case "too_many_attempts":
        return `Too many attempts. Try again in ${formatWait(Number(err.data.retryAfter))}.`;
      case "already_set":
        return "A password is already set. Reload the page to log in.";
      case "unauthenticated":
        return "Your session has ended. Log in again.";
      default:
        return `Something went wrong (${err.code}).`;
    }
  }
  return "The server cannot be reached. Check your connection and try again.";
}

function formatWait(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 1) return "a moment";
  if (seconds < 90) return `${seconds} seconds`;
  return `${Math.ceil(seconds / 60)} minutes`;
}
