# Development environment

What developing Helium Notes needs, and the commands: the dev server, sample notes, type-check and tests ([Development](#development)). Building the image, and releases: [build-image.md](build-image.md).

## The host

* Any 64-bit machine, amd64 or arm64, that runs Docker with Buildx and the Compose plugin, and git. Nothing else is installed on it: Bun and every other tool run in containers.
* Clone the repository onto the host's own disk. On a folder shared from another machine, file-change notifications (which hot reload needs), permissions and speed suffer.
* The dev server listens on port 3000, for the local network: open it from a computer and a phone there. **The development environment should not be open to the internet.**
* Settings of one machine (time zone, hostnames, hot reload, the host images are copied to, the public demo's address and deploy hook) go in `.env`, `.env.copy` and `.env.demo`, which are not committed. Notes about it go in a `*.local.md` file, not committed either.

## Features that need HTTPS

Installing the app, the service worker, offline and notifications work only on a secure origin: `localhost`, or HTTPS. Try them on a staging container of the image behind an HTTPS proxy, with test data of its own, or in a headless browser through `localhost` (below).

## Checks in a headless browser

Changes to the interface are looked at in the Playwright image, `mcr.microsoft.com/playwright`, with the `playwright` npm package of the same version installed inside it into a scratch folder.

* Run it against a throwaway Helium Notes, never your own notes: the `oven/bun` image of `compose.yaml` running `bun src/server/index.ts`, the repository mounted read-only, a copy of `samples/` as its `/data`, both containers on a Docker network of their own. The setup code is in that container's log; set the password with `POST /api/auth/setup`. With `HELIUM_DEMO=true` and an empty `/data` it fills itself with the samples and needs no login.
* Address it by the container's IP: under a hostname Bun's dev server refuses, unless `HELIUM_DEV_HOSTS` names it.
* For what needs a secure origin, forward `localhost:3000` inside the Playwright container to it (a few lines of `node:net`), then `context.setOffline(true)` tries offline.
* Emulate phones with Playwright's devices (`Pixel 7`), and look at both themes and a desktop width. No page may be wider than the screen.
* Keys sent by a script can outrun the editor's suggestions: pause briefly between them.
* Remove the containers and the network afterwards.

**Text missing from the catalog:** `appearance.language: qps-ploc` in `config.yaml` sets a pseudo-language, English made longer and accented between ⟦ ⟧. Interface text without ⟦ does not come from the catalog, and layouts that break with longer words show.

## The README's screenshots

`docs/images/` holds two screenshots, to take again when the interface changes visibly: `dashboard-desktop.png` (Dashboard, 1280×800 at `deviceScaleFactor: 2`, light theme) and `note-phone.png` (`Projects/Garden plan`, Playwright's `Pixel 7`, dark theme). Take them in a headless browser (above), never with your own notes, on the sample notes with current dates:

1. Start once with `HELIUM_DEMO=true` on an empty data folder, which fills it, and stop.
2. Take out `/data/.demo`, `/data/.auth` and `demo` in `config.yaml`, so that there is no banner. Delete Widget playground and Home's guide, whose tasks would fill the dashboard.
3. Start again without the variable, and set a password.

A third image, `phone-demo.gif`, is a recording of about 12 seconds on a phone's screen (390×720 at `deviceScaleFactor: 2`, light theme): two items of a short Shopping list ticked, one added, then Today, a line written in the journal, Done. It is made the same way, on a shorter copy of the sample notes with no tasks due (they put a dot on the menu): a Playwright script takes a screenshot after each step, with a circle drawn where it taps, and `gifenc` puts them together, each frame holding only what changed.

## Development

With the host ready (above), start the dev server:

```sh
docker compose up
```

Or, with plain Docker, the same setup as [compose.yaml](../compose.yaml):

```sh
docker run --rm -it --init --name helium-notes-dev \
  -p 3000:3000 \
  -v "$PWD:/app" -w /app \
  -v "$PWD/data:/data" \
  --tmpfs /tmp:exec \
  --user "$(id -u):$(id -g)" \
  -e HOME=/tmp \
  -e BUN_INSTALL_CACHE_DIR=/app/.cache/bun \
  -e NODE_ENV=development \
  -e TZ="${TZ:-$(cat /etc/timezone 2>/dev/null || echo UTC)}" \
  -e HELIUM_DEV_HOSTS="${HELIUM_DEV_HOSTS:-}" \
  -e HELIUM_DEV_HMR="${HELIUM_DEV_HMR:-}" \
  -e HELIUM_DATA_DIR=/data \
  -e HELIUM_PORT=3000 \
  oven/bun:1.5 sh -c "bun install && bun run dev"
```

Open `http://<host-ip>:3000` from a computer or phone on the local network. The development environment should not be open to the internet. Changes to the server reload automatically and the client uses hot module replacement. Development data is stored in `./data`, mounted at `/data` as in production, and is not committed.

Time zone: Bun follows the `TZ` variable only, not the host's time zone (`timedatectl`), so development would otherwise run on UTC and `today` in searches would change at midnight UTC. The plain `docker run` command above reads the host's setting from `/etc/timezone`. For Docker Compose, write it once into `.env` next to `compose.yaml` (not committed), which Compose reads by itself:

```sh
echo "TZ=$(cat /etc/timezone)" >> .env
```

A running dev server picks it up when its container is recreated, with `docker compose up`; `docker compose restart` keeps the old settings.

Behind an HTTPS proxy: Bun's development server answers only to IP addresses and `localhost`, so under a hostname the page or its hot reload (`/_bun/hmr`) is refused with "Blocked: Host header…" or "Blocked: Origin header does not match the dev server". Name the host in `HELIUM_DEV_HOSTS` (several separated by commas, without `https://` or a port; a leading `.` takes every subdomain), in `.env` for Docker Compose:

```sh
echo "HELIUM_DEV_HOSTS=dev.example.com" >> .env
```

or exported in the shell before the plain `docker run` command. The proxy must also pass the `Host` header on unchanged (nginx: `proxy_set_header Host $http_host;`) and let WebSockets through. The production image ignores the variable.

Testing on a phone: with hot reload on, the page reloads each time you come back to the browser from another app, losing what was typed, because phones drop its connection in the background and Bun reloads the page when it returns. Turn hot reload off in `.env` (or in the shell, for `docker run`); changes to the client then show when the page is reloaded by hand:

```sh
echo "HELIUM_DEV_HMR=false" >> .env
```

As for the time zone, the container must be recreated (`docker compose up -d`). The production image has no hot reload and ignores the variable.

On first start the setup code is printed in the `docker compose up` output. To reset the development password (the dev server must be running):

```sh
docker compose exec helium-notes bun run reset-password
# or
docker exec helium-notes-dev bun run reset-password
```

`bun run disable-2fa`, run the same way, turns two-factor login off.

To rebuild the development search index:

```sh
docker compose exec helium-notes bun run reindex
# or
docker exec helium-notes-dev bun run reindex
```

### Sample notes

[samples/notes/](../samples/notes) holds a small set of example notes, in subfolders, with images and other attachments. To try Helium Notes with them, copy them into the development data folder (existing files are kept):

```sh
mkdir -p data/notes && cp -r --update=none samples/notes/. data/notes/
```

The tests use the same notes as fixtures, and a [public demo](manual/public-demo.md#a-public-demo) starts with them and the sample templates, embedded in the executable ([src/server/demo-samples.ts](../src/server/demo-samples.ts): a file added to `samples/` is listed there too, or a test fails), with every date moved so that the samples' own today, 2026-11-25 (`SAMPLES_TODAY` in [src/server/demo.ts](../src/server/demo.ts)), becomes the current day: write new dates relative to it, as `2026-11-25` or `Wednesday, 25 November 2026`. Keep them in the repository; add to them when a feature needs an example.

[samples/templates/](../samples/templates) holds example note templates, to copy into the data folder the same way:

```sh
mkdir -p data/templates && cp -r --update=none samples/templates/. data/templates/
```

Type-check and test:

```sh
docker compose run --rm helium-notes bun run typecheck
docker compose run --rm helium-notes bun run test
# or
docker run --rm -v "$PWD:/app" -w /app --user "$(id -u):$(id -g)" -e HOME=/tmp oven/bun:1.5 bun run typecheck
docker run --rm -v "$PWD:/app" -w /app --tmpfs /tmp:exec --user "$(id -u):$(id -g)" -e HOME=/tmp oven/bun:1.5 bun run test
```

The report lists only the tests that fail, each with its error, then the totals ([bunfig.toml](../bunfig.toml)), so one run shows everything needed. Add paths or `-t <name pattern>` to run some tests only, e.g. `bun run test src/server/auth`. Run them with `bun run test`, not `bun test`: the script raises the per-test timeout to 30 s, which also covers `beforeEach` and `afterEach`, so a busy host does not fail them. Keep `/tmp` in memory (`tmpfs` in [compose.yaml](../compose.yaml), `--tmpfs` above): the tests make throwaway data folders there, and on an SD card their database writes were the main reason a run took 172 s instead of 9 s, and timed out. They also hash passwords at a low cost (`TEST_HASH_COST`), where the app uses argon2id's full cost.

Index and search benchmark: generates a large notes folder (5,000 notes by default; it writes only to `/tmp` inside the container) and times the first build, re-scans, searches and backlinks. Results are in [docs/decisions.md](decisions.md) ("Index speed").

```sh
docker compose run --rm helium-notes bun scripts/bench-index.ts 5000
# or
docker run --rm -v "$PWD:/app" -w /app --user "$(id -u):$(id -g)" -e HOME=/tmp oven/bun:1.5 bun scripts/bench-index.ts 5000
```
