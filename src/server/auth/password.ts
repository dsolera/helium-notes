import { t } from "../../shared/i18n";
import { readFile, rename, stat, unlink, writeFile } from "node:fs/promises";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 512;

/** Returns a message explaining why a new password is not accepted, or null when it is fine. */
export function checkNewPassword(password: string): string | null {
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) return t("password.tooShort", { count: MIN_PASSWORD_LENGTH });
  if (length > MAX_PASSWORD_LENGTH) return t("password.tooLong", { count: MAX_PASSWORD_LENGTH });
  return null;
}

/** The cost of the argon2id hash: memory in KiB and passes. */
export interface HashCost {
  memoryCost: number;
  timeCost: number;
}

/** Bun's defaults (64 MiB, 2 passes): about half a second per hash or check on a Raspberry Pi 4. */
export const DEFAULT_HASH_COST: HashCost = { memoryCost: 65536, timeCost: 2 };

/**
 * A weak but fast hash, for tests only: they set and check the password in nearly every test,
 * and the real cost made them time out on slow hardware. A stored hash carries its own cost, so
 * checking it never depends on this setting.
 */
export const TEST_HASH_COST: HashCost = { memoryCost: 1024, timeCost: 1 };

/**
 * The single user's password, stored as an argon2id hash (PHC string) in one file.
 *
 * The file is re-read whenever it changes on disk, so `markling reset-password`
 * (which deletes it from another process) takes effect on the running server at once.
 */
export class PasswordStore {
  private cache: { ino: number; mtimeMs: number; hash: string } | null = null;

  constructor(
    private readonly file: string,
    private readonly cost: HashCost = DEFAULT_HASH_COST,
  ) {}

  /** The stored hash, or null when no password is set. */
  async getHash(): Promise<string | null> {
    let info;
    try {
      info = await stat(this.file);
    } catch (err) {
      if (isNotFound(err)) {
        this.cache = null;
        return null;
      }
      throw err;
    }

    if (this.cache && this.cache.ino === info.ino && this.cache.mtimeMs === info.mtimeMs) {
      return this.cache.hash;
    }

    const hash = (await readFile(this.file, "utf8")).trim();
    if (!hash) return null;
    this.cache = { ino: info.ino, mtimeMs: info.mtimeMs, hash };
    return hash;
  }

  async isSet(): Promise<boolean> {
    return (await this.getHash()) !== null;
  }

  async verify(password: string): Promise<boolean> {
    const hash = await this.getHash();
    if (!hash) return false;
    return Bun.password.verify(password, hash);
  }

  /** Hashes and stores a new password, replacing the file atomically. */
  async set(password: string): Promise<void> {
    const hash = await Bun.password.hash(password, { algorithm: "argon2id", ...this.cost });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${hash}\n`, { mode: 0o600 });
    await rename(tmp, this.file);
    this.cache = null;
  }

  /** Removes the password. Returns false when none was set. */
  async remove(): Promise<boolean> {
    this.cache = null;
    try {
      await unlink(this.file);
      return true;
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  }
}

function isNotFound(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
}
