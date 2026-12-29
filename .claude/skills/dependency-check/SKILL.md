---
name: dependency-check
description: The dependency and vulnerability check for Helium Notes - finds outdated npm packages, a new Bun or Debian base image, known CVEs (bun audit, Bun's own advisories) and packages no longer maintained, then updates, adapts the code, verifies and logs it. Use it whenever the user asks to check, update or upgrade dependencies, packages, Bun or the base image, asks whether anything is outdated, vulnerable, deprecated or abandoned, or mentions a CVE or security advisory; and, without being asked, before starting a feature or adding a dependency when today's check is not in the log yet.
---

# Dependency check

Everything runs in the container; nothing is installed on the host. Vulnerabilities are checked at the library and framework level only: no image scan. A question ("are we affected by…?", "anything outdated?") gets steps 1 and 2 and an answer, with no changes to files other than the log.

## 1. Check

```bash
docker compose pull --quiet && docker compose run --rm helium-notes bun .claude/skills/dependency-check/scripts/check.ts
```

The pull matters: `compose.yaml` names a minor version (`oven/bun:1.5`), so a patch release of Bun arrives by pulling, with no file to change.

* **Already checked today** (the script says so, from the log): stop there and tell the user what today's entry found. The check runs at most once a day. Go on only if they ask for it again or ask about a specific vulnerability.
* **`NOT CHECKED`** means that source could not be read (no network, GitHub's rate limit). Retry once (GitHub's limit, 60 requests an hour without an account, clears within the hour: the script uses about 20); if it still fails, say so in the report and the log. Never record it as clean.

## 2. Decide what to take

Take everything, major versions included, with these exceptions:

* **A major version that changes what the user sees or how the app works** (as Mermaid 13 did) is a change of its own, with its own commit, browser check and decisions.md entry. Take the rest now, log it as "out, not yet taken" with the reason, and tell the user.
* **A vulnerability without a fixed version:** work out whether Helium Notes reaches the vulnerable code, and tell the user what you found and the options. Do not hide it or swap the package on your own.

For each major version, read its release notes or migration guide before changing code.

### Packages no longer maintained

The script's section "still maintained?" gives signals, not verdicts. For each one not in the table below, find out what is behind it:

* **`DEPRECATED`** (npm's own notice, on the installed version): the strongest signal. The notice often names the replacement. On a package brought in by another, see whether a newer release of that one drops it.
* **`ARCHIVED`** or **`REPOSITORY GONE`:** read the repository's README, as the project may only have moved, and see whether npm still gets releases.
* **`QUIET`** (no release for two years): a small package can simply be finished. Look at the repository for unanswered bugs, security reports above all.

When a package really is abandoned, do not replace it as part of the check. Tell the user what it does in the app, how exposed it is (does it read untrusted input? does it run on the server?), and the options: keep it, a maintained alternative or fork, or a small implementation of our own. Replacing it is a change of its own, with a decisions.md entry.

When it is fine, add it here with the reason, so that the next check does not look into it again. Look again if its signal changes, or after about six months:

| Package | Signal | Why it is fine | Looked at |
|---|---|---|---|
| `@codemirror/language-data` | `ARCHIVED` | CodeMirror moved from GitHub to code.haverbeke.berlin, as the archived README says; its other packages are released from there | 2026-12-23 |
| `jsqr` | `QUIET` | Abandoned (last release and commit in 2021), but kept: no known vulnerability, no dependencies, runs only in the browser, on pixels, where the browser's own QR reader is missing or finds nothing. Its open bug with version 23 codes (cozmo/jsQR#251) did not show on clean codes of all 40 versions. **Re-assess from 2027-02-23** (two months, not six); alternatives: `qr`, `barcode-detector` | 2026-12-23 |
| `@iconify/types` | `QUIET` | Type definitions only (a development dependency, nothing of it runs), and finished: the icon data's format has not changed | 2026-12-26 |
| `@types/web-push` | `QUIET` | Type definitions only (a development dependency, nothing of it runs). Still needed: `web-push` 4.0.0 ships no types of its own | 2026-12-26 |

## 3. Update

```bash
docker compose run --rm helium-notes bun update --latest
```

Then read `git diff package.json`. Some packages need more than the command:

| Package | What to do |
|---|---|
| `mermaid`, `@mermaid-js/plugin-icons` | Pinned exactly (no `^`) and raised together, to the same release: the plugin requires the very same core. If the update moved only one or added a `^`, correct it. If `mermaid` is to wait, put both back |
| `@modelcontextprotocol/server`, `client` | Keep on the same version |
| `dompurify` | Must stay one copy: `find node_modules -path '*dompurify/package.json'` prints one line |
| `@fortawesome/fontawesome-free` | Regenerate the icons' search terms: `docker compose run --rm helium-notes bun scripts/icon-terms.ts` (a test fails until then) |

**A vulnerable transitive package:** update the package that brings it in. If that has no fixed release yet, add an `overrides` entry in `package.json` for the fixed version, and mention it in the log so that a later check removes it once it is no longer needed.

**A new minor or major Bun:** change every place the script lists under "version named in the repository" (`compose.yaml`, `BUN_VERSION` in the `Dockerfile`, the `docker run` commands in `docs/dev-environment.md`). Pull again, and raise `@types/bun` with it.

**Debian:** the tag (`trixie-slim`) follows its own updates, so a newer build needs no change here. Only a new stable release does, in the `Dockerfile`.

**The workflow's actions** (`.github/workflows/image.yml`) are pinned to commits, so they never move by themselves, and the script does not look at them. For each, list the versions with `git ls-remote --tags https://github.com/<owner>/<action>`; to take a newer one, read its release notes, then change the commit and the version in the comment together (of an annotated tag, the commit is on the line ending in `^{}`). The next release is what tries them.

## 4. Verify

Only if something changed, a pulled Bun included. In this order, fixing the code as needed (the image build is the slow one):

```bash
docker compose run --rm helium-notes bun run typecheck
docker compose run --rm helium-notes bun run test
scripts/build-image.sh --platform <amd64|arm64>
docker compose run --rm helium-notes bun audit
```

Build for the host's own platform (`uname -m`: `aarch64` is arm64, `x86_64` is amd64), so that the image can also be started there. After a major version of the server's packages (`hono`, Bun), start it on a throwaway data folder and another port, and check that `/api/health` answers. After an update to something drawn in the browser (CodeMirror, Mermaid, Temml, markdown-it), a major one especially, check it in the headless browser too: type-check and tests do not see rendering.

If an update breaks something you cannot fix reasonably, put that package back to its previous version, finish the others, and report it.

## 5. Record

**The log**, always, even when nothing was outdated: its date is how the next session knows that today's check is done. Add one row at the end of the log's table in `docs/dev-environment.local.md` (in a fresh clone, create the file with a `| Date | Step |` table), starting with exactly `Dependencies checked:` (the script looks for it). Say only what was really run:

```markdown
| 2026-12-22 | Dependencies checked: `bun audit` finds no vulnerabilities in 182 packages; Bun 1.5.0 has no advisory against it; no package newly deprecated or archived; updated @codemirror/view 6.44.3 to 6.44.4 and jwa 2.0.1 to 2.0.2; typecheck, tests and an image build pass |
```

That file is never committed, because the repository is public, and this skill is: keep details of anyone's machines out of the commit message and out of here.

**The version:** if committed files changed, raise the patch in `package.json`. If code had to be adapted in a way that involved a decision, record it in `docs/decisions.md` and `docs/decisions-distilled.md`.

**The commit:** commit when the user has asked for it; otherwise leave the changes in the working tree and offer. When the check comes before a feature, keep it a separate commit. The message follows the earlier ones:

```
Dependencies: Bun 1.5 (1.5.0) in compose.yaml, the Dockerfile and docs/dev-environment.md; markdown-it 15.1.1, @types/bun 1.5.0. bun audit finds no vulnerabilities (0.114.4)
```

**The dev server:** if Bun changed and the dev container is running, it is still on the old one. Offer to recreate it with `docker compose up -d`.

## 6. Report

Keep it short: vulnerabilities first (or that there are none), then packages no longer maintained, what was updated from which version to which, what was left and why, and the result of each verification. If a vulnerability was fixed, or Bun changed, say that people running the published image only get it with the next release: Bun and the packages are compiled into it.
