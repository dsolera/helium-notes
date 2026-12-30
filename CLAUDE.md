# Helium Notes

Personal note-taking app. The spec is docs/requirements.md: read its distilled version before adding features, and keep both in sync when scope changes (see Docs below).

## Docs: distilled and complete

* The large docs each have a distilled version, written for AI agents, for everyday tasks, and the complete one for when very specific details are required:

  | Distilled (read for everyday tasks) | Complete (read only the part a task needs) |
  |---|---|
  | [docs/requirements-distilled.md](docs/requirements-distilled.md) | [docs/requirements.md](docs/requirements.md), the spec |
  | [docs/decisions-distilled.md](docs/decisions-distilled.md) | [docs/decisions.md](docs/decisions.md), every design decision with its reasons |
  | [docs/readme-distilled.md](docs/readme-distilled.md) | [README.md](README.md), setup and configuration, and [docs/manual/](docs/manual/README.md), the user's full reference, a file per topic |

  Never read a complete file whole: open only the requirement, entry or section needed.
* Keep each pair up to date in the same commit. The complete file changes first; then the distilled one: a requirement's line under the same number (numbers never reused); a decision's summary (a line or a few, naming its entry) under the matching topic, rewritten when the decision is reversed (decisions.md keeps the history); a README or manual section added, removed or changing what it covers, in its map (and in the manual's index, `docs/manual/README.md`).
* How to use a feature goes in the manual; the README keeps to setup, updating and configuration, with every environment variable and `config.yaml` option in its tables. Development is in `docs/dev-environment.md`, image builds and releases in `docs/build-image.md`.
* A change that asks an existing user to do anything beyond updating the container (an option or variable renamed or removed, a volume or port changed) gets a section in `docs/upgrading.md`, in the same commit.
* `src/server/docs.test.ts` checks the links between the docs and the README's table of options: run it after changing docs or `config-options.ts`.

## Environment

* Only Docker and git are needed on the development host ([docs/dev-environment.md](docs/dev-environment.md)). Do not install Bun, Node or other tools on it: run everything through containers. The repository is public: details of one developer's machines and network never go into committed files, but into `*.local.md` files (`docs/dev-environment.local.md`, `CLAUDE.local.md`), which are not committed.
* Dev server: `docker compose up` (hot reload, port 3000, LAN only). Type-check: `docker compose run --rm helium-notes bun run typecheck`. Tests: `docker compose run --rm helium-notes bun run test` (not `bun test`: the script sets the timeout; add paths to run some files only). It prints only failing tests, with their errors, and the totals: read that one report, do not re-run to see details or pipe it through `tail`.
* Keep dependencies up to date and free of known vulnerabilities (npm packages, Bun, the Debian base image), major versions included, with the `dependency-check` skill (`.claude/skills/dependency-check/SKILL.md`). Run it when adding a dependency or starting a feature, at most once a day: the log in `docs/dev-environment.local.md` (not committed) tells whether today's check is done, and each check is recorded there.
* Production image: built on GitHub for each release, when a tag `v<version>` matching `package.json` is pushed (`.github/workflows/image.yml`: both platforms to `ghcr.io/dsolera/helium-notes`, then a GitHub release, announced in Discussions, and the images before `RETIRE_BELOW`, in `cleanup.yml`, are deleted from the registry); to publish one, only when the user asks, use the `release` skill (`.claude/skills/release/SKILL.md`); the README's run instructions and `compose.image.yaml` default to it. Local builds, to try the image before a release: `scripts/build-image.sh`; `scripts/copy-image.sh` builds it and copies it over SSH to another host, such as a staging server (loading and running it there, with `HELIUM_IMAGE=helium-notes:latest`, is done by hand). AMD64 by default; `--platform arm64` (or `PLATFORM=arm64`) on both scripts builds and copies an ARM64 image instead. The build stage runs on the build machine's platform and cross-compiles, and the runtime stage runs no commands (no `RUN`), so either platform builds on either kind of host without emulation: keep it that way.
* The development environment should not be open to the internet. HTTPS features (PWA, service worker, offline) are tested on a staging container.

## Conventions

* Markdown files in the data folder are the source of truth. The SQLite index must always be rebuildable from them.
* All application data (notes, attachments, index, config, sessions, secrets) lives under `HELIUM_DATA_DIR`, the single `/data` volume, in development too. Never write persistent state anywhere else.
* Mobile first: design and test layouts for phones, then widen for desktop.
* Content (notes, attachments, anything from the data folder) is served only through `/api` routes, which require a session by default. Never add a top-level route or static file serving for data. The route table and the public API paths are pinned in `src/server/server.test.ts`: changing them must be a deliberate, reviewed decision.
* No plugin system or scripting inside notes; features are built in.
* Interface text only through the catalog: `t("area.what", { … })` from `src/shared/i18n`, its English in `src/shared/i18n/en.ts`, whole sentences with named placeholders and plural forms, never `t()` when a module loads. Dates, times, numbers and sizes only through `src/shared/format.ts`. Syntax (tags, attributes, queries, widget settings), special names, config keys, the server's log and the MCP and REST interfaces stay English (requirement 54).
* One font at a time, everywhere: Monaspace Argon by default, or Monaspace Neon, Fantasque Sans Mono or Maple Mono as chosen in Settings (`appearance.font`), all bundled, with ligatures on, and texture healing in the Monaspace ones (see the design decisions). Use `var(--font-mono)`, never a font's name; never add another font on your own initiative (each from outside Monaspace needs its own feature settings, symbols from Argon and a visual check: decisions.md, "Fonts from outside Monaspace") or load one from a CDN (the one exception: typeset math falls back to the device's own math font for symbols, decisions.md, "Math and calculations"), and never set `letter-spacing` on text (it turns ligatures off). Only weights 400 and 600 exist: use `var(--weight-strong)` for bold, never 700.
* Lists and tasks are written with `*`, not `-`, in what the app writes, the samples, examples and docs (`-` and `+` are still read).
* Note and folder names start with a capital letter (`Projects/Garden plan`) in the samples, examples, docs and tests; attachments keep their own names.
* Never commit notes or other user data (`data/` is ignored, except the empty `data/.gitkeep`, which keeps the folder owned by the user in a fresh clone).
* Line endings are LF (`.gitattributes`); shell scripts must stay LF.
* Versioning is semantic, in `package.json` (`version`), raised by hand in every commit that changes the app: the patch for a small change (a fix, a tweak), the minor for each step of the initial development (a feature), resetting the patch. 1.0.0 marks the end of the initial development; the user decides when. Docs-only commits keep the version. The server reports it (`/api/health`), the menu shows it, and `scripts/build-image.sh` tags the image with it.
* Both Docker Compose and plain `docker run` setups are supported at all times, for development and for running the image. Any change to ports, volumes, environment variables or startup must work and be documented for both.
