import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises";

/** RFC 6238 with the settings every authenticator app supports: SHA-1, 6 digits, 30 seconds. */
const STEP_MS = 30_000;
const DIGITS = 6;
const KEY_BYTES = 20;

/** Steps accepted before and after the current one: clocks a little apart, a code typed slowly. */
const WINDOW = 1;

/** How far a first code is looked for, to say that a clock is wrong: an hour, in steps. */
const CLOCK_SEARCH = 120;

/** How long a key shown to be added to an authenticator app waits for its first code. */
const PENDING_MS = 10 * 60_000;

export const RECOVERY_CODES = 10;
const RECOVERY_LENGTH = 12;
/** As the setup code's: no 0/O or 1/I. 32 symbols, so a random byte maps to one without bias. */
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function toBase32(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(value >>> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** The bytes of a base32 text, or null when it is not one. */
export function fromBase32(text: string): Buffer | null {
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of text) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) return null;
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(bytes);
}

/** The code of a time step (RFC 4226's truncation of the HMAC). */
export function totpCode(key: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS).padStart(DIGITS, "0");
}

export const stepAt = (ms: number): number => Math.floor(ms / STEP_MS);

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const hashCode = (code: string): string => createHash("sha256").update(code).digest("hex");

interface Stored {
  key: Buffer;
  /** SHA-256 of each recovery code not used yet. */
  recovery: string[];
}

/** What a code given turned out to be. `used`: right, but it was used already. */
export type CodeCheck = { result: "ok" } | { result: "recovery"; left: number } | { result: "used" | "wrong" | "unreadable" };

export type Confirmation = { result: "ok"; recoveryCodes: string[] } | { result: "none" | "wrong" } | { result: "clock"; minutes: number };

/**
 * Two-factor login (Requirements: 58): the key shared with the user's authenticator app and the
 * hashes of the recovery codes, in one file. The file being there is what turns it on.
 *
 * As the password's file, it is looked at again at every use, so `helium disable-2fa` (which
 * deletes it from another process) takes effect on the running server at once. The key has to be
 * readable to check codes, so it is not hashed; like all of `.auth/` it is not in the ZIP download.
 *
 * Callers run `check`, `confirm` and `newRecoveryCodes` one at a time (Auth.attempt, Auth.exclusive).
 */
export class TotpStore {
  /** The step of the last code accepted: that one and earlier ones are refused, so a code works once. */
  private lastStep = -1;
  /** A key shown to a session, not on until its first code is accepted. In memory only. */
  private pending: { session: string; key: Buffer; expiresAt: number } | null = null;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether codes are asked for. True for a file that cannot be read too: never the password alone. */
  async isOn(): Promise<boolean> {
    try {
      await stat(this.file);
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }

  /** How many recovery codes are left; null when off or unreadable. */
  async recoveryLeft(): Promise<number | null> {
    return (await this.read())?.recovery.length ?? null;
  }

  /** A new key for `session` to add to an authenticator app; replaces one still waiting. In base32. */
  begin(session: string): string {
    const key = randomBytes(KEY_BYTES);
    this.pending = { session, key, expiresAt: this.now() + PENDING_MS };
    return toBase32(key);
  }

  /** The first code of the key waiting: when right, two-factor login is on, with new recovery codes. */
  async confirm(session: string, input: string): Promise<Confirmation> {
    const pending = this.pending;
    if (!pending || pending.session !== session || this.now() >= pending.expiresAt) return { result: "none" };
    const code = normalize(input);
    const current = stepAt(this.now());
    for (let distance = 0; distance <= CLOCK_SEARCH; distance++) {
      for (const step of distance ? [current - distance, current + distance] : [current]) {
        if (!same(totpCode(pending.key, step), code)) continue;
        if (distance > WINDOW) return { result: "clock", minutes: Math.max(1, Math.round((distance * STEP_MS) / 60_000)) };
        const recoveryCodes = makeRecoveryCodes();
        await this.write({ key: pending.key, recovery: recoveryCodes.map((c) => hashCode(normalize(c))) });
        this.pending = null;
        this.lastStep = step;
        return { result: "ok", recoveryCodes };
      }
    }
    return { result: "wrong" };
  }

  /** Checks a code of the authenticator app, or a recovery code, and uses it up. */
  async check(input: string): Promise<CodeCheck> {
    const stored = await this.read();
    if (!stored) return { result: "unreadable" };
    const code = normalize(input);
    if (/^\d{6}$/.test(code)) {
      const current = stepAt(this.now());
      let used = false;
      for (let step = current - WINDOW; step <= current + WINDOW; step++) {
        if (!same(totpCode(stored.key, step), code)) continue;
        if (step > this.lastStep) {
          this.lastStep = step;
          return { result: "ok" };
        }
        used = true;
      }
      return { result: used ? "used" : "wrong" };
    }
    if (code.length !== RECOVERY_LENGTH) return { result: "wrong" };
    const hash = hashCode(code);
    const recovery = stored.recovery.filter((h) => !same(h, hash));
    if (recovery.length === stored.recovery.length) return { result: "wrong" };
    // Taken out of the file before it opens anything: a restart does not bring it back.
    await this.write({ key: stored.key, recovery });
    return { result: "recovery", left: recovery.length };
  }

  /** Replaces every recovery code; null when the file cannot be read. */
  async newRecoveryCodes(): Promise<string[] | null> {
    const stored = await this.read();
    if (!stored) return null;
    const codes = makeRecoveryCodes();
    await this.write({ key: stored.key, recovery: codes.map((c) => hashCode(normalize(c))) });
    return codes;
  }

  /** Turns two-factor login off. Returns false when it was off. */
  async remove(): Promise<boolean> {
    this.pending = null;
    try {
      await unlink(this.file);
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }

  private async read(): Promise<Stored | null> {
    try {
      const data = JSON.parse(await readFile(this.file, "utf8")) as { key?: unknown; recovery?: unknown };
      const key = typeof data.key === "string" ? fromBase32(data.key) : null;
      if (key?.length !== KEY_BYTES || !Array.isArray(data.recovery) || !data.recovery.every((h) => typeof h === "string")) return null;
      return { key, recovery: data.recovery };
    } catch {
      return null;
    }
  }

  private async write({ key, recovery }: Stored): Promise<void> {
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify({ key: toBase32(key), recovery })}\n`, { mode: 0o600 });
    await rename(tmp, this.file);
  }
}

/** `ABCD-EFGH-JKLM`, as many as RECOVERY_CODES. */
function makeRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODES }, () =>
    Array.from(randomBytes(RECOVERY_LENGTH), (b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length])
      .join("")
      .match(/.{4}/g)!
      .join("-"),
  );
}

/** A code as typed or pasted: spaces and dashes out, letters in capitals. */
function normalize(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function isNotFound(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
}
