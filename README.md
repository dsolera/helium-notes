# Helium Notes

Notes that stay out of your way: open the app, read, tick, write, done. Self-hosted, made for the phone first, and kept as plain Markdown files.

One person, one container, one data folder.

<p>
  <img src="docs/images/dashboard-desktop.png" width="73%" alt="On a computer, in the light theme: a dashboard note, with tasks and notes listed by its widgets">
  <img src="docs/images/note-phone.png" width="22%" alt="On a phone, in the dark theme: a note about a garden, with attributes, a link and images">
</p>

**[Try the demo](https://demo.helium-notes.com)**: no account needed. Anyone can edit its notes, and they are reset regularly, so write nothing private there. It can take a minute to start.

**[Run it](#run-helium-notes)** with one `docker run` command, on amd64 or arm64 (a Raspberry Pi, for example).

## Why Helium Notes

<p>
  <img src="docs/images/phone-demo.gif" width="300" alt="On a phone: two items of a shopping list are ticked and one is added without opening the editor, then a tap on Today opens the journal, a line is written, and Done shows it">
</p>

* **It stays out of your way.** Notes open ready to read, not to edit by accident. Tick a task, or add to a checklist and reorder it, without opening the editor. When you do write, it saves as you type. Home, search, a new note and today's journal are always one tap away, at the bottom of a phone's screen.
* **Nothing to assemble.** Tasks, journal, templates, search and widgets are built in and work together. There are no plugins to choose, update or fix.
* **It works offline, on your phone.** Install it from the browser: every note is kept on the device, to read, edit and create without a connection. Changes are saved to the server when it is back.
* **AI agents can help, if you let them.** The built-in [MCP server](docs/mcp.md) lets Claude and other MCP clients search, read and write your notes. It is off until you turn it on, access can be read only, and every change an agent makes is in the note's history.

How it came about, and where it is going: [Why Helium Notes?](https://github.com/dsolera/helium-notes/discussions/4), in the discussions.

## What it does

* **Writing:** an editor with a formatting toolbar above a phone's keyboard.
* **Links:** `[[Note]]` links that follow renames and moves, backlinks, and files by name (`![[photo.jpg]]`). YouTube and Vimeo videos play in the note, and nothing is asked of those sites until you tap one.
* **Organizing:** tags, attributes (`[status: active]`), and tasks with due dates that can repeat.
* **Finding:** full-text search, and widgets that put a search's results, the tags or, if turned on, a map inside a note.
* **Every day:** a daily journal, templates, and an attachment manager.
* **Drawing and math:** icons (`icon:car`), QR codes and, if turned on, Mermaid diagrams, LaTeX formulas and calculations worked out line by line.
* **Sharing:** [folders shared](docs/manual/sharing.md) with other people's Helium Notes, on the same server or another.
* **Connecting:** a [REST API](docs/api.md) for scripts and phone shortcuts, and Android's share sheet.

## Is it for you?

It fits if you want your own notes, on your own server, at hand on every device, with the features built in.

Each person runs their own Helium Notes: one instance has one user. In a shared folder, changes reach the others shortly after they are saved, usually within a minute, and edits to different lines of a note are merged; you do not see each other typing. Offline, notes are found by name: full-text search needs the server.

## Documentation

This page is for setting Helium Notes up, updating it and configuring it. The rest:

* **[The manual](docs/manual/README.md)**: how to use Helium Notes, by topic, and the setups beyond the first one (several people, shared folders, a public demo).
* **[Upgrading](docs/upgrading.md)**: what a new version asks of you, when it is more than updating the container.
* **[Behind a reverse proxy](docs/reverse-proxy.md)**: HTTPS with Caddy, nginx or another proxy.
* **[Troubleshooting](docs/manual/troubleshooting.md)**: what to look at when something does not work.
* **[MCP server](docs/mcp.md)**, for AI agents, and **[REST API](docs/api.md)**, for scripts and phone shortcuts.
* **[Contributing](CONTRIBUTING.md)**: reporting a bug, suggesting an idea, sending a change.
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

All application data lives in the single `/data` volume; the container itself holds no state. **Back up that folder and nothing else.** Helium Notes creates what is missing in it on the first start.

| In `/data` | What it holds | In the ZIP download |
|---|---|---|
| `notes/` | Notes, journal and attachments | yes |
| `templates/` | Templates for new notes | yes |
| `config.yaml` | The [options](#options-in-configyaml) | yes |
| `history/`, `bin/` | Earlier versions of notes, and what was deleted | when ticked |
| `.index.db` | The search index | no: it is rebuilt from the notes |
| `.auth/` | The password (its hash), two-factor login's key, login sessions, agent tokens, notification keys, shared folders' keys | no |

**Without access to the server,** the Storage page (from Account, or from Settings → History and bin) downloads the folder as a ZIP file named with the date and time. For a complete backup tick both **Include history** and **Include the bin**: the name then ends in `-full`.

**To restore a ZIP file:**

1. Unzip it into an empty data folder, and start Helium Notes on it.
2. Choose a new password with the setup code, as on a first run.
3. Log in again on every device.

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

Forgotten password: remove it, then set a new one with the new setup code printed in the log. This ends every session, access token and shared folder (their notes stay on both sides; share them again afterwards), and turns [two-factor login](docs/manual/app-and-account.md#two-factor-login) off.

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

`/data/config.yaml` is created on the first start, with every option commented out and explained. There are two ways to change it:

* **Settings**, in the app's menu, saves each option as soon as it is changed. It touches only that option and keeps the file's comments.
* **By hand**, with any editor. A Settings page opened before that refuses to save over your change, and shows the file as it is.

The file is read again at every use, so a change needs no restart (except `demo.enabled`). A missing or invalid option falls back to its default, and the log says so. A dot in a name below is a level in the file: `journal.folder` is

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
| `map-widget.enabled` | `false` | `true`, `false` | [Map widget](docs/manual/search.md#map-widget) |
| `map-widget.tiles` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | An `http` or `https` address with `{z}`, `{x}` and `{y}` in it | [Map widget](docs/manual/search.md#map-widget) |
| `map-widget.attribution` | `© OpenStreetMap contributors` | Text on one line, for images from elsewhere | [Map widget](docs/manual/search.md#map-widget) |
| `external-images` | `show` | `show`, `tap`; a public demo always loads them by a tap | [Links and images](docs/manual/writing.md#links-and-images) |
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
| `storage.limit` | `off` | A size, such as `20 GB`, or `off`; not in Settings | [Storage](docs/manual/app-and-account.md#storage) |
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

The installable app, offline use and notifications need HTTPS, which a reverse proxy in front of Helium Notes provides. **[Complete examples for Caddy and nginx](docs/reverse-proxy.md)**, with Docker and with Docker Compose, are on their own page, with what any other proxy must send, and Cloudflare.

**Tell Helium Notes about the proxy**, in `HELIUM_TRUSTED_PROXIES`. Failed logins are rate-limited per client address, and behind a proxy every request seems to come from the proxy: all devices would share one limit. For the proxies listed, Helium Notes takes the client's address from the `X-Forwarded-For` header they send. Which address to list depends on how the proxy reaches the container:

* Proxy in a container on the same Docker network: its address on that network. Docker networks use `172.16.0.0/12` by default, which covers it even when the address changes.
* Proxy on the host or on another machine, through the published port: the Docker gateway (often `172.17.0.1` or `172.18.0.1`) or that machine's LAN address.

Only list addresses you control: a listed address can claim to be any client. With nothing listed, `X-Forwarded-For` is ignored.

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
docs/images/    The README's screenshots and recording
samples/notes/  Example notes and attachments, for trying Helium Notes and for tests
samples/templates/  Example note templates
scripts/        Build scripts
.github/        GitHub workflow building the image on a version tag, and the form for reporting bugs
Dockerfile      Production image (single executable on Debian slim)
compose.yaml    Development environment
compose.image.yaml  Runs the built image
compose.caddy.yaml  Adds Caddy in front of it, for HTTPS
CONTRIBUTING.md  How to report bugs, suggest ideas and send changes
LICENSE         MIT license
```

## License

Helium Notes is released under the [MIT license](LICENSE), copyright (c) 2026 Dario Solera.

What it bundles keeps its own license: the Monaspace fonts by GitHub Next, under the SIL Open Font License 1.1 ([src/client/fonts/OFL.txt](src/client/fonts/OFL.txt)); Fantasque Sans Mono by Jany Belluz ([OFL-Fantasque.txt](src/client/fonts/OFL-Fantasque.txt)) and Maple Mono by the Maple Mono Project Authors ([OFL-Maple.txt](src/client/fonts/OFL-Maple.txt)), under the same license; the icons of [Font Awesome Free](https://fontawesome.com) by Fonticons, Inc., under CC BY 4.0 (icons), the SIL Open Font License 1.1 (fonts) and MIT (code), as stated in its [license](https://fontawesome.com/license/free); and the npm packages listed in [package.json](package.json), each under the license in its own package.
