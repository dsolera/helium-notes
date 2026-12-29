# Helium Notes

A personal, mobile-first note-taking app that stores notes as plain Markdown files: one person, one container, one data folder.

<p>
  <img src="docs/images/dashboard-desktop.png" width="73%" alt="On a computer, in the light theme: a dashboard note, with tasks and notes listed by its widgets">
  <img src="docs/images/note-phone.png" width="22%" alt="On a phone, in the dark theme: a note about a garden, with attributes, a link and images">
</p>

**[Try the demo](https://demo.helium-notes.com)**: no account needed. Anyone can edit its notes, and they are reset regularly, so write nothing private there. It can take a minute to start.

The notes stay ordinary files that any other editor can open; Helium Notes adds, on top of them:

* view mode by default, and an editor that saves as you type, with a formatting toolbar above a phone's keyboard;
* links between notes (`[[Note]]`) that follow renames and moves, backlinks, and files by name (`![[photo.jpg]]`);
* tags, attributes (`[status: active]`), tasks with due dates that can repeat;
* full-text search, and widgets that put a search's results or the tags inside a note;
* icons from Font Awesome Free in the text (`icon:car`), suggested as you type;
* Mermaid diagrams, if turned on, which AI agents can draw into notes too;
* QR codes drawn from a block of text: an address, a Wi-Fi network;
* math, if turned on: LaTeX formulas typeset, and calculations worked out line by line;
* a daily journal, templates, an attachment manager;
* an installable app that keeps every note on the device: it opens offline, and reads, edits and creates notes and changes their lists without a connection, and receives what other apps share on Android.

## Documentation

This page is for setting Helium Notes up, updating it and configuring it. The rest:

* **[The manual](docs/manual/README.md)**: how to use Helium Notes, by topic, and the setups beyond the first one (several people, shared folders, a public demo).
* **[Upgrading](docs/upgrading.md)**: what a new version asks of you, when it is more than updating the container.
* **[Troubleshooting](docs/manual/troubleshooting.md)**: what to look at when something does not work.
* **[MCP server](docs/mcp.md)**, for AI agents, and **[REST API](docs/api.md)**, for scripts and phone shortcuts.
* **For developers:** [development environment](docs/dev-environment.md), [building and releasing the image](docs/build-image.md), [requirements](docs/requirements.md) (the full specification), and the [design decisions](docs/decisions.md) with their reasons.

## Run Helium Notes

Helium Notes runs from its published image, `ghcr.io/dsolera/helium-notes`, for linux/amd64 and linux/arm64 (Docker picks the one the host needs): `latest` is the newest release, and each release also has its version as a tag (the [releases](https://github.com/dsolera/helium-notes/releases) list what each one changed). Nothing needs building or cloning. It runs with plain Docker (`docker run`), or with Docker Compose if you prefer the settings in a file: both are supported and run the same container. Put a reverse proxy with HTTPS in front of it ([Behind a reverse proxy](#behind-a-reverse-proxy)): the installable app, offline use and notifications work only over HTTPS.

### First run

Start it with Docker, with the data folder of your choice (created if missing):

```sh
docker run -d --name helium-notes --restart unless-stopped \
  -p 3000:3000 \
  -v /path/to/notes:/data \
  -e PUID=1000 -e PGID=1000 \
  -e HELIUM_TRUSTED_PROXIES=172.16.0.0/12 \
  -e TZ=Europe/Rome \
  ghcr.io/dsolera/helium-notes:latest
```

Or with Docker Compose, the same setup in a file, using [compose.image.yaml](compose.image.yaml): download it into a folder of its own, set the variables listed at its top in `.env` beside it (Compose reads that file by itself), and start it. The data folder is `./data` there unless `HELIUM_DATA` says otherwise.

```sh
mkdir helium-notes && cd helium-notes
curl -fLO https://raw.githubusercontent.com/dsolera/helium-notes/main/compose.image.yaml
printf 'TZ=Europe/Rome\nHELIUM_TRUSTED_PROXIES=172.16.0.0/12\n' > .env
docker compose -f compose.image.yaml up -d
```

On its first start Helium Notes has no password and prints a one-time setup code to its log:

```sh
docker logs helium-notes
# or
docker compose -f compose.image.yaml logs helium-notes
```

Open Helium Notes (`http://<host>:3000`, or its address through the proxy), enter the setup code and choose the password. Only a hash of the password is stored, in `/data/.auth/` together with the login sessions.

Next: put it [behind a reverse proxy](#behind-a-reverse-proxy) with HTTPS, look at the [configuration](#configuration), then [the manual](docs/manual/README.md).

### Data and backups

All application data (notes, journal, attachments, earlier versions of notes and the bin, the search index, `config.yaml`, the password hash, two-factor login's key and login sessions) lives in the single `/data` volume. Helium Notes creates what is missing on the first start: the notes and templates folders, and `config.yaml` with its options commented out. **Settings**, in the menu, changes those options from the app, each saved as soon as it is changed: it saves them to `config.yaml`, touching only the options changed and keeping the file's comments, so the file can still be edited by hand (a page opened before a hand edit refuses to save over it, and shows the file as it is). Environment variables (port, user and group, `TZ`, trusted proxies) are not on that page. Back up that folder and nothing else; the container itself holds no state. The Storage page (from Account, or from Settings → History and bin) also downloads it as a ZIP file named with the date and time, without the search index (Helium Notes rebuilds it) and `/data/.auth/`, and with `/data/history/` and `/data/bin/` when **Include history** and **Include the bin** are ticked (tick both for a complete backup: the name then ends in `-full`) (password, login sessions, agent tokens, push keys, shared folders' keys): unzip it into an empty data folder to restore it, then choose a new password with the setup code, as on a first run, and log in again on every device.

### Updating

See whether the new version asks for anything more than this ([Upgrading](docs/upgrading.md)), back up the data folder (or download a full ZIP from the Storage page), then pull the new image and recreate the container; the data folder carries over. With Docker, pull, remove the container, and start it again with the same `docker run` command as above:

```sh
docker pull ghcr.io/dsolera/helium-notes:latest
docker rm -f helium-notes
docker run -d --name helium-notes ...    # as above
```

With Docker Compose:

```sh
docker compose -f compose.image.yaml pull
docker compose -f compose.image.yaml up -d
```

Pages left open during an update notice it and show a message with **Refresh**, which stays until the page is loaded again. While you edit a note, it waits until Done. (Pages opened with a version before 0.139.0 do not notice: refresh them by hand.)

To update only when you choose, run a version instead of `latest`: `ghcr.io/dsolera/helium-notes:<version>` in the `docker run` command, or `HELIUM_IMAGE=ghcr.io/dsolera/helium-notes:<version>` in `.env`, with a number from the [releases](https://github.com/dsolera/helium-notes/releases) without its `v` (the images of old ones are deleted). Change it to update; going back to an earlier version works the same way, with the data folder from the backup made before the update (a newer version may have changed what it keeps there).

### Password and search index

Forgotten password: remove it, then set a new one with the new setup code printed in the log. This ends every session, access token and shared folder (their notes stay on both sides; share them again afterwards), and turns [two-factor login](docs/manual/app-and-account.md#account-and-devices) off.

```sh
docker exec helium-notes /app/helium-notes reset-password
# or
docker compose -f compose.image.yaml exec helium-notes /app/helium-notes reset-password
```

Two-factor login, with both the authenticator app and the recovery codes lost: turn it off, as a last resort. The password, devices and tokens stay; log in with the password alone, then turn it on again on the Account page.

```sh
docker exec helium-notes /app/helium-notes disable-2fa
# or
docker compose -f compose.image.yaml exec helium-notes /app/helium-notes disable-2fa
```

Rebuild the search index: it is kept up to date by itself, including after changes made with other tools, but can be rebuilt from the notes at any time. The command deletes `/data/.index.db`; the running server rebuilds it at the next search or opened note (or on start, if it is stopped).

```sh
docker exec helium-notes /app/helium-notes reindex
# or
docker compose -f compose.image.yaml exec helium-notes /app/helium-notes reindex
```

## Configuration

Two places: **environment variables**, given to the container, and **`config.yaml`** in the data folder, for everything else, most of it also in **Settings** in the app.

### Environment variables

Set them with `-e` in the `docker run` command, or in `.env` beside `compose.image.yaml`; a change needs the container recreated. With Compose, the port on the host is `HELIUM_HOST_PORT` and the data folder on the host `HELIUM_DATA`, as listed at the top of [compose.image.yaml](compose.image.yaml).

| Variable | Default | Meaning |
|---|---|---|
| `HELIUM_PORT` | `3000` | HTTP port inside the container |
| `HELIUM_DATA_DIR` | `/data` | Folder holding all application data |
| `PUID` / `PGID` | `1000` | User and group that own the files in the data folder |
| `HELIUM_DEMO` | `false` | `true` runs a [public demo](docs/manual/public-demo.md#a-public-demo), writing its settings into `config.yaml` at startup; only on an empty data folder or a demo's |
| `HELIUM_TRUSTED_PROXIES` | *(not set)* | Leave it out if there is no reverse proxy: `X-Forwarded-For` is then ignored. Otherwise, the reverse proxies allowed to set the client address with `X-Forwarded-For`, as addresses or CIDR ranges separated by commas, e.g. `172.16.0.0/12`, or `127.0.0.1,172.16.0.0/12` for a proxy on the host and one in Docker |
| `TZ` | `UTC` | Time zone, e.g. `Europe/Rome` ([list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones)). Decides what `today`, `tomorrow` and `yesterday` mean in searches (`due<today`), templates and the journal. Without it, the day changes at midnight UTC. Due date colours, the due dot and `[done: …]` follow each device's own date instead. |

### Options in config.yaml

`/data/config.yaml` is created on the first start, with every option commented out and explained. It is read again at every use, so a change needs no restart (except `demo.enabled`). A missing or invalid option falls back to its default, and the log says so. A dot in a name below is a level in the file: `journal.folder` is

```yaml
journal:
  folder: Journal
```

| Option | Default | Values | More |
|---|---|---|---|
| `appearance.palette` | `slate` | `slate`, `grey`, `paper` | [Appearance](docs/manual/app-and-account.md#appearance) |
| `appearance.font` | `argon` | `argon`, `neon`, `fantasque`, `maple` | [Appearance](docs/manual/app-and-account.md#appearance) |
| `appearance.language` | `en` | A language tag: `en`, `en-GB`, `de`, `es`, `fr`, `it` | [Appearance](docs/manual/app-and-account.md#appearance) |
| `appearance.dates` | `iso` | `iso`, `local` | [Appearance](docs/manual/app-and-account.md#appearance) |
| `appearance.numbers` | `plain` | `plain`, `local` | [Appearance](docs/manual/app-and-account.md#appearance) |
| `journal.folder` | *(off)* | A folder inside the notes folder; setting it turns the journal on | [Journal](docs/manual/home-templates-journal.md#journal) |
| `ignore` | `["@eaDir", "#recycle"]` | A list of names, with `*` and `?` | [Ignored files](#ignored-files) |
| `maps` | Google Maps | An `http` or `https` address with `{lat}` and `{lon}` in it | [Tags and attributes](docs/manual/writing.md#tags-and-attributes) |
| `notifications.time` | `08:00` | A time, such as `"07:30"`, or `off` | [Tasks and due dates](docs/manual/tasks-and-lists.md#tasks-and-due-dates) |
| `notifications.remind` | `0` | Minutes before a task's time, 0 to 1440, or `off` | [Tasks and due dates](docs/manual/tasks-and-lists.md#tasks-and-due-dates) |
| `mermaid.enabled` | `false` | `true`, `false` | [Diagrams](docs/manual/icons-diagrams-math.md#diagrams) |
| `math.enabled` | `false` | `true`, `false` | [Math and calculations](docs/manual/icons-diagrams-math.md#math-and-calculations) |
| `history.interval` | `10` | Minutes, 1 to 1440 | [History and the bin](docs/manual/writing.md#history-and-the-bin) |
| `history.max-age` | `365` | Days, 1 to 36500 | [History and the bin](docs/manual/writing.md#history-and-the-bin) |
| `bin.keep-days` | `30` | Days, 1 to 36500 | [History and the bin](docs/manual/writing.md#history-and-the-bin) |
| `mcp.enabled` | `false` | `true`, `false` | [MCP server](docs/mcp.md) |
| `rest.enabled` | `false` | `true`, `false` | [REST API](docs/api.md) |
| `sharing.enabled` | `false` | `true`, `false` | [Shared folders between instances](docs/manual/sharing.md#shared-folders-between-instances) |
| `instance.name` | *(its address)* | A name of at most 60 characters | [Shared folders between instances](docs/manual/sharing.md#shared-folders-between-instances) |
| `storage.limit` | `off` | A size, such as `20 GB`, or `off`; not in Settings | [Account and devices](docs/manual/app-and-account.md#account-and-devices) |
| `demo.enabled` | `false` | `true`, `false`; not in Settings, read at startup | [A public demo](docs/manual/public-demo.md) |

### Ignored files

Files and folders whose names start with a dot (`.git`) are always skipped. `ignore` in `/data/config.yaml` lists more names to skip at any depth, with `*` and `?` as wildcards: they are not listed, indexed or opened, and no note can be created among them. Without the option the list is `@eaDir` and `#recycle`: the thumbnail folders a Synology NAS adds to every folder it indexes, and its recycle bin. Setting it replaces that list, so keep them in it if you need them (quoted: YAML reads an unquoted `#` as a comment); `ignore: []` skips only dot names. Settings changes the list too, one name per line. A change made there re-scans the notes at once; one made by hand is picked up by the index at its next periodic re-scan (every 5 minutes), or at once on a restart; the listing and opening files follow it at once.

```yaml
ignore:
  - "@eaDir"
  - "#recycle"
  - "*.tmp"
```

### Behind a reverse proxy

Failed logins are rate-limited per client address. Behind a reverse proxy every request seems to come from the proxy, so all devices would share one limit. List the proxy's address in `HELIUM_TRUSTED_PROXIES` and make sure it sets `X-Forwarded-For` (Caddy and Traefik do by default; with nginx add `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`).

Which address to list depends on how the proxy reaches the container:

* Proxy in a container on the same Docker network: its address on that network. Docker networks use `172.16.0.0/12` by default, which covers it even when the address changes.
* Proxy on the host or on another machine, through the published port: the Docker gateway (often `172.17.0.1` or `172.18.0.1`) or that machine's LAN address.

Only list addresses you control: a listed address can claim to be any client. With nothing listed, `X-Forwarded-For` is ignored.

Through a Cloudflare Tunnel, the proxy is the `cloudflared` connector: list its address (or the Docker network's range when it runs in a container next to Helium Notes). Claude's MCP calls went through a tunnel with Cloudflare's default settings; other agents and scripts may be refused by its bot checks or by Cloudflare Access while the browser works: [docs/mcp.md](docs/mcp.md), "Behind Cloudflare", has the settings to try (a WAF rule skipping everything for `/api/mcp` was enough when needed).

**Cloudflare Access.** Helium Notes can also sit behind a Cloudflare Access application, whose policy decides who reaches it at all (your email address, say); Helium Notes' own login comes after it. Agents and scripts cannot pass Access' sign-in page, and cloud agents call from their provider's addresses, not yours. So MCP, the REST API and folders shared with another Helium Notes need either custom headers (an Access service token), where the caller can send them, or an exception for their paths: [docs/mcp.md](docs/mcp.md#cloudflare-access-in-front-of-helium-notes), "Cloudflare Access in front of Helium Notes", says which. Not tested yet.

### Custom icon

To replace Helium Notes' icon in browser tabs and on phone home screens, put your own in the data folder:

* `icon.svg`, used by browsers for tabs;
* `icon.png`, square, at least 512×512 and without transparency, used for home screens (the installed app on Android and computers, iPhone home screens) and by browsers without SVG icons. On its own it is used everywhere. With only `icon.svg`, some phones cannot install the app: add an `icon.png` too.

Reload the page to see it. An icon already added to a home screen keeps its old image until the app is removed and added again. Files that are not usable (a PNG that is not a PNG, larger than 1 MB, a symlink) are ignored and the default icon is shown. The icon is visible without logging in.

## Project layout

```
src/server/     Bun + Hono server: API, files, index
src/client/     Frontend, bundled by Bun (fonts/: bundled Monaspace Argon and Neon, Fantasque Sans Mono, Maple Mono)
src/shared/     Used by both: note paths and link resolution, the Markdown parser, the query parser
docker/         Container entrypoint
docs/           Requirements, design decisions, development, MCP and REST API, and short versions of the large docs for AI agents
docs/manual/    The user's manual
docs/images/    The README's screenshots
samples/notes/  Example notes and attachments, for trying Helium Notes and for tests
samples/templates/  Example note templates
scripts/        Build scripts
.github/        GitHub workflow building the image on a version tag
Dockerfile      Production image (single executable on Debian slim)
compose.yaml    Development environment
compose.image.yaml  Runs the built image
LICENSE         MIT license
```

## License

Helium Notes is released under the [MIT license](LICENSE), copyright (c) 2026 Dario Solera.

What it bundles keeps its own license: the Monaspace fonts by GitHub Next, under the SIL Open Font License 1.1 ([src/client/fonts/OFL.txt](src/client/fonts/OFL.txt)); Fantasque Sans Mono by Jany Belluz ([OFL-Fantasque.txt](src/client/fonts/OFL-Fantasque.txt)) and Maple Mono by the Maple Mono Project Authors ([OFL-Maple.txt](src/client/fonts/OFL-Maple.txt)), under the same license; the icons of [Font Awesome Free](https://fontawesome.com) by Fonticons, Inc., under CC BY 4.0 (icons), the SIL Open Font License 1.1 (fonts) and MIT (code), as stated in its [license](https://fontawesome.com/license/free); and the npm packages listed in [package.json](package.json), each under the license in its own package.
