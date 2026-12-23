/**
 * Signs that a package is no longer maintained, for check.ts:
 *
 * - deprecated on npm: every installed package, those brought in by others included;
 * - its GitHub repository archived, or gone: direct dependencies only;
 * - no release for QUIET_YEARS: direct dependencies only. Only a hint: a small package can be finished.
 */
const QUIET_YEARS = 2;

async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index]!);
      }
    }),
  );
  return results;
}

async function get(url: string): Promise<{ status: number; body: any }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  return { status: response.status, body: response.ok ? await response.json() : null };
}

/** "owner/name" of a package's GitHub repository, from any of the forms package.json allows. */
export function githubRepo(repository: unknown): string | null {
  const url = typeof repository === "string" ? repository : (repository as { url?: string } | undefined)?.url;
  if (!url) return null;
  const match =
    url.match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/#].*)?$/) ??
    url.match(/^(?:github:)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:#.*)?$/);
  return match?.[1] ?? null;
}

/** Prints the findings; throws, after printing the rest, when something could not be read. */
export async function checkMaintenance() {
  const errors: string[] = [];
  const attempt = async <T>(what: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      errors.push(`${what} (${error instanceof Error ? error.message : error})`);
      return null;
    }
  };

  const manifest = await Bun.file("package.json").json();
  const direct = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  const lock = Bun.JSONC.parse(await Bun.file("bun.lock").text()) as { packages: Record<string, [string]> };
  const installed = [...new Set(Object.values(lock.packages).map((entry) => entry[0]))];

  let deprecated = 0;
  await pool(installed, 10, (id) =>
    attempt(id, async () => {
      const at = id.lastIndexOf("@");
      const name = id.slice(0, at);
      const { status, body } = await get(`https://registry.npmjs.org/${name.replace("/", "%2f")}/${id.slice(at + 1)}`);
      if (!body) throw new Error(`npm answered ${status}`);
      if (!body.deprecated) return;
      deprecated++;
      console.log(`DEPRECATED: ${id}${direct.includes(name) ? "" : " (brought in by another package)"}: ${body.deprecated}`);
    }),
  );

  const repos = new Map<string, string[]>();
  const elsewhere: string[] = [];
  let quiet = 0;
  await pool(direct, 6, (name) =>
    attempt(name, async () => {
      const { status, body } = await get(`https://registry.npmjs.org/${name.replace("/", "%2f")}`);
      if (!body) throw new Error(`npm answered ${status}`);
      const latest = body["dist-tags"].latest;
      const released = Object.entries(body.time as Record<string, string>)
        .filter(([version]) => version !== "created" && version !== "modified")
        .map(([, date]) => date)
        .sort()
        .at(-1)!;
      if (Date.now() - Date.parse(released) > QUIET_YEARS * 365.25 * 86_400_000) {
        quiet++;
        console.log(`QUIET: ${name} ${latest}, last release ${released.slice(0, 10)}`);
      }
      const repo = githubRepo(body.repository);
      if (repo) repos.set(repo, [...(repos.get(repo) ?? []), name]);
      else elsewhere.push(name);
    }),
  );

  if (elsewhere.length) {
    console.log(`Not on GitHub, only npm's dates and notices checked: ${elsewhere.sort().join(", ")}`);
  }

  // One request per repository: GitHub allows 60 an hour without an account.
  let archived = 0;
  await pool([...repos], 4, ([repo, names]) =>
    attempt(repo, async () => {
      const { status, body } = await get(`https://api.github.com/repos/${repo}`);
      if (status === 404) {
        archived++;
        console.log(`REPOSITORY GONE: ${repo} (${names.join(", ")})`);
        return;
      }
      if (!body) throw new Error(`GitHub answered ${status}`);
      if (!body.archived) return;
      archived++;
      console.log(`ARCHIVED: ${repo} (${names.join(", ")}), last push ${String(body.pushed_at).slice(0, 10)}`);
    }),
  );

  console.log(
    `${installed.length} packages: ${deprecated} deprecated; ${direct.length} direct ones in ${repos.size} repositories: ` +
      `${archived} archived or gone, ${quiet} without a release for ${QUIET_YEARS} years`,
  );
  if (errors.length) throw new Error(`${errors.length} could not be read: ${errors.slice(0, 5).join("; ")}`);
}
