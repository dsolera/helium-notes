/**
 * Whether this device had a session when it last reached the server: offline, such a device gets
 * the notes kept on it, New note and Search (main.ts, header.ts); one that never logged in gets
 * only "Cannot connect". A mark in localStorage, which the session wipe clears (wipe.ts).
 */
const SIGNED_IN_KEY = "markling:signed-in";

export function markSignedIn(): void {
  try {
    localStorage.setItem(SIGNED_IN_KEY, "true");
  } catch {
    // Storage unavailable: offline, the device is treated as never logged in.
  }
}

export function wasSignedIn(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN_KEY) === "true";
  } catch {
    return false;
  }
}
