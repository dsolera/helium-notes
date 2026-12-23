/**
 * The read-only half of the dependency check: reports, changes nothing.
 *
 *   docker compose run --rm helium-notes bun .claude/skills/dependency-check/scripts/check.ts
 *
 * A source that cannot be read is reported as NOT CHECKED, never as clean, and makes the
 * script exit with 1.
 */
import { checkMaintenance } from "./maintenance";

const LOG = "docs/dev-environment.local.md";
const failed: string[] = [];

function title(text: string) {
  console.log(`\n## ${text}`);
}

async function section(name: string, body: () => Promise<void>) {
  title(name);
  try {
    await body();
  } catch (error) {
    failed.push(name);
    console.log(`NOT CHECKED: ${error instanceof Error ? error.message : error}`);
  }
}

async function json(url: string): Promise<any> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

async function run(...args: string[]) {
  const child = Bun.spawn(["bun", ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { text: (out + err).trim(), code };
}

await section("Last check in the log", async () => {
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  if (!(await Bun.file(LOG).exists())) {
    console.log(`No ${LOG} yet (it is not committed): not checked yet, as far as is known`);
    return;
  }
  const rows = (await Bun.file(LOG).text())
    .split("\n")
    .filter((line) => /^\| \d{4}-\d\d-\d\d \| Dependencies checked/.test(line));
  const last = rows.at(-1);
  console.log(last ?? "none found");
  console.log(`Today is ${today}: ${last?.startsWith(`| ${today} `) ? "ALREADY CHECKED TODAY" : "not checked yet today"}`);
});

await section("npm packages: outdated (direct dependencies)", async () => {
  const { text, code } = await run("outdated");
  // With nothing outdated, it prints its own version line only.
  if (code !== 0 && !text.includes("|") && !text.includes("│")) {
    throw new Error(text.split("\n").find((line) => line.startsWith("error:")) ?? `exit code ${code}`);
  }
  console.log(text);
  if (text.split("\n").length === 1) console.log("Nothing outdated");
});

await section("npm packages: known vulnerabilities", async () => {
  const { text, code } = await run("audit");
  console.log(text);
  // It exits with 1 both for vulnerabilities found and for a registry it cannot reach.
  if (code !== 0) console.log(`(bun audit exit code ${code}: vulnerabilities above, or the audit itself failed)`);
  if (code !== 0 && !/GHSA-|vulnerabilit/i.test(text)) throw new Error("no audit result in the output");
});

await section("npm packages: still maintained?", checkMaintenance);

await section("Bun: version", async () => {
  const release = await json("https://api.github.com/repos/oven-sh/bun/releases/latest");
  const latest = String(release.tag_name).replace(/^bun-v/, "");
  console.log(`In use ${Bun.version}; latest ${latest} (${String(release.published_at).slice(0, 10)})`);
  console.log(Bun.semver.order(Bun.version, latest) < 0 ? "UPDATE AVAILABLE" : "Current");
});

await section("Bun: security advisories", async () => {
  const advisories = await json("https://api.github.com/repos/oven-sh/bun/security-advisories?per_page=100");
  if (!Array.isArray(advisories)) throw new Error("unexpected answer");
  let affected = 0;
  for (const advisory of advisories) {
    const ranges: string[] = (advisory.vulnerabilities ?? [])
      .map((entry: any) => entry.vulnerable_version_range)
      .filter(Boolean);
    // GitHub joins the bounds of a range with commas, semver with spaces.
    const hit = ranges.some((range) => Bun.semver.satisfies(Bun.version, range.replaceAll(",", " ")));
    if (hit) affected++;
    const state = hit ? "AFFECTED" : ranges.length ? "not affected" : "NO RANGE, READ IT";
    console.log(`${state}: ${advisory.ghsa_id} (${advisory.severity}, ${ranges.join("; ")}) ${advisory.summary}`);
  }
  console.log(`${advisories.length} advisories, ${affected} affecting Bun ${Bun.version}`);
});

await section("Bun: version named in the repository", async () => {
  for (const path of ["compose.yaml", "Dockerfile", "README.md", "docs/dev-environment.md"]) {
    const text = await Bun.file(path).text();
    const found = [...text.matchAll(/(?:oven\/bun:|BUN_VERSION=)(\d[\w.-]*)/g)].map((match) => match[1]);
    console.log(`${path}: ${found.join(", ") || "no version"}`);
  }
});

await section("Debian base image", async () => {
  const dockerfile = await Bun.file("Dockerfile").text();
  const tag = dockerfile.match(/^FROM debian:(\S+)/m)?.[1];
  if (!tag) throw new Error("no FROM debian: line in the Dockerfile");
  const used = await json(`https://hub.docker.com/v2/repositories/library/debian/tags/${tag}`);
  console.log(`debian:${tag}, last updated ${String(used.last_updated).slice(0, 10)}`);
  const response = await fetch("https://deb.debian.org/debian/dists/stable/Release", {
    signal: AbortSignal.timeout(20_000),
  });
  const codename = (await response.text()).match(/^Codename: (\S+)/m)?.[1];
  if (!response.ok || !codename) throw new Error("Debian's stable release could not be read");
  console.log(tag.startsWith(codename) ? `Current: ${codename} is Debian stable` : `NEW STABLE DEBIAN: ${codename}`);
});

if (failed.length) {
  console.log(`\nINCOMPLETE, not checked: ${failed.join("; ")}`);
  process.exit(1);
}
