/**
 * Notices changes made elsewhere (Requirements: 6): while the page is on screen, the server is
 * asked every few seconds for its change number (`GET /api/changes`), and `changed` is called when
 * it differs from the last one dealt with. The number covers every note, so one small request
 * serves the note shown, its widgets and the notes embedded in it.
 */
import { api } from "./api";

/** How often the server is asked. */
export const POLL_MS = 5000;
/** The pauses after a failed request, first ones short: back in the foreground, a phone's network takes a moment. */
const RETRY_MS = [1000, 2000, 2000];

/** The last number dealt with, kept from page to page: what changed while the next one loads is not missed. */
const lastKnown: { number?: string } = {};

export interface ChangeWatch {
  /** Asks at once: back in the foreground, or online. */
  resume(): void;
  stop(): void;
}

export interface WatchOptions {
  ask?: () => Promise<string>;
  /** Whether the page is on screen: not asked otherwise, until `resume`. */
  visible?: () => boolean;
  known?: { number?: string };
  every?: number;
  retries?: readonly number[];
}

/** `changed` answers false when it could not look at the change now: it is called again at the next request. */
export function watchChanges(changed: () => Promise<boolean>, options: WatchOptions = {}): ChangeWatch {
  const {
    ask = async () => (await api<{ change: string }>("GET", "/api/changes")).change,
    visible = () => document.visibilityState === "visible",
    known = lastKnown,
    every = POLL_MS,
    retries = RETRY_MS,
  } = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The request whose answer counts: one left hanging while the phone slept is passed over. */
  let current = 0;
  let failures = 0;

  async function check(): Promise<void> {
    const id = ++current;
    if (!visible()) return;
    try {
      const number = await ask();
      if (id !== current) return;
      failures = 0;
      // The first ever: the page is being loaded, as it is now.
      if (known.number === undefined || (number !== known.number && (await changed()))) known.number = number;
    } catch {
      failures++;
    }
    if (id === current) timer = setTimeout(() => void check(), failures ? (retries[failures - 1] ?? every) : every);
  }

  const resume = () => {
    clearTimeout(timer);
    failures = 0;
    void check();
  };
  resume();
  return {
    resume,
    stop() {
      clearTimeout(timer);
      current = -1;
    },
  };
}
