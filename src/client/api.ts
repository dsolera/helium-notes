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

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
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
