import { watchStalls } from "./stalls";
import { Auth, passwordFile, totpFile } from "./auth/auth";
import { DEMO_SESSION_IDLE_MS } from "./auth/sessions";
import { PasswordStore } from "./auth/password";
import { TotpStore } from "./auth/totp";
import { loadConfig } from "./config";
import { startDemo } from "./demo";
import { parseConfig, readConfigText } from "./settings";
import { Notifier } from "./push";
import { deleteIndexFiles, INDEX_FILE, NoteIndex } from "./search-index";
import { startServer } from "./server";
import { ensureDataDirs } from "./storage";

const config = loadConfig();

/** `helium healthcheck`: used by the container HEALTHCHECK, exits 0 when the server answers. */
async function healthcheck(): Promise<never> {
  try {
    const res = await fetch(`http://127.0.0.1:${config.port}/api/health`, {
      signal: AbortSignal.timeout(3000),
    });
    process.exit(res.ok ? 0 : 1);
  } catch {
    process.exit(1);
  }
}

/**
 * `helium reset-password`: removes the password, and two-factor login with it. The running server then ends every session and
 * prints a new setup code to its log. Only deletes files, so it is safe to run as any user.
 */
async function resetPassword(): Promise<never> {
  const removed = await new PasswordStore(passwordFile(config.dataDir)).remove();
  await new TotpStore(totpFile(config.dataDir)).remove();
  console.log(
    removed
      ? "Password removed and all sessions ended. Open Helium Notes and set a new password with the setup code printed in the server log."
      : "No password was set. Open Helium Notes and set one with the setup code printed in the server log.",
  );
  process.exit(0);
}

/**
 * `helium disable-2fa`: turns two-factor login off, for when both the authenticator app and the
 * recovery codes are lost. The password, sessions and tokens stay. Only deletes a file.
 */
async function disableTwoFactor(): Promise<never> {
  const removed = await new TotpStore(totpFile(config.dataDir)).remove();
  console.log(
    removed
      ? "Two-factor login turned off: log in with the password alone. Its key and recovery codes are deleted; turn it on again on the Account page."
      : "Two-factor login was not on.",
  );
  process.exit(0);
}

async function main(): Promise<void> {
  // A public demo (demo.ts): decided before the folder is set up, which it may fill with the samples.
  const inFile = parseConfig(await readConfigText(config.dataDir)).options["demo.enabled"].value;
  const demo = await startDemo(config.dataDir, { inFile, fromEnv: config.demo }).catch((err: Error) => {
    console.error(`Demo: cannot be set up (${err.message}); the demo stays off`);
    return false;
  });
  await ensureDataDirs(config.dataDir).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EACCES" && err.code !== "EPERM") throw err;
    // Usually a folder Docker created as root for the bind mount: say how to fix it, not just EACCES.
    const uid = process.getuid?.();
    console.error(
      `Cannot write to the data folder ${config.dataDir} (${err.code}: ${err.path ?? err.message}).\n` +
        `It must be writable by the user the server runs as${uid === undefined ? "" : ` (UID ${uid})`}. ` +
        `Docker creates missing folders as root: the data folder, and the folders on the way to a volume mounted inside it ` +
        `(notes/ for one at notes/Shared). Started as root with PUID and PGID, the container fixes those itself; ` +
        `with --user (or user: in Compose), create them first, or give them to that user on the host:\n` +
        `  sudo chown "$(id -u):$(id -g)" <the folder>\n` +
        `In development, in the repository folder:\n` +
        `  sudo chown -R "$(id -u):$(id -g)" data`,
    );
    process.exit(1);
  });

  const auth = await Auth.open({ dataDir: config.dataDir, demo });
  // A demo's visitors' sessions go after a day unused, not a month (Requirements: 56).
  setInterval(() => auth.sessions.prune(demo ? DEMO_SESSION_IDLE_MS : undefined), 60 * 60 * 1000).unref();

  // Built or brought up to date in the background: the server answers meanwhile. In development,
  // `bun --hot` runs this again on every change: the previous index (its watcher) is closed first.
  const hot = globalThis as { heliumIndex?: NoteIndex; heliumNotifyTimer?: Timer; heliumStalls?: () => void };
  hot.heliumStalls?.();
  hot.heliumStalls = watchStalls(auth.log);
  hot.heliumIndex?.close();
  const index = new NoteIndex(config.dataDir);
  hot.heliumIndex = index;

  // The daily notification of tasks due, and the reminders of tasks with a time: checked at
  // startup (a server down at their time sends them when it starts) and every minute.
  const notifier = new Notifier(config.dataDir, auth, index);
  const notify = async () => {
    await notifier.tick().catch((err) => console.error(`Daily notification failed: ${err instanceof Error ? err.message : err}`));
    await notifier.remind().catch((err) => console.error(`Reminders failed: ${err instanceof Error ? err.message : err}`));
  };
  clearInterval(hot.heliumNotifyTimer);
  hot.heliumNotifyTimer = setInterval(notify, 60 * 1000);
  hot.heliumNotifyTimer.unref();
  void notify();

  const server = startServer(config, auth, index, config.port, notifier);

  console.log(
    `Helium Notes ${config.version} listening on ${server.url} (data: ${config.dataDir}, ${config.dev ? "development" : "production"})`,
  );

  if (config.trustedProxies.length > 0) {
    console.log(`Trusting X-Forwarded-For from: ${config.trustedProxies.map((r) => r.text).join(", ")}`);
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      server.stop();
      index.close();
      auth.close();
      process.exit(0);
    });
  }
}

/**
 * `helium reindex`: deletes the search index. A running server notices at the next search or
 * backlinks request and rebuilds it from the notes; a stopped one rebuilds it when it starts.
 * Only deletes files, so it is safe to run as any user (as `reset-password`).
 */
function reindex(): never {
  const existed = deleteIndexFiles(config.dataDir);
  console.log(
    `${existed ? `Deleted ${INDEX_FILE}` : `No ${INDEX_FILE} to delete`}. Helium Notes rebuilds the index from the notes ` +
      "at the next search or opened note if it is running, or when it starts.",
  );
  process.exit(0);
}

if (process.argv.includes("healthcheck")) {
  await healthcheck();
} else if (process.argv.includes("reset-password")) {
  await resetPassword();
} else if (process.argv.includes("disable-2fa")) {
  await disableTwoFactor();
} else if (process.argv.includes("reindex")) {
  reindex();
} else {
  await main();
}
