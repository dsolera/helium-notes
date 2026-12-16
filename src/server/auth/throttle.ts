export interface ThrottleOptions {
  /** Failed attempts allowed before a delay is imposed. */
  freeAttempts: number;
  /** Delay after the first failure beyond the free ones; doubles with each further failure. */
  baseDelayMs: number;
  /** Upper bound of the delay. */
  maxDelayMs: number;
  /** Failures are forgotten after this long without a new one. */
  forgetAfterMs: number;
}

export const DEFAULT_THROTTLE: ThrottleOptions = {
  freeAttempts: 5,
  baseDelayMs: 2_000,
  maxDelayMs: 15 * 60_000,
  forgetAfterMs: 60 * 60_000,
};

/**
 * The overall limit (Auth.globalThrottle), of failures from every address together: more free
 * attempts than one address gets, and a shorter cap, as it also holds back the owner while it
 * lasts. Past it, guesses from anywhere come at most one per five minutes.
 */
export const GLOBAL_THROTTLE: ThrottleOptions = {
  freeAttempts: 20,
  baseDelayMs: 2_000,
  maxDelayMs: 5 * 60_000,
  forgetAfterMs: 60 * 60_000,
};

interface Entry {
  failures: number;
  lastFailure: number;
  blockedUntil: number;
}

const MAX_ENTRIES = 10_000;

/**
 * Rate limit for failed password (and setup code) attempts, keyed by client address.
 *
 * After a few free failures, each further failure blocks the key for an exponentially growing
 * delay, capped so that the owner is never locked out for long. Kept in memory: a restart
 * resets it, which is acceptable for a single-user app.
 *
 * Callers must serialize check-and-record (see Auth.exclusive), otherwise parallel requests
 * could all pass the check before any failure is recorded.
 */
export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly options: ThrottleOptions = DEFAULT_THROTTLE,
    private readonly now: () => number = Date.now,
  ) {}

  /** Milliseconds until the key may try again; 0 when it may try now. */
  retryAfterMs(key: string): number {
    const entry = this.current(key);
    if (!entry) return 0;
    return Math.max(0, entry.blockedUntil - this.now());
  }

  recordFailure(key: string): void {
    const now = this.now();
    const entry = this.current(key) ?? { failures: 0, lastFailure: now, blockedUntil: 0 };
    entry.failures += 1;
    entry.lastFailure = now;
    const excess = entry.failures - this.options.freeAttempts;
    if (excess > 0) {
      const delay = Math.min(this.options.maxDelayMs, this.options.baseDelayMs * 2 ** (excess - 1));
      entry.blockedUntil = now + delay;
    }
    this.entries.set(key, entry);
    if (this.entries.size > MAX_ENTRIES) this.prune();
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  private current(key: string): Entry | undefined {
    const entry = this.entries.get(key);
    if (entry && this.isStale(entry)) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  private isStale(entry: Entry): boolean {
    const now = this.now();
    return now - entry.lastFailure > this.options.forgetAfterMs && now >= entry.blockedUntil;
  }

  private prune(): void {
    for (const [key, entry] of this.entries) {
      if (this.isStale(entry)) this.entries.delete(key);
    }
  }
}
