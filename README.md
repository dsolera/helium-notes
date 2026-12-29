# Helium Notes

A personal, mobile-first note-taking app that stores notes as plain Markdown files: one person, one container, one data folder. The notes stay ordinary files that any other editor can open; Helium Notes adds, on top of them:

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

The full specification is [docs/requirements.md](docs/requirements.md); why things are the way they are is in [docs/decisions-distilled.md](docs/decisions-distilled.md) (short) and [docs/decisions.md](docs/decisions.md) (complete).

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

### Data and backups

All application data (notes, journal, attachments, earlier versions of notes and the bin, the search index, `config.yaml`, the password hash, two-factor login's key and login sessions) lives in the single `/data` volume. Helium Notes creates what is missing on the first start: the notes and templates folders, and `config.yaml` with its options commented out. **Settings**, in the menu, changes those options from the app, each saved as soon as it is changed: it saves them to `config.yaml`, touching only the options changed and keeping the file's comments, so the file can still be edited by hand (a page opened before a hand edit refuses to save over it, and shows the file as it is). Environment variables (port, user and group, `TZ`, trusted proxies) are not on that page. Back up that folder and nothing else; the container itself holds no state. The Storage page (from Account, or from Settings → History and bin) also downloads it as a ZIP file named with the date and time, without the search index (Helium Notes rebuilds it) and `/data/.auth/`, and with `/data/history/` and `/data/bin/` when **Include history** and **Include the bin** are ticked (tick both for a complete backup: the name then ends in `-full`) (password, login sessions, agent tokens, push keys, shared folders' keys): unzip it into an empty data folder to restore it, then choose a new password with the setup code, as on a first run, and log in again on every device.

### Updating

Read the release notes first, back up the data folder (or download a full ZIP from the Storage page), then pull the new image and recreate the container; the data folder carries over. With Docker, pull, remove the container, and start it again with the same `docker run` command as above:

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

Forgotten password: remove it, then set a new one with the new setup code printed in the log. This ends every session, access token and shared folder (their notes stay on both sides; share them again afterwards), and turns [two-factor login](#account-and-devices) off.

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

### A public demo

Helium Notes can run as a demo anyone can try without an account. Give it an empty data folder of its own (or none, on a host with temporary storage) and `HELIUM_DEMO=true`:

```sh
docker run -d --name helium-notes-demo --restart unless-stopped \
  -p 3000:3000 \
  -v /path/to/demo:/data \
  -e HELIUM_DEMO=true \
  ghcr.io/dsolera/helium-notes:latest
```

With Docker Compose, `HELIUM_DEMO=true` in `.env` beside `compose.image.yaml`, then `docker compose -f compose.image.yaml up -d`.

At startup the variable writes `demo.enabled: true` into `config.yaml` (created if missing), with what the samples use where the file does not set it already: the journal (`journal.folder: Journal`), diagrams and math. Writing `demo.enabled: true` in `config.yaml` by hand works the same, without the variable; the other options are then yours to set.

At its first start the demo fills the folder with the sample notes and templates and marks it as a demo's (`/data/.demo`). The samples' dates are moved to the day they are written, in the server's time zone (`TZ`): a task due today or tomorrow in them is due today or tomorrow, and today's journal entry is there. From then on:

* **Visitors are logged in without a password**, each with a session of their own; there is no setup code, login, logout or password.
* **Off:** the Account and Storage pages (devices, tokens, download, import), importing a ZIP file, agent access and the REST API, shared folders, notifications and installing the app, whatever `config.yaml` says. Their addresses answer 403 `demo`.
* **Settings** that apply to every visitor are shown but cannot be changed; the theme, the text size, the content width and the editor toolbar, which are the device's own, still can.
* **A storage limit** of 50 MB applies unless `storage.limit` sets another.
* **Reset every 30 minutes:** the notes, templates, history and bin go back to the samples, while it runs. Visitors stay logged in; settings stay as they are.
* **A banner** on every screen says it is a demo, that anyone can edit the notes, and that they are reset regularly (without saying how often).

`demo.enabled` is set in `config.yaml` (by hand or by the variable), never from the Settings page, and read at startup: restart after changing it. Since the variable writes it into the file, removing the variable does not end a demo: take `demo.enabled` out of `config.yaml` too. Neither ever takes a data folder holding notes the demo did not put there: the log then says the demo stays off, and nothing is changed (`config.yaml` included), so they cannot open your own notes to anyone by mistake.

The half-hour reset is fixed. To bring the samples back sooner, delete the notes folder (or the whole data folder, keeping `config.yaml`) and restart the container; with temporary storage, every restart does it.

### The security log

The same log records what matters to follow a break-in, a lost device or lost notes, each line with the device (as the Account page names it) and the client address:

* **Logins:** `Login failed:` for a wrong password or setup code (with how long further attempts from that address are held back), and for a wrong password where it is asked again (changing it, making a token, allowing an app), or a wrong two-factor code (`right password, wrong two-factor code` at login means that someone knows your password: change it); `Two-factor login` for turning it on or off, recovery codes used and new ones made; `Login:` for logins, logouts and devices logged out from the Account page; `Password changed`.
* **Agent and API access:** `Token:` for tokens made and revoked; `Token refused on MCP:` (or `on the REST API:`) for a request whose token is unknown or revoked, expired, or made for the other interface; the MCP server or REST API turned on or off on the Settings page; `OAuth:` for each step of an app's sign-in, and an app disconnected.
* **`Deleted for good:`** a bin entry emptied, by hand or after `bin.keep-days` (with its notes and files), the history of a note removed outside Helium Notes, one version of a note, a new note discarded, a template. Deletes into the bin are not logged, as they can be undone.
* **`Export:`** each ZIP download of the data folder (saying when it includes the history and the bin); **`Import:`** each import, with what it added and replaced, and the versions and bin entries it added.

Passwords, setup codes typed, tokens and note text never appear. To see only these lines:

```sh
docker logs helium-notes 2>&1 | grep -E "^(Login|Password|Token|OAuth|Deleted for good|Export|Import|MCP server|REST API)"
```

The log also says when Helium Notes itself was slow, two seconds or more: `Slow: the server was held up for 6.2 s`, or `Slow: GET /api/note took 2.4 s` (add `-t` to `docker logs` for the time). A page slow to load with no such line was held up on the way: the network, or a proxy.

| Variable | Default | Meaning |
|---|---|---|
| `HELIUM_PORT` | `3000` | HTTP port inside the container |
| `HELIUM_DATA_DIR` | `/data` | Folder holding all application data |
| `PUID` / `PGID` | `1000` | User and group that own the files in the data folder |
| `HELIUM_DEMO` | `false` | `true` runs a [public demo](#a-public-demo), writing its settings into `config.yaml` at startup; only on an empty data folder or a demo's |
| `HELIUM_TRUSTED_PROXIES` | *(not set)* | Leave it out if there is no reverse proxy: `X-Forwarded-For` is then ignored. Otherwise, the reverse proxies allowed to set the client address with `X-Forwarded-For`, as addresses or CIDR ranges separated by commas, e.g. `172.16.0.0/12`, or `127.0.0.1,172.16.0.0/12` for a proxy on the host and one in Docker |
| `TZ` | `UTC` | Time zone, e.g. `Europe/Rome` ([list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones)). Decides what `today`, `tomorrow` and `yesterday` mean in searches (`due<today`), templates and the journal. Without it, the day changes at midnight UTC. Due date colours, the due dot and `[done: …]` follow each device's own date instead. |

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

### Ignored files

Files and folders whose names start with a dot (`.git`) are always skipped. `ignore` in `/data/config.yaml` lists more names to skip at any depth, with `*` and `?` as wildcards: they are not listed, indexed or opened, and no note can be created among them. Without the option the list is `@eaDir` and `#recycle`: the thumbnail folders a Synology NAS adds to every folder it indexes, and its recycle bin. Setting it replaces that list, so keep them in it if you need them (quoted: YAML reads an unquoted `#` as a comment); `ignore: []` skips only dot names. Settings changes the list too, one name per line. A change made there re-scans the notes at once; one made by hand is picked up by the index at its next periodic re-scan (every 5 minutes), or at once on a restart; the listing and opening files follow it at once.

```yaml
ignore:
  - "@eaDir"
  - "#recycle"
  - "*.tmp"
```

### Several people, with shared notes

Helium Notes has one user. For several people, run one container each, with its own data folder, port and password. To share some notes among them, mount one host folder into each container as a folder of its notes, `Shared` for example. This is the way on one server, and the lightest; between Helium Notes instances on different machines, share a folder instead (below, [Shared folders between instances](#shared-folders-between-instances)). Everyone sees it as an ordinary folder: links (`[[Shared/Groceries]]`), search, `folder:Shared`, tasks and attachments work as for any other note.

With Docker, one container per person, each with the second volume:

```sh
docker run -d --name helium-notes-alice --restart unless-stopped \
  -p 3001:3000 \
  -v /path/to/alice:/data \
  -v /path/to/shared:/data/notes/Shared \
  -e PUID=1000 -e PGID=1000 -e TZ=Europe/Rome \
  ghcr.io/dsolera/helium-notes:latest
```

Or with Docker Compose, one service per person:

```yaml
services:
  helium-notes-alice:
    image: ghcr.io/dsolera/helium-notes:latest
    restart: unless-stopped
    environment: { PUID: 1000, PGID: 1000, TZ: Europe/Rome }
    ports: ["3001:3000"]
    volumes:
      - ./alice:/data
      - ./shared:/data/notes/Shared
  helium-notes-bob:
    image: ghcr.io/dsolera/helium-notes:latest
    restart: unless-stopped
    environment: { PUID: 1000, PGID: 1000, TZ: Europe/Rome }
    ports: ["3002:3000"]
    volumes:
      - ./bob:/data
      - ./shared:/data/notes/Shared
```

* **Same owner:** give every container the same `PUID` and `PGID`, or make the shared folder writable by a group they all share, or saves in it fail.
* **First start:** to mount the shared folder, Docker first creates the missing `notes` folder in the person's data folder, as root. Started with `PUID` and `PGID` (as above), the container gives it to that user, and says so in its log. Started with `--user` (`user:` in Compose), it cannot: create `notes` in each data folder before the first start (`mkdir -p /path/to/alice/notes`), or Helium Notes stops and says which folder to fix.
* **Same host:** a change made in one container appears in the others at once, as the kernel tells each one. On a network share (SMB, NFS) it appears at the next re-scan, within 5 minutes.
* **Edits at the same time:** a save based on an older version of a note is refused, as for two devices of one person, and the editor shows the conflict.
* **Moves:** notes and attachments move into and out of the shared folder as between any folders, keeping their modification time. The folder itself cannot be renamed or removed from Helium Notes: emptied, it stays.
* **Links:** in shared notes, link with the folder (`[[Shared/Plan]]`): a bare `[[Plan]]` can find a different note for each person. Renaming a shared note updates the links in the shared notes and in the notes of whoever renamed it; links to it in other people's own notes then show as missing.
* **Backups:** each person's ZIP download includes the shared folder. Restoring one, put its `notes/Shared` aside so an old copy does not replace the shared notes.
* **History and bin are each person's own, so a shared note's history is incomplete.** Each container keeps versions only of the changes made through it, in its own `/data/history`. Someone else's edits show in your history only as one "Changed outside Helium Notes" version, kept the next time you change the note, so their steps in between are not there (they are in their history). A shared note deleted by someone else goes to their bin; in yours it is listed as "Removed outside Helium Notes", from its history, and can be restored from there too. Moving a note into or out of the shared folder takes its history along only for whoever moved it.

### Shared folders between instances

A folder can be kept the same in two Helium Notes instances on different machines (yours on a NAS, someone else's at their home): its notes, attachments and subfolders, changed on either side, with the same rights on both. Each side keeps its own history and bin, and the folder can have a different name on each side (`Family/Garden` here, `Shared/Anna garden` there). On one server, the mounted folder above is lighter.

**Turning it on.** On both sides, **Settings** → Sharing → **Shared folders**, or in `/data/config.yaml` (no restart, the same for Docker Compose and `docker run`):

```yaml
sharing:
  enabled: true
instance:
  name: Davide's notes   # how the other side names this Helium Notes; without it, its address
```

While off, shared folders do not sync and the other side cannot reach this one (`/api/share/v1` does not exist).

**Sharing a folder.** On the **Shared folders** page (Settings → Sharing → Shared folders), **Share a folder…** asks for the folder (made if missing) and your password, and gives an **invitation**: a line starting with `helium-share:`, holding this Helium Notes' address (as you opened it: behind a reverse proxy, the public one), the share's id and a one-time secret. It is also shown as a **QR code**: side by side, the other person scans it instead. Otherwise send the text by a message only the other person reads: whoever accepts it first shares the folder. It works once, for 24 hours; the page lists it as waiting, with Cancel. On the other Helium Notes, **Accept an invitation…** takes it, pasted or with **Scan a QR code** (the camera live over HTTPS; over plain HTTP, or when the camera cannot be opened, a photo of the code), shows who shares what (the name, address, folder, how many notes and files, their size), then asks for a folder there (a new one, or one with notes already, which are merged in at the first sync and reach both sides) and the password. It cannot be a folder that is already shared, nor one inside or around it: the dialog says so as you type. Nothing has to be confirmed on the inviting side.

**Who reaches whom.** The side that accepted runs the syncs, as it has just reached the other side's address: every minute, a few seconds after a change in its folder, and when the other side asks (after a change there, when it can reach the accepting side). So a Helium Notes at home behind a router can share with one on the internet, as long as it is the one that accepts. The accepting side must be able to reach the inviting side's address; plain HTTP works on a LAN, HTTPS through a reverse proxy otherwise.

**What happens to changes.**
* A note or file changed on one side is changed on the other; one deleted goes to the other side's bin. Renaming or moving one in Helium Notes renames it on the other side too, with links to it rewritten there.
* Changed on both sides, a note's changes are **merged by lines**. Where both changed the same lines, the side changed last keeps them, and the other side's whole text is saved next to it as a **conflict copy**, on both sides: `Plan (conflict, Anna, 2026-12-21).md`. A file changed on both sides keeps the newer one, the other as a conflict copy. A note changed on one side and deleted on the other comes back.
* Nothing is overwritten unseen: a change made while a sync runs waits for the next one. History shows the other side's changes as versions named after it (`Anna (sharing)`).
* **Many deletions at once** (10 or more, and over a quarter of the folder: a folder emptied by mistake) wait: both sides' pages say so, with **Allow deletions**. Files from the other side count against `storage.limit`; past it they wait, and notes keep syncing.
* The shared folder is never removed for being empty, and New note and moving a note suggest it even before it has a note. If it disappears (removed outside Helium Notes), syncing stops until it is back, rather than deleting everything on the other side.
* **Links:** by name (`[[Plan]]`) and relative links work on both sides. A link spelling out the folder's own path on one side (`[[Family/Garden/Plan]]`) does not work on the other, where the folder has another name.

**The page.** Each shared folder shows the other side, when it last synced and anything that needs you (Deletions waiting, Not syncing, Ended), with **Sync now** and **Stop sharing**. Stopping, on either side, leaves the folder and its notes on both; the other side is told and shows the share as ended, with Remove; the keys stop working on both at once. One other side per folder, for now.

**Safety.** The two Helium Notes instances call each other with a key made for that one folder, which reaches nothing else; logging in to the app or an access token never works there. Making and accepting an invitation ask for the password. Wrong keys and invitations are rate-limited and logged, as are invitations made and accepted and shares ended. The keys and the record of each sync are in `/data/.auth/sharing.db`, left out of the ZIP download: a restored copy shares nothing, and the folders are shared again from the page.

## Using Helium Notes

### Notes and editing

A note opens in view mode. The pencil in the top bar (or `e`) opens the editor; **Done** (the check mark, or Ctrl+Enter, or Escape) goes back, and so does the browser's Back or a phone's back gesture. While editing, everything is saved a second after you stop typing and when the app is hidden or closed; Done waits for the save. A small dot on Done means a save is on its way, a small tick for a moment that everything is saved, and "Offline" or "Not saved" says when it cannot be done: your changes are also kept on the device, and saved as soon as the server can be reached, even if you left the note (they are also offered back the next time it is opened). Helium Notes never writes over a change made elsewhere: if the note changed on another device or in another editor, your changes are merged with it, line by line, and a message says so. Only if both of you changed the same lines does a banner ask which to keep there (yours or theirs; the rest is merged either way). On one device, a note is edited in one tab or window at a time: Edit in another one says the note is being edited there, so finish with Done in the first one (over HTTPS, as Helium Notes is installed; a plain `http://` address other than `localhost` cannot tell). If the note is renamed or moved on another device while you edit it, the editor follows it to its new name, with what you typed, and a message says so.

On a phone, a toolbar above the keyboard adds a task, a link (the page with a chain, [the Link dialog](#links-and-images)), a tag, a heading, an attachment, the device's location or a bulleted list, and undoes. **The buttons follow the cursor:** on a task, Due date and Repeat take the place of Heading and Bulleted list; in a list, Indent and Outdent that of Quote and Code block, and on a computer Due date and Repeat that of Table and Widget. What does not work where the cursor is, such as Table and Widget on a line that is not empty, Repeat before a task has a due date, or formatting in a code block, is faint. On a task that has a due date or a repeat already, the button changes it. Scrolled sideways, it has the rest, ending with **?**, which opens Help at its Writing section (on a computer, **?** is beside Done), and among them the star, which opens the icons ([Icons](#icons)). On a computer, Alt+↑ and ↓ move the list item the cursor is in, with its sub-items, past the item above or below it, staying at its level and in its list (renumbering a numbered list); outside a list they move the line. Typing `[[` or `#` suggests notes, files and tags; `#` inside a link (`[[#`, `[[Garden plan#`) suggests that note's headings. Pasting from a web page or an office app keeps its formatting as Markdown (headings, bold, lists, links, tables); Ctrl+Shift+V pastes plain text.

Text pasted from a web page or a document keeps its formatting, as Markdown (Ctrl+Shift+V pastes it plain). A list pasted into a list joins it: its items take the marker, the numbers and the task boxes of the list they go into, and sub-items stay under theirs. Undo brings back what was there.

Tables are written as on GitHub: rows of cells between pipes (`| a | b |`), and a line of dashes under the header (`| --- | --- |`; `:--`, `:-:` and `--:` align a column left, centre or right). On a computer, the table button in the toolbar inserts an empty one. While the cursor is in a table, the list and block buttons give way to the table's: a row above or below, a column left or right, deleting the row or column, the column's alignment (each click: left, centre, right, none; the icon shows which) and **Tidy**, which pads the cells so the pipes line up. Nothing else changes the spaces in cells, so a table stays as you wrote it until you tidy it. On any device, Tab and Shift+Tab go to the next and previous cell (on a phone, the toolbar's indent and outdent buttons), and Tab in the last cell adds a row; Enter adds a row below, and Enter on an empty last row leaves the table; Alt+↑ and ↓ move a row up or down.

**Without the toolbar.** Its last button (on a phone, scrolled to; on a computer, at the right) hides it, on this device only. **Settings** → Appearance → **Editor toolbar** shows it again. Shortcuts, suggestions and everything typed work the same without it; on a phone, **?** is then beside Done.

The magnifier in the editor's toolbar (or Ctrl+F) finds and replaces in the note. Its bar counts the matches; Enter and Shift+Enter go to the next and previous one. **Aa** matches case, **ab** whole words, **.\*** takes a regular expression (the replacement can use `$1`, `$&`, and `\n` for a line break), and the framed lines limit it to the text selected when Find opened, which is on by itself for a selection over several lines. The arrow shows the replace row: **Replace** replaces the current match and goes to the next, **All** replaces every one at once, undone by a single Undo. Escape closes the bar.

On a computer, Alt-drag (Option-drag on a Mac) selects a column of text across lines; what you type then goes on every line, and Escape goes back to one cursor. Ctrl+Alt+↑ and ↓ add a cursor above or below.

`+` in the top bar (or `n`) creates a note: a name, a folder (the current note's at first, or the template's own) and a template. Opening a link to a note that does not exist yet opens it in the editor, empty but for its title; it is created when you write something.

Tapping a note's name in the top bar renames it, moves it to another folder or deletes it, also while editing: what you typed is saved first, and after a rename or a move the note stays in the editor, with the cursor where it was (deleting opens Home). Links to it in other notes follow a rename or a move. When the folder changes, the attachments only that note uses move with it (ticked; untick to leave them). Deleting asks first, says how many notes link to it, and can also delete the attachments only it uses (unticked); the note goes to the bin, and the message after it has **Undo**. **History** in the same dialog opens the note's earlier versions (see History and the bin). A journal entry cannot be renamed or moved while the journal is on, as its name is its day: tapping it offers its History and Delete.

Under each note, its footer: when it last changed, its folder (each level opens a search of what is in it) and its length in words; then **Linked from**, the notes that link to it, each with its line, and **Links to**, the notes and files it links to. **Search** next to each opens the same list as a search (`links-to:`, `linked-from:`). The chevron at the right folds the footer down to the date and the folder: this device keeps it folded (or open) for every note. A note with two headings or more, one of them below the first screen, shows a table of contents of all its headings (a `#` title at the outer level) as short dashes at the top right, beside the first line (it goes when the whole note fits, and comes back if you make the window smaller): hover or tap them for the list, also while editing, where it follows what you write. On a wide screen with a mouse, where the margin right of the text has room for it, the pin at the top of the list keeps it open there instead of the dashes; this device remembers it, and a narrower window shows the dashes until there is room again. Code blocks have a Copy button, and those that name their language (```` ```ts ````) are coloured, in view mode and in the editor alike. While editing, a letter after an opening fence offers the names that work, with each language's other names (```` ```jav ````: `java`, `javascript`; `js` and `node` work too), and closes the block when it is not closed yet. A file extension is not always a name: `py` is not, `python` is.

Printing a note (the browser's Print, Ctrl+P) gives the note alone, in the light version of the palette even in dark mode: its name (unless the note starts with its own `#` title), its text with folded sections opened, the address after each web link whose text is not the address, and at the end when it last changed and its folder. Bars, buttons, the table of contents and the links under the note are left out. Diagrams print in the colours of the theme they were drawn in: switch to the light theme first for diagrams on white paper.

A few HTML tags work in notes, without a code block: `<kbd>Ctrl</kbd>` for a key, `H<sub>2</sub>O` and `m<sup>2</sup>`, `<u>`, `<ins>`, `<s>`, `<del>` and `<small>`, `<abbr title="HyperText Markup Language">HTML</abbr>` (its meaning shows on hover), and `<br>` for a line break, in a table cell too. Each must be closed in the same paragraph. A folded section starts with a line `<details>` (`<details open>` to show it open), its title `<summary>Title</summary>` on the same line or the next, then the contents after a blank line (any Markdown), and ends with a line `</details>`. A comment, `<!-- … -->`, is not shown in view mode, but search still finds its words. No other HTML works, and no other attribute: it is shown as text, and the editor leaves it uncoloured, while it dims the tags that work. The Help dialog lists them under Writing.

### Tags and attributes

A `#tag` anywhere in a note tags it (`#project`, `#myTag`); `#garden/veg` is nested under `#garden`, and searching for `#garden` finds both. Text in code is not a tag. In view mode a tag links to its search.

An attribute is `[name: value]` (`[status: active]`, `[servings: 4]`). Written in a list item, it belongs to that item, otherwise to the note. Values are compared as dates, numbers or text in searches (`status:active`, `servings>2`). `due`, `repeat` and `done` have a meaning of their own: see Tasks and due dates.

A note may also start with YAML frontmatter, as Obsidian, Hugo, Jekyll and other apps write it: a `---` line at the very top, `key: value` lines, and another `---` line. Helium Notes reads it as data, so notes brought from elsewhere keep what it says: in view mode its simple values show at the top as one block of attribute and tag pills, as if written there; each key is an attribute of the note (`status: draft` is found by `status:draft`; a key with spaces, `Due date`, is searched as `due-date`), a list gives one value per item, and `tags` (a list, or words separated by commas or spaces) gives the note's tags. Nested values are not shown, but a search finds their words. Nothing in it changes how Helium Notes works: `title`, `aliases` and the like are only attributes, and Helium Notes never writes it; edit it as text. When the block is not YAML keys and values at all it is shown as plain Markdown, as before; a small mistake in it is tolerated, showing what can be read.

`[location: 45.46421, 9.19003]` is a place: latitude, then longitude, in decimal degrees. On a phone, the pin in the editor's toolbar finds where you are (it waits up to a minute for the GPS to settle within 20 m, while the toast offers the position found so far, such as "Use ±107 m"; tap the pin again to cancel) and writes it where the cursor was. Browsers only give the position to a page over HTTPS, so the pin does not show on a server opened over plain HTTP. In view mode, a location opens Google Maps in a new tab (the app, on a phone that has it). **Settings** chooses another map (OpenStreetMap, Apple Maps, or an address of your own), or `maps` in `/data/config.yaml` does: an address in which `{lat}` and `{lon}` stand for the place, for example `"https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=17/{lat}/{lon}"` (OpenStreetMap) or `"https://maps.apple.com/?ll={lat},{lon}&q={lat},{lon}"` (Apple Maps; on Windows, its website). The `config.yaml` Helium Notes creates has these lines commented out; one made by an earlier version does not, so add the line yourself.

### Links and images

| Write | Shows |
| --- | --- |
| `[[Note]]`, `[[Work/Ideas\|text]]` | a link to a note, by name; with its folder when several notes share the name |
| `![[seedlings.png]]` | an image (or a link, for any other file) found by its name anywhere in the notes folder |
| `![[Projects/Attachments/seedlings.png]]` | the same, with the folder, when several files share the name |
| `![[seedlings.png\|Spring seedlings]]`, `![[seedlings.png\|300]]` | with alternative text, or a width in pixels (`300x200`: width and height), which can shrink an image but never draw it larger than its own size (SVG excepted) |
| `![[Note]]`, `![[Note#Heading]]` | note embedding, alone on its line: the note's text, or one section, shown in place; in a sentence, a link |
| `[[Note#Heading]]`, `[[#Heading]]` | a link to a section: opens the note at that heading (`[[#Heading]]`: in the same note); while editing, `#` in a link suggests the note's headings |
| `[[report.pdf]]`, `[[seedlings.png\|the photo]]` | a plain link to a file, found by name like an embed; an image is not shown |
| `[[?is:open #garden]]`, `[[?is:open\|To do]]` | a link to a search, written as in the [search box](#search-and-widgets), or with a text of its own; while editing, the search terms are suggested after `[[?`. For the results in the note itself, use a [widget](#search-and-widgets) |
| `![Tray](Attachments/seedlings.png)`, `[list](Attachments/seed%20list.txt)` | standard Markdown, relative to the note: what attaching a file inserts, and what other editors read |

**The Link dialog.** The page with a chain link in the editor's toolbar finds what to link to: type part of a name or folder, or pick from the notes changed last; **Notes** and **Files** narrow the list, and **Search** makes a link to a search. Then choose how it goes in, **Link** or **Embed** (an image: **Show it**), which section of the note, and the text; the Markdown to be written is shown under it. Enter or **Insert** writes it. Words selected first are looked for, and become the link's text. With the cursor in a link, the button opens the dialog on that link, to change it. An embedded note goes on a line of its own, under the one you are on when that has other text. For a search, **List the results in the note, as a widget…** goes on to the [Widget dialog](#search-and-widgets). Typing `[[` is still the quick way to a plain link.

**Web links.** The chain in the toolbar, or Ctrl+K, asks for an address and the text to show. `example.com` is enough: `https://` is added, or `mailto:` for an email address. Select a text or an address first and it is filled in. With the cursor in a link, the dialog changes it, or takes it away with **Remove link**, leaving the text.

The name of a note, or of a new folder, cannot contain `#`, `[`, `]` or `|`, which links could not hold, nor `<`, `>`, `:`, `"`, `?` or `*`, which Windows refuses in file names. Notes and folders already named so, imported or put in the folder by another app, work as any other.

An embed's name is matched as a wikilink's is: exact case first, then any case. When several files have it, the one in the note's folder wins, then the one in its `Attachments/` folder (`attachments/` too), then the one nearest the top of the notes folder. A wikilink whose target has an extension (`[[report.pdf]]`) links to the file of that name when there is one, even over a note named `report.pdf` (`[[report.pdf.md]]` still reaches the note); otherwise it is a link to a note. Renaming or moving a file or a note in Helium Notes updates `![[…]]` embeds and `[[file]]` links as it does the other links.

**Notes in notes.** `![[Note]]` alone on its line shows that note's text inside this one, in a thin frame under its name, which links to it; `![[Note#Heading]]` shows one section, up to the next heading of the same level or above, and `![[Note|text]]` changes the title. Use it for text kept in one place and read in several, such as a packing list in each trip. The text is read only: tap the name to change it, or to tick its tasks. Embedded notes can embed others, three levels deep; past that, or when a note would end up inside itself, you get a link. A file of the same name wins. Searches find the text only in the note it is written in, and renaming that note updates the embeds. While editing, you see the `![[…]]` as written. An embedded note changed elsewhere is shown as it is now when you open the page or come back to the app.

**Zooming.** Images and diagrams are never wider than the column: a larger one is shrunk to fit, and none is enlarged. Nor is an image taller than three quarters of the window: a tall one is shrunk whole. Tap or click one to open it full screen, fitted to the screen: drag to move it, pinch or use the mouse wheel to zoom where you point, and double-tap (or double-click) to switch between fitted and 100%. The buttons at the bottom zoom out, show the zoom (tap it to switch between fitted and 100%) and zoom in; × at the top closes it, as Escape does. With a keyboard: + and − zoom, 0 fits, 1 shows at 100%, the arrow keys move it. While a picture is shrunk, a Zoom button in its corner shows that it opens bigger. An image that is a link (`[![…](…)](https://…)`) follows the link instead.

### Icons

`icon:` and an icon's name put an icon from [Font Awesome Free](https://fontawesome.com/search?ic=free) (CC BY 4.0, bundled) in the text, one line high and in the colour of the text around it:

```markdown
## icon:seedling Garden plan
* [ ] icon:cart-shopping Buy compost
Repo: icon:github · Rating: icon:star icon:star icon:star/outline
```

* The names are Font Awesome's own, as on its site: `icon:car` is the solid icon, or the brand of that name (`icon:github`). `icon:bell/outline` is the outline style, which 169 icons have (Font Awesome calls it regular).
* Icons work in paragraphs, headings, tasks, tables, quotes and a link's text. Not in code, note names, tags or attribute values, nor inside a word or an address (`favicon:x`); write `icon\:car` for the text itself.
* An icon adds no words: a search for "car" does not find a note for its icon, and a heading's link and the table of contents leave it out (`## icon:seedling Garden plan` is `#garden-plan`).
* A name that does not exist is shown as written, underlined; hover it for the reason. The icons are loaded the first time a note uses them, and kept for offline use after that; offline before then, they are shown as written too.
* **The toolbar's star** opens every icon in a dialog, to find one without knowing its name: search it (as below), pick a category (Font Awesome's own, and Brands), or turn **Outline** on for the icons that have that style. The icons you used last on the device come first. A tap writes it where the cursor is and closes the dialog.
* **While editing**, typing `icon:` opens a list of the icons, each drawn beside its name, narrowing as you type: by name, by a word of it (`shopping` finds `cart-shopping`), or by Font Awesome's own search words (`money` finds `dollar-sign`). Icons with an outline style are offered that way too, and after `/` only those. It works in a ```` ```mermaid ```` block as well.
* An AI agent connected through MCP ([docs/mcp.md](docs/mcp.md)) is told how to write icons, and an icon name that does not exist comes back to it as a warning, with the line. The note is saved either way.

### Diagrams

With diagrams on, a code block whose language is `mermaid` is drawn as a [Mermaid](https://mermaid.js.org/) diagram when you read the note: flowcharts, sequence, class, state and entity diagrams, gantt charts, pies, mind maps, timelines, git graphs and Mermaid's other types.

````markdown
```mermaid
flowchart LR
  Seed --> Sprout --> Harvest
```
````

They are off until turned on in **Settings** → Notes → Diagrams, or in `/data/config.yaml` (`mermaid:` / `enabled: true`; no restart, the same for Docker Compose and `docker run`). The notes are the same either way: off, the blocks are shown as code, and GitHub, GitLab and Obsidian draw them as well.

* Diagrams take the app's colours, light or dark, and its font, at their own size, shrunk to fit the column when wider. Tap one to open it full screen and zoom in (see [Links and images](#links-and-images)).
* A diagram with a mistake stays code, with Mermaid's message under it; Edit to fix it. Offline, diagrams are shown as code.
* **Icons**, written as in the text ([Icons](#icons)): `icon:car` or `icon:bell/outline` in a label, or an icon of its own, `A@{ icon: "icon:car", label: "Car" }`. Mermaid's own way works too: `fa:fa-car` in a label (`fa` and `fas` for the solid icons, `far` regular, `fab` brands; `fa` finds brands too, as in `fa:fa-github`), `A@{ icon: "fa:car" }` for an icon of its own. An icon name that does not exist shows nothing in a diagram.
* Labels may use `<b>`, `<i>`, `<u>`, `<ins>`, `<s>`, `<del>`, `<sub>`, `<sup>` and `<br>`, and Mermaid's Markdown strings (`` A["`**bold**`"] ``); any other HTML, `<kbd>` and `<small>` included, is shown as written. Settings written in a diagram (`%%{init: …}%%`, a `config:` header) cannot change its theme, colours, font or labels: Helium Notes sets those.
* While editing, the diagram's source is coloured, and `mermaid` is suggested after ```` ``` ````.
* An AI agent connected through MCP ([docs/mcp.md](docs/mcp.md)) is told how to write diagrams while they are on, and each diagram it writes is checked: what Mermaid cannot read, and an icon that does not exist, comes back to it as a warning, with the line, so it can fix it. The note is saved either way.

### QR codes

A code block whose language is `qr` is drawn as a QR code when you read the note, to scan with a phone: an address, a Wi-Fi network, a contact card or any other text. Always on, with nothing to set up.

````markdown
```qr
https://example.com
```

```qr caption="Guest Wi-Fi" text=no
WIFI:T:WPA;S:Home guests;P:correct-horse;;
```
````

* The code holds the block's text exactly as written, on one line or several. For Wi-Fi, `S:` is the network's name and `P:` its password; put a `\` before any `\`, `;`, `,`, `:` or `"` in them.
* It is black on white in every theme, so any phone can read it. Tap it to open it full screen and zoom in.
* **The text is shown under the code**, with a Copy button, and a web address is a link. `text=no` hides it, and `caption="…"` adds a caption. Hiding is not protection: anyone who can open the note can scan the code, or press Edit.
* A code holds up to 2331 bytes (fewer characters with accents or emoji); the less it holds, the easier it is to scan. A block with no text, too much, or another setting stays code, with the reason under it.
* The notes stay plain Markdown: other apps show the block as code. So does Helium Notes offline, until the device has drawn a QR code once, and a note's history, `text=no` or not.
* While editing, `qr` is suggested after ```` ``` ````. An AI agent connected through MCP ([docs/mcp.md](docs/mcp.md)) is told how to write QR codes, and warned of one that cannot be drawn.

### Math and calculations

With math on, formulas written in LaTeX are typeset when you read the note, and calculations are worked out.

| Write | Shows |
| --- | --- |
| `$E = mc^2$` | a formula in the line |
| `$$` on a line, the formula, `$$` on a line (or all on one line: `$$x^2$$`) | a formula on its own, centred |
| a code block whose language is `math` | the same, as GitHub writes it |
| a code block whose language is `calc` | each line worked out, its result after it |
| `` `=total` `` (inline code starting with `=`) | the value of the expression |

````markdown
[servings: 4]

```calc precision=2
price = 12.50
qty = 3
subtotal = price * qty
total = subtotal * (1 + 22%)   # with VAT
flour = 125 g * servings / 2
42 km / 3.5 h to km/h
```

The total is `=total` €, `=round(total / servings, 2)` each.
````

Math is off until turned on in **Settings** → Notes → Math, or in `/data/config.yaml` (`math:` / `enabled: true`; no restart, the same for Docker Compose and `docker run`). The notes are the same either way: off, everything is shown as written (the dollars too), and GitHub, GitLab and Obsidian typeset `$…$`, `$$` and `math` blocks as well. Results are never written into the note.

* **Dollars**: a `$` starts a formula only when the next character is not a space, and the formula ends at the next `$`, which must follow a character that is not a space and not be followed by a digit. On the same line. So "it cost $5 and $10" stays text; `\$` is always a dollar sign. `$$` is never in a line: `$$` blocks start a line, and end on a line ending with `$$`, with no blank line inside.
* Formulas are typeset by [Temml](https://temml.org/) as MathML, which the browser draws: LaTeX's math commands, `\frac`, `\sqrt`, `\sum`, `\int`, matrices, `\begin{aligned}` and so on. A macro defined with `\def` holds for the rest of that note. Letters and digits are in the app's font; symbols it does not have (big operators, brackets that stretch) come from the device's math font. Links, styles and classes written in a formula (`\href`, `\style`, `\class`) are not allowed.
* **Calculations** use [mathjs](https://mathjs.org/)'s syntax, one per line: `+ - * / ^`, parentheses, percentages (`22%`; `a + 22%` adds 22 % of `a`), functions (`sqrt`, `round(x, 2)`, `sin`, `log`, `max`…), constants (`pi`, `e`), units and conversions (`42 km / 3.5 h to km/h`, `5 cups to ml`). `name = …` keeps a value for the lines after, in this block and the next ones of the note; `f(x) = x^2` defines a function. `#` starts a comment, which is shown after the result; a line of only a comment is shown as a note. A line that only gives a number to a name (`price = 12.50`) shows no result.
* `precision=2` after `calc` rounds that block's results to 2 decimals; otherwise up to 12 significant digits are shown (`0.1 + 0.2` is `0.3`). Money is a plain number: write the currency next to an inline value, as above.
* The note's **attributes** with a number as value (`[servings: 4]`, in the text or the frontmatter) can be used by name, when the name is made of letters, digits and `_` only. A line of a calculation giving the same name a value wins after it.
* An inline `` `=expression` `` uses every variable of the note, from all its calculations, wherever they are.
* A formula with a mistake stays as written, underlined in red, with the reason under a `$$` block or as the tooltip of a formula in a line; a calculation line with a mistake shows the reason on its line, and the next lines go on. Offline, before the math code has been loaded once, everything is shown as written.
* While editing, formulas in dollars are coloured, the dollars dimmed; `math` blocks are coloured as LaTeX and `calc` blocks as calculations.
* An AI agent connected through MCP ([docs/mcp.md](docs/mcp.md)) is told how to write math and calculations while math is on, and what it writes is checked: a formula Temml cannot read, or a calculation line that cannot be parsed, comes back to it as a warning, with the line. The note is saved either way.

### Tasks and due dates

A list item starting with `[ ]` is a task (`* [ ] Order seeds`, also in numbered lists). Tick it in view mode or in a widget, without opening the editor. In a widget it stays a few seconds after ticking, even where it no longer matches (a Todo widget), so a slip can be unticked.

Two more states are written in the editor, the same as in Obsidian: `[/]` in progress (partly done), drawn half filled, still an open task in searches, the Todo widget and the Due counts; and `[-]` cancelled, drawn grey and struck through, neither open nor done. Typing `[` after a list marker offers the four boxes. Ticking a task in progress makes it done; unticking a cancelled one opens it again. `is:doing` and `is:cancelled` find them. `[due: 2026-12-15]` on its line gives it a due date, shown in colour outside the editor by how soon it is: overdue, today, tomorrow, within a week. While editing, typing `[due: ` (or the toolbar's **due**, or tapping a due date) offers dates: today, tomorrow, the next two working days, in a week, in a month, or **Pick a date…** for the device's calendar. `[repeat: ` does the same with daily, weekly, monthly, yearly, weekdays, and **Custom…**, a dialog for every N days, weeks, months or years, or chosen days of the week. A note can have a due date of its own too.

Dates are written year first, `2026-12-15` or `2026/12/15`, optionally with a time (`2026-12-15 14:30`); both forms are the same date everywhere. Day or month first (`15/12/2026`) is plain text, since `03/04/2026` would be a guess.

Ticking a task that has a due date on its line adds the day it was done: `* [x] Pay the bill [due: 2026-11-28] [done: 2026-12-02]`. Unticking it removes `[done: …]` again. It is an ordinary attribute, so `done:today` or `done>=today-7` finds what was done lately. Typing `[x]` in the editor adds nothing.

A task that comes back has a `repeat` beside its due date. Ticking it adds the next one under it, open and due on the next date, and the ticked one stays as a record:

```markdown
* [x] Pay the rent [due: 2026-12-01] [repeat: monthly] [done: 2026-12-02]
* [ ] Pay the rent [due: 2027-01-01] [repeat: monthly]
```

The values: `daily`, `weekly`, `monthly`, `yearly`; `every 3 days` (or weeks, months, years); `weekdays` (Monday to Friday); a day of the week, or several (`monday, thursday`). The next date counts from the due date, not from the day it was ticked, and a time (`16:00`) is kept. Monthly on the 31st falls on the last day of shorter months. A task ticked late gets its next date after today, not a row of overdue ones. A value Helium Notes does not understand is a plain attribute. The next one goes after the task's own sub-items, which it does not copy. Typing `[x]` in the editor adds nothing, as for the done date. In task lists (the search page and widgets), an open repeating task shows how it repeats after its due date: `due 2026-12-01 · monthly`.

**Shopping lists** are checklists: see [Lists](#lists).

Open tasks that are overdue or due today put a dot on the menu button: red when any is overdue, amber when they are only due today. **Due**, at the top of the menu, shows both counts and opens those tasks (`is:open due<=` today's date). The same dot is drawn on the tab's icon, so it shows in pinned tabs too. Their number also shows before the page title, `(3) Home`, and on the installed app's icon in browsers that support it (Chrome and Edge on a computer, Safari on iPhone; Chrome on Android and Firefox do not). "Today" is the device's date, as for the colours of due dates; a note's own `[due: …]` is not counted.

**Notifications.** Over HTTPS, a device can also get a notification once a day while tasks are overdue or due today: "1 overdue, 3 due today", with the first three tasks; tapping it opens them. Turn it on in **Settings** → Notifications → This device, on each device that should get it (on an iPhone or iPad, first add Helium Notes to the Home Screen and open it from there). It is sent at 08:00 in `TZ`, on the server's date; set another time, or turn it off, in the same group (Daily notification), or in `/data/config.yaml`:

```yaml
notifications:
  time: "07:30"
  remind: 10
```

**Reminders.** A task with a time, `* [ ] Call the plumber [due: 2026-12-15 14:30]`, gets a notification of its own at that time, on the same devices: the task as its title, "Due at 14:30, in Home" under it; tapping it opens its note at the task. Set them some minutes earlier in the same group (Reminders, Before), or with `remind` above (`remind: 10`, ten minutes before; `0`, the default, at the time; `off` for none). A task ticked or moved to another time before then is not reminded of, and one written with a time already passed is not either. More than three tasks at once come as one notification. A server that was down sends those it missed when it starts, if they are less than an hour late; a phone that was off gets them for an hour.

**Send now**, in the same group, sends today's notification at once to every device that has it on, even with nothing due, to try it. Notifications go through the push service of the device's browser (Google for Chrome, Apple for Safari, Mozilla for Firefox), encrypted for the device, so the container needs to reach the internet; nothing comes in. The development server, over plain HTTP, cannot turn them on. On Android, install Helium Notes from Chrome (or Edge, Samsung Internet) for a tap to open the app: Firefox's notifications belong to Firefox, so tapping one brings Firefox to the front, not the installed app, which has gone to the tasks meanwhile and shows them when opened.

### Search and widgets

Search is the magnifier in the top or bottom bar (or `/`). The search box and the query widgets share one syntax. Every term must match; any term can be negated with `-`. While the search box is empty, the search page offers a few searches to try with a tap, taken from your own notes (a word and a phrase of their names, your two most used tags, a common attribute value) once there are some, with a few using `OR` and parentheses, and links to the Help dialog's Search section, a short version of this list; this is the full one. Tap **Try** to fold them away: this device keeps them folded (or open).

| Term | Finds |
| --- | --- |
| `garden` | notes with a word starting with it, and files by name |
| `"raised beds"` | these words in this order |
| `#garden` | notes with the tag, or a tag under it (`#garden/veg`) |
| `#garden,work` | notes with any of these tags (`#garden,#work` too) |
| `status:active` | notes with the attribute `[status: active]` |
| `with:"Anna B"` | an attribute value with spaces, in quotes |
| `servings>2`, `due<=today+7` | compare with `<` `<=` `>` `>=`: as dates (`today`, `tomorrow`, `yesterday`, `today+7`), numbers or text |
| `changed>today-7`, `changed:today`, `changed<2026-01-01` | notes, and the tasks in them, whose file last changed after, on or before a date: the dates as above, or `2026-12-15 14:30` for a minute. From the file's modification time, so edits made elsewhere count; it takes the place of an attribute called `changed`, which cannot then be searched |
| `has:due` | notes with the attribute, whatever its value |
| `near:here`, `near:45.4642,9.19,500m` | notes and tasks with a `[location: …]` within a kilometre, or the distance given (`500m`, `2km`), of this device (asked from the browser, over HTTPS only) or of a place |
| `is:task`, `is:open`, `is:done` | tasks instead of notes: all, open (by due date, in progress too) or completed |
| `is:doing`, `is:cancelled` | tasks in progress (`[/]`) or cancelled (`[-]`) |
| `is:note` | every note; `-is:note` every file |
| `is:broken` | notes with a link or image whose target is gone |
| `is:unresolved` | notes with a `[[link]]` to a note that does not exist yet |
| `is:tagged` | notes with at least one tag; `-is:tagged` the notes without one |
| `links-to:"Garden plan"`, `links-to:report.pdf` | notes that link to that note or attachment, each with the line of its link. Named as in a `[[link]]`: by name, or by path when names repeat (`links-to:"Projects/Garden plan"`). In a query widget, or a link to a search (`[[?links-to:this]]`), `links-to:this` is the note it is in. Takes the place of an attribute called `links-to` |
| `linked-from:"Garden plan"` | the notes and files that note links to or shows; `linked-from:this` in a widget. Takes the place of an attribute called `linked-from` |
| `folder:Projects`, `folder:"My stuff"` | notes, files and tasks in the folder or a folder under it (`folder:Projects` also finds `Projects/Garden`); `folder:/` those in the root folder, the top of the notes folder |
| `-compost`, `-#garden`, `-is:done` | without it; alone, everything else (`-is:done` is every task not done: open, in progress or cancelled) |
| `#garden OR #work`, `status:waiting OR status:blocked` | either term: `OR`, in capitals, joins the terms just beside it |
| `(#garden is:open) OR #work`, `-(#garden is:done)` | the terms in parentheses, all of them, as one term: on one side of an `OR`, or left out together |

Terms combine: `is:open #garden due<today` lists the overdue tasks of the notes tagged `#garden`.

While you type a search, in the search box or the Widget dialog, a list under it suggests the term you are writing: `is:` and what it selects, `has:`, `changed:`, `folder:` and your folders, `near:here`, `links-to:` and `linked-from:` with your notes (and `this` in the Widget dialog), your tags after `#`, your attribute names and their most common values (`status:` → `status:active`), dates after `due`, `done` and `changed`, and `OR` after a term. Tap one, or choose it with the arrow keys and press Enter or Tab; Escape closes the list. After a plain word nothing is chosen until you use the arrows, so Enter still searches. Ctrl+Space shows the suggestions anywhere.

`OR` binds tighter than the space between terms, so the other terms still apply to both sides: `is:open #garden OR #work due<today` is the overdue tasks of the notes tagged `#garden` or `#work`, and `#a OR #b OR #c` any of the three. To put several terms on one side, use parentheses: `(#garden is:open) OR (#work due<today)` is the open garden tasks and the overdue work ones. Parentheses can nest; a `(` with no `)` to close it is part of a word. Lowercase `or`, and `"OR"` in quotes, are searched as words. A search finds notes and files or tasks, so `is:note` cannot be on one side of an `OR` with `is:open` (or another task term) on the other: the search says so. Elsewhere a task term inside an `OR` makes the search one of tasks: `#garden OR is:open` is the open tasks and every task of the notes tagged `#garden`. Files are found by their name and folder only, so `hills OR #garden` finds the files named with "hills", and `#garden OR #work` none. In a query widget, an `OR` can start a line of its own, since the lines are joined by spaces.

A widget is a fenced code block in a note, shown in view mode and readable as code in other editors:

````markdown
```query title="This week" show=tasks limit=5
is:open due<=today+7
```

```tags sort=name
#garden #work -#garden/archive
```
````

* `query` shows a search's results. Settings on its first line: `title="…"`, `limit=10` (1 to 100), `show=notes|tasks|files` (one group only), `sort=relevance|name|modified`, `open=top|line` (a row opens its note at the top, the default, or at the line found: the task, the matching words), `changed=yes|no` (whether a note's row says when it last changed, "2 hours ago"; by default only with `sort=modified`), `group=note` (tasks under a heading for each note they are in, in the order the first of each was found, instead of one list with the note under each task), `columns=1|2|3|4|5|6` (rows side by side on a computer, 2 by default; fewer when the window is too narrow for them, and one on a phone). The note the widget sits in is not listed among its notes; when it is the only one found, the widget says "Only this note matches".
* Widgets look like the rest of the note, without a frame. A widget has a title only when `title="…"` is set: a heading one level below the heading the widget sits under (`h2` under the note's `#` title or with no heading above), linking to the widget's search. For another level, leave out `title` and write a heading above the block.
* `tags` lists the tags with their number of notes, nested tags under their parent, by the rest of their name (`/veg` under `#garden`), side by side as far as the line allows. On a computer the tags are in columns read down, then across, each tag with its nested ones in one column. Settings: `title="…"`, `limit=20`, `sort=count|name`, `columns=1|2|3|4|5|6` (on a computer, fewer when they do not fit; without it, as many columns as fit). Inside the block, zero or more tags, separated by spaces or lines: `#garden` shows only that tag and the ones under it (with several, any of them), `-#garden/archive` leaves that tag and the ones under it out, even inside an included one. Empty, every tag. Numbers stay as counted: a parent still counts the notes of a child left out. The title, when set, opens the search for the notes with those tags: `#garden,work -#garden/archive`, or `is:tagged` for every tag.
* While editing, a letter after an opening fence (```` ```q ````, ```` ```t ````) offers `query` and `tags`, and closes the block when it is not closed yet; a bare ```` ``` ```` offers nothing, so plain code blocks are left alone. On a widget's first line, a space offers the settings not yet written, with what they do, and `=` the values of one that has a list of them; a value already whole offers nothing, so Enter ends the line. Ctrl+Space, or a tap on a value, offers them anywhere on that line. A setting the widget would refuse is underlined, with the reason after it, once the cursor leaves the line.
* **Configure…**, at the end of those lists (Ctrl+Space on the line offers it anywhere), opens the Widget dialog on the block. Under **What**: the kind, the search (or the tags to show and to leave out) and, for a search that does not look for tasks, whether to show all results, notes or files. Under **How it looks**: the title and only the settings that change something for what the widget shows. A search for tasks (`is:open` and the like) offers grouping them by note and where a row opens; one for notes offers the sort, whether each note says when it last changed, and where a row opens; files only the sort. Then how many rows, and the columns. Beside them (on a phone, in the Preview pane, switched at the top, with the number of rows found) is a preview of the widget as the note will show it, drawn again a moment after each change, and the text it will write. In the preview tasks cannot be ticked and links do not open. A new, empty query widget can start from one of the Try links under the search: Todo, This week, Pinned or Recently changed. Insert (or Update) writes the block, as one change to undo, leaving out what the widget does anyway; what the first line had that is not a setting, not a valid value, or of no use for that widget is named in the dialog and dropped.
* The **Widget** button of the editor's toolbar (near the end on a phone, scrolled to; after Table on a computer; not in a list or a table) with the cursor in a widget opens the same dialog on it; on an empty line it writes an empty `query` block and opens the dialog on that, so no backticks need typing. Closing the dialog without Insert takes a new block out again.
* A widget whose first line cannot be read shows what is wrong, and **Fix…**: it opens the editor at the block, with the Widget dialog on it.

### Lists

A checklist is a list you use without opening the editor, such as a shopping list: tick and untick items, add, edit and remove them, right in the note. It is an ordinary bulleted list under a heading marked `[list: checklist]`, so other editors show it, and tick it, as the task list it is:

```markdown
## Groceries [list: checklist]

* [ ] Milk
* [x] Bread
* [ ] Flour, for the [[Pizza]]
  * [ ] wholemeal, if there is any
```

* **The marker** goes at the end of the heading above the list, or alone on a line above it when there is no heading. View mode does not show it. It covers the bulleted lists that come right after it, up to the next text, heading or other block: a blank line between two items does not end it. With no list yet, the note has just the field to add the first item.
* **The Checklist button** in the editor's toolbar (after Widget on a phone, after Numbered list on a computer) writes it: on a heading or in a list it marks that list, and in a checklist it takes the marker away; elsewhere it starts a new one. After `[list:`, the editor suggests `checklist`, and after a comma its options.
* **Items are Markdown** like the rest of the note, with links, tags, icons, images and sub-items, **but tasks only with a due date**: a search finds the words of the others in the note, but the Todo widget, `is:open` and the Due dot leave them out. Take the marker away and every item is a task. `has:list` finds the notes with a checklist.
* **Tap an item's box** to tick it (only the box ticks, so a tap elsewhere on the row is never a mistake): it moves under the open ones at once, struck through. Untick it and it goes back to its place, since the list keeps the order you wrote: write it in the order of the shop's aisles and reuse it each week.
* **Due dates and repeats** work as in any task ([Tasks](#tasks-and-due-dates)): `* [ ] Water the ferns [due: 2026-12-30] [repeat: weekly]` is in the Todo widget, the Due dot and the notifications; ticking it, in the list or in a widget, adds `[done: …]` and the next occurrence under it. They can be typed in the add field too. **Untick all** leaves the ticked occurrences of what repeats as they are, as the next is in the list already.
* **In progress and cancelled** items, `* [/]` and `* [-]`, are drawn as such, half filled among the open ones and grey among the ticked ones. They are written in the editor; tapping the box finishes the first and opens the second again.
* **Sub-items** and further text stay under their item, and move, go and come back with it. A sub-item's box ticks where it is; other changes to them are made in the editor.
* **Tap an item's text** to change it: its first line becomes a field in its place, with its Markdown. Enter, or tapping elsewhere, saves it; Escape leaves it as it was. A link opens when tapped: to edit an item with one, tap beside it.
* **Drag an item** to put it elsewhere in its group: on a phone, press and hold it until it lifts, then move it (near the top or bottom of the screen the page scrolls along); with a mouse, just drag it (a click still edits); with a keyboard, Alt+↑ and Alt+↓ on its checkbox. Its lines move in the note, so a ticked item you moved goes back near its new neighbours when unticked. Not with `by name`.
* **×** at the end of a row removes the item; the message at the bottom has **Undo**, which puts it back where it was.
* **The field under the open items** adds an item (Enter, or +) at the end of the list, written like its last item. The field stays ready, keyboard open, for the next one. An item already on the list (in any case) is unticked instead, so it keeps its place.
* Ticked items come under the field, and at their end two small links: **Remove ticked** (with Undo) for the end of the shopping trip, and **Untick all**, sub-items included, to start again with the same list. When the ticked items are folded, they are inside the fold.
* **Options** go in the marker, after a comma, such as `[list: checklist, by name, no adding]`: `show done` (ticked items always shown) or `hide done` (only counted), rather than folded under their count, **5 done**, once there are five; `by name` (each group by name rather than as written); `no adding` (no field).
* Each change is saved by itself, on the note as it is then, so the same list used on two phones in the shop never conflicts: an item ticked on one shows on the other the next time it loads the note. A change to an item removed meanwhile changes nothing. **Remove ticked** and **Untick all** act on the ticked items you see, so one ticked on the other phone meanwhile stays ticked. A shopping trip of changes makes one version in the note's history.
* **Saved or not:** while a change is being saved, the Edit button in the top bar has a dot, as Done has while editing; once everything is saved, a small tick for a moment. Offline, the dot stays until the changes are sent.
* **Offline**, in the shop with no signal, a list in one of the notes kept on the device works as usual. Each change is kept on the device and sent once the server can be reached again; meanwhile the list says how many are waiting ("2 changes waiting to be sent"). A change sent twice (a weak connection that lost the answer) is made once. If a change could not be made because its item was changed or removed elsewhere meanwhile, a banner says which, until you tap OK. Logging out with changes waiting asks first: they would be lost.
* A list works this way only at the top level of a note, not inside a quote or a list item, where the marker is an attribute like any other.
* An agent can change lists too, with MCP's `edit_list` (docs/mcp.md).

The sample notes have one, [Shopping list](samples/notes/Shopping%20list.md), with a list per aisle.

### Attachments

While editing, paste or drop a file into the note, or pick one (the paperclip: on a phone, at the end of the toolbar, with the camera; on a computer, beside Done). It is saved in the `Attachments` folder next to the note (or in an `attachments` folder already there, so there are never two), under its own name (`photo 2.jpg` when the name is taken, never overwriting), and a link is inserted where the cursor was: an image is shown, any other file is linked. 100 MB per file at most, and none once the storage limit is reached, if one is set (see Account and devices). A Markdown file (`.md`) is not attached: dropped there, or anywhere in the app, it is offered as a new note named as the file, in the open note's folder, keeping the file's date; in the editor, Create and link also puts a wikilink to the new note where it was dropped, and Insert here puts its text into the note instead. A ZIP file dropped anywhere asks whether to import it (as Import notes on the Account page); in the editor it can be attached instead.

**Attachments** in the menu lists every file in the notes folder that is not a note, with the notes using each one: filter by name, show only the unused ones, sort by folder, size or date. A file opens a dialog to open, rename, move or delete it (to the bin, with Undo); renaming or moving updates the links to it in every note. The extension stands beside the name, so typing a new name never loses it; to change it, tap it (the file is not converted). The same list shows the missing files: those notes link to that are not there. While there are some, the menu says how many on the Attachments row ("2 missing", in red), which then opens on them. Unused files are not counted: they may be kept on purpose.

### History and the bin

Helium Notes keeps earlier versions of every note it changes, and a bin for what is deleted.

* **History**: tap a note's name, then History (Home's name too: its dialog has only History, since Home cannot be renamed, moved or deleted). Versions are listed newest first, by day, each with its time, who made it (the device, as on the Account page; an agent's token name with MCP or REST; "Changed outside Helium Notes"; "Already there", what a note was before its first change in Helium Notes; "Imported") and how many lines it added and removed. A version opens as the note would look (its fenced blocks, such as widgets, diagrams and formulas, shown as written, fences included: what a widget lists would be today's), or as the changes since it, up to the note now (+ added since, − removed since; **Reverse**, under them, shows them the other way, as what restoring it would change). **‹ Older** and **Newer ›** (or ← and → with a keyboard) step through the versions; the latest, when it is the note as it is now, opens the note itself, from the list and from the version before it (**The note now ›**). **Restore this version** saves it as a new version (so a restore can be undone too), **Copy text** copies it, and **Delete this version** takes it out of the history for good (to remove something you did not mean to keep).
* **Not every save is a version.** Saves made within 10 minutes from the same editor replace the latest version; leaving the editor, renaming, deleting, restoring, an import or a change from another device or agent starts a new one. An agent's changes are never mixed with yours.
* **Changes made outside Helium Notes** (another editor, a sync tool, another person's Helium Notes on shared notes: see Several people, with shared notes) are not watched for, but before Helium Notes writes over a note, the file as it is on disk is kept first when it differs from the latest version, as "Changed outside Helium Notes" (or "Already there" when the note has no history yet). A note written elsewhere in another encoding than UTF-8 (an old Windows file, say) shows � where a letter cannot be read; when Helium Notes first writes it, as UTF-8, that version keeps the file's bytes exactly as they were, and the server's log says so. A note renamed or deleted outside Helium Notes keeps its history where it was.
* **Thinning**: every version is kept for a day, then one an hour for a week, one a day for a month, one a week up to a year, then deleted. A note's latest version stays as long as the note. The history page and Settings say so too.
* **The bin**: **Bin** in the menu lists deleted notes (with their history) and files, newest first, with who deleted them and the days left (30): filter by name, or show only notes or files. A row opens Restore (a note with the files deleted with it, ticked), Open (the note's history, read-only) and Delete forever. Notes removed outside Helium Notes are listed too, from their history. Opening a link to a deleted note offers Restore, Create a new note, or Open in the bin. Discarding a new note while writing it does not go to the bin.
* **A name taken since**: restoring asks, for each note or file that has been replaced meanwhile, **Keep both** (the restored one gets a number, `Garden plan 2`, and a restored note's links follow its numbered files) or **Replace** (the one there now goes to the bin). Restoring a file that notes link to by name (`![[photo.jpg]]`) can change what those links show elsewhere: the message says how many notes.
* **Settings** on the Settings page (History and bin), or in `config.yaml`, with commented examples:

  ```yaml
  history:
    interval: 10    # minutes: saves from one editor within it make one version
    max-age: 365    # days: earlier versions are deleted after it
  bin:
    keep-days: 30   # days deleted notes and files stay in the bin
  ```

* **On disk**, plain files to read or copy by hand:

  ```
  /data/history/Projects/Garden plan.md/2026-12-12T10-30-05Z_Chrome on Android.md   one file per version (UTC time, who)
  /data/bin/2026-12-12T10-35-00Z_Chrome on Android/                                one folder per delete (time, who)
    notes/Projects/Garden plan.md/…                                               the note's history, its last content included
    files/Projects/Attachments/seedlings.png                                       the files deleted with it
  ```

  Copy a version back into `/data/notes` to recover it without the app. The ZIP download includes both folders when ticked on the Storage page, which also shows the space each takes; importing a Helium Notes download merges its history and bin into these (see Account and devices).

### Home page

Home (`/`) shows the note `Home.md` at the top of `/data/notes/`. Edit it like any other note, for example to add query widgets; it cannot be renamed or deleted from Helium Notes. On the first start, Helium Notes creates it with the recently changed notes and the tags, and a short guide below them: a line saying that the widgets fill as you create notes, a few tasks to tick that try the app, and habits that keep Markdown readable in any other app, each shown in use: press Edit to see how it is written. Once read, delete the guide, from **Welcome to Helium Notes** to the end. If Home goes missing, it offers to create it again, with the recently changed notes and the tags only.

### Templates

New notes (the `+` in the top bar) can start from a template: a Markdown file in `/data/templates/`, named as it should appear (`Meeting.md` shows as "Meeting"). Tags written in a template are the new note's tags. **Settings** → **Templates** lists them, creates them (empty, or as a copy of another), and opens each in the note editor, without a view mode, saved as it is typed; tapping its name in the top bar renames or deletes it, as for a note. Default and Journal are always listed, and can be edited but neither renamed nor deleted: their **Reset to built-in…** puts back what Helium Notes started with. The files can still be edited with any editor. Placeholders, filled when the note is created (type `{{` in the editor for the list):

| Placeholder | Becomes |
| --- | --- |
| `{{title}}` | the new note's name |
| `{{date}}`, `{{date+7}}`, `{{date-1}}` | today's date (in `TZ`), or another day: `2026-11-27`; in a journal entry, the entry's day |
| `{{weekday}}` | that day's name: `Friday` |
| `{{time}}` | the time now: `09:30` |
| `{{folder: Work/Meetings}}` | nothing: the folder the notes go in, on a line of its own |

A template with a `{{folder: Work/Meetings}}` line fills in the Folder field of New note when it is chosen, instead of the current note's folder. You can still change it, and a folder you typed or picked is not replaced. `{{date}}` (also `{{date+7}}`), `{{weekday}}` and `{{time}}` work in it: `{{folder: Log/{{date}}}}` puts each day's notes in a folder of their own. The time is written `09.30` there, as folder names cannot have a colon on Windows. `{{folder:}}` is the top folder. The line is left out of the note, with the empty lines around it. In `Default.md`, it applies whenever New note opens. Notes created from a link and journal entries keep their own folder.

Anything else between `{{ }}` stays as written. `Default.md` is the default template: chosen at first in the New note dialog, and used for notes created by opening a link to a missing note. Put there what every new note should start with, such as its tags (`# {{title}}`, then `#inbox`). On the first start, Helium Notes creates the templates folder with a `Default.md` that is just `## {{title}}`, ready to change; once the folder exists it is never recreated. Deleting `Default.md` by hand is kept: the default is then the built-in one, just the name as a heading, as "Blank (no template)", which stays available at the bottom of the list. Saving Default on the Templates page writes the file again. [samples/templates/](samples/templates) has examples.

### Journal

The journal is off until it is turned on in **Settings**, naming its folder, or its folder is set in `/data/config.yaml` (read again at every use, no restart needed); a nested folder works too. Helium Notes creates `config.yaml` at startup when it is missing, with these lines commented out: remove the `#` from them to turn the journal on.

```yaml
journal:
  folder: Journal
```

Then Today (the calendar page showing today's day of the month, in the top or bottom bar) opens today's journal entry, `/data/notes/Journal/2026-11-27.md`, and Journal in the menu shows a calendar (`/calendar`: one month on a phone, two columns of months on a tablet and three on a desktop, in two rows when the window is tall enough, ending with the current month), the days with an entry highlighted; any day opens its entry. When there is none yet, it starts from the template `Journal.md`: the day as a level-2 heading (`## Friday 2026-11-27`), the `#journal` tag and a Notes section under it (`###`) (the tasks due are under Due in the menu). The entry is saved as soon as it opens, even if you write nothing; Discard (the bin beside Done) deletes it again. Each entry links to the previous and next entries that exist. A missing `Journal.md` means the built-in one, with the same content; Helium Notes writes `Journal.md` on the first start, like `Default.md`.

Entries come after the other notes in search results (sorted by relevance, the default) and in the suggestions after `[[`, so a journal does not crowd out the rest; they are still all found, and a search for an entry's date shows that entry first. Sorting by name or by date changed keeps them in their usual place.

While the journal is off, Today and Journal are hidden, and dated notes are ordinary notes.

### Installing, offline and sharing

Over HTTPS, Helium Notes can be installed as an app once you are logged in: in Chrome on Android, menu ⋮ → **Add to home screen** → **Install**; in Safari on iPhone, Share → **Add to Home Screen**; in Chrome or Edge on a computer, the install icon in the address bar. The installed app opens in its own window, without the browser's bars.

It keeps a copy of the app itself on the device, so it starts even when the server cannot be reached. It always uses the server's latest version when it can. Browsers allow installing only over HTTPS: the development server, opened over plain HTTP, cannot be installed.

When the server cannot be reached (installed or not):

* **Every note:** the device keeps a copy of every note, brought up to date whenever the app is used online (every couple of minutes, and as soon as the connection is back), so any note can be read, without its images; widgets show their last results. They can be edited too: the pencil opens the editor, and the changes are saved once the server is back, merged with any made elsewhere meanwhile (even if you left the note). The editor is kept on the device once the installed app has been used online. Their lists work as well (see [Lists](#lists)).
* **Navigation:** Home, Search, `+` and Today stay where they are (the bottom bar on a phone, the top bar on a computer); the menu comes back with the connection. Today opens today's entry by this device's date: the copy kept on the device, or a new entry from the journal template, saved once the server is back. An entry made elsewhere since the app was last online cannot be opened offline.
* **New notes:** `+` works as usual, with the folders and templates this device last saw, and so does a link to a note that does not exist yet. The note is created once the server is back. If a note with its name was created elsewhere meanwhile, yours is saved as "Plan 2" instead, and Helium Notes says so. Templates changed elsewhere are picked up as soon as the app is back online.
* **Search:** searching needs the server, so the magnifier lists every note on this device by name instead; typing keeps those whose name contains what you typed (`plan` finds "Garden plan"). Notes created offline and not saved yet come first. Any other page shows "Cannot connect", with how many notes this device has and a link to Search.
* **Not offline:** renaming and deleting notes, and attaching files (the paperclip is faint, and tapping it says why). While writing, link suggestions offer the notes this device last saw, and tags are not suggested.

**Behind a sign-in page of your proxy** (Cloudflare Access, for example), a message says when that sign-in may have expired, with **Reload** to sign in again. Until then Helium Notes works as offline, and what you wrote is saved afterwards.

Logging out removes everything Helium Notes kept on the device: the app's copy, the notes kept, notes created, edits and list changes not sent yet.

Installed on Android from Chrome (or another Chromium browser: Edge, Samsung Internet), Helium Notes appears in the share sheet of other apps; Firefox does not support this, so install it from Chrome to share into it. Whatever you share (text, a web page, photos or other files) becomes a new note named by the date and time, with the files attached, and opens for editing. In a browser tab rather than the installed app, Helium Notes shows what it received and asks before saving it, as any website could have sent it. Without a connection, shared text becomes a new note on the device, opened for editing and saved once the server is back; files need a connection.

### Account and devices

**Finding a setting.** On the Settings and Account pages, the button at the title's right (or Ctrl+F) opens a field: type a word, such as "dark", "backup" or "2fa", and only the settings that match stay, ready to change; those on the other page are listed under them, a tap away. ×, Escape or Back brings the whole page back. The magnifier in the toolbar still searches your notes.

**Account** in the menu lists the devices logged in (each phone, computer and installed app has its own session): when each logged in, was last used and from which address. End any one of them, or all but this one, for example after losing a phone. The devices that get notifications of tasks due say so (they are turned on in Settings). The password is changed there too, which logs out the other devices. At the bottom, **Storage** (with the space used in all) opens a page of its own, not in the menu as it is rarely needed; Settings links to it too, under History and bin. It shows the space used in the data folder: notes, attachments, history, bin, everything else (index, templates, settings, sessions) and the total, and downloads the whole folder as a ZIP file; tick **Include history** and **Include the bin** to add those two (both unticked whenever the page opens). A **storage limit** can be set in `config.yaml` only (not in Settings, which cannot change it): past it, files are no longer attached (in the editor, shared to the app or through the REST API), while notes are still created, edited, versioned and imported, so nothing written is lost; it counts the whole data folder, as the total on this page, and emptying the bin or deleting files frees space. When set, this page shows it below the total with the share used, and an alert at the top once it is reached.

```yaml
storage:
  limit: 20 GB    # KB, MB, GB or TB; off (the default) for none
```

A very large download (over 65 535 files or 4 GB) is a ZIP64 file, which current unzip tools, Windows, macOS and 7-Zip open. **Import notes**, below it, merges a ZIP file of notes and attachments (an Obsidian vault, a zipped folder of notes; 1 GB at most) into the notes folder; a ZIP file holding a single folder is unpacked from inside it. A Helium Notes download is recognised: its notes go into the notes folder and its templates into the templates folder, and its settings and password are left out. Its history and bin, if it has them, are added to those here (two ticked boxes in the dialog; untick to leave them out): versions join each note's history without replacing any, bin entries are added whole, and entries older than `bin.keep-days` are left out. For each file already there with other content, it asks whether to keep that one or use the imported one; for a note kept, the imported text goes to the bin (from `import`), unless the note's history already has it. Failed logins are rate-limited.

**Two-factor login.** Optional: **Account** → Login → **Two-factor login** → **Turn on…** makes logging in ask for a code from an authenticator app (any that does TOTP) after the password. Enter your password, scan the QR code with the app (on the phone itself, tap the link under it, or copy the key), and enter the code it shows. Then keep the ten **recovery codes** somewhere else than on that phone: each replaces a code once, and they are not shown again. The page says how many are left, and **New codes…** replaces them all.

Where your password is asked again (making a token, allowing an app, sharing a folder), a code is asked instead; changing the password asks for both. Each code works once, so two in a row can mean waiting up to 30 seconds for the next. Codes depend on the time: the server's clock must be right. With a lost phone, log in with a recovery code, end the phone's session, turn two-factor login off with another, and on again with the new phone. With the recovery codes lost too, see [Password and search index](#password-and-search-index).

**Agent access.** An AI agent such as Claude Code searches and reads your notes through the MCP server at `/api/mcp`, and with a read-and-write token creates, edits, renames and adds to them, and to today's journal entry; it never deletes a note or changes an attachment, and never overwrites a change made meanwhile (see below for the REST API). **The REST API** at `/api/v1`, with a token made for it, does the same for scripts and phone shortcuts, deleting included with a read-and-write token: quick capture into a new note, adding to a note or to today's journal entry, search, and reading, writing, renaming and deleting notes and files, each change from the version read. Every route, with `curl` examples: [docs/api.md](docs/api.md). How to connect one (Claude Code, the Claude API, or a custom connector on claude.ai, which Claude Desktop and the phone app share, signing in with OAuth on Helium Notes' Connect an app page or with a token), and what it can do: [docs/mcp.md](docs/mcp.md). Both are off until turned on in **Settings** → Agents and API access, or in `/data/config.yaml` (`mcp:` / `enabled: true`, and `rest:` / `enabled: true`; no restart, the same for Docker Compose and `docker run`). While off they do not exist, and no token works; turning one off on the Settings page asks first and revokes its tokens (and, for MCP, the apps signed in with OAuth), while turning it off in `config.yaml` only suspends them. An agent or script then needs a token, made in **Account** → Agents and API access with New…: a name, read only or read and write, where it works (the MCP server, the REST API) and an expiry (30 days, 90 days, a year, or never), with your password asked again. The token is shown once, to copy; it is sent as `Authorization: Bearer hn_…`. The list shows when and from where each was last used, and Revoke ends one at once. Tokens never open the app itself, and logging in to the app never opens `/api/mcp` or `/api/v1`. `reset-password` revokes every token; changing the password or logging out the other devices does not. Wrong tokens are rate-limited by address, like logins.

### Appearance

**Settings** → Appearance, the first group, sets how Helium Notes looks:

* **Palette**: **Slate** (the default: cool greys and a steel blue), **Grey** (neutral greys, with colour kept only where it means something: due dates, code, highlights) or **Paper** (a warm off-white page and sepia). Each has a light and a dark version: light or dark is still chosen on each device, in the menu (Auto follows the system). The palette is the same on every device: it is kept in `/data/config.yaml`, and another device takes a change at its next page.

  ```yaml
  appearance:
    palette: paper   # slate, grey or paper
    font: neon       # argon, neon, fantasque or maple
  ```

* **Font**: **Argon** (the default: humanist and warm) or **Neon** (neo-grotesque), both of the [Monaspace](https://monaspace.githubnext.com/) family; **Fantasque** ([Fantasque Sans Mono](https://github.com/belluzj/fantasque-sans): narrow and quirky) or **Maple** ([Maple Mono](https://github.com/subframe7536/maple-font): round and soft). All have ligatures; lines break in the same places in Argon and Neon, elsewhere in the other two, whose letters are narrower. Maple draws a few words in square brackets and capitals, such as `[TODO]` and `[INFO]`, as badges; the note itself is unchanged. Like the palette, the same on every device (`font: neon` under `appearance:`); each device downloads only the font in use.

* **Text size**: Small, Normal or Large, for the whole interface, **on this device only**, as what reads well depends on the screen: Large on a phone, Normal on a computer, for example. On iPhones and iPads, fields and the editor stay at their usual size at Small, as Safari would zoom into them.

* **Content width**: Narrow, Normal or Wide (80, 120 or 160 characters), for notes, the editor and every other page, **on this device only**, as it depends on the screen. It is ignored on phones, also held sideways, and in small windows, which use their whole width.

* **Editor toolbar**: whether the formatting buttons show while you edit, **on this device only**. On by default; the toolbar's last button turns it off too.

* **Language**: the language of the interface (menus, dialogs, messages, Help, notifications), the same on every device: `language: en` under `appearance:`, a language tag such as `en`, `en-GB`, `de`, `es`, `fr` or `it`: English (the default), German, Spanish, French or Italian. Tags, attributes, searches, widget settings and the rest of the syntax stay as they are, in English, whatever the language. Local dates and numbers follow the language's tag.

* **Dates** and **Numbers**: how the interface shows them, the same on every device. Dates are **ISO** by default (`2026-12-17 15:04`), or **Local**, in your language's form (`17/12/2026, 15:04` in Italian); numbers and sizes are **Plain** by default (`12345.6`, `1.2 MB`), or **Local** (`12.345,6`, `1,2 MB`). Only what is shown changes: dates and numbers written in notes (`[due: 2026-12-24]`), searches and calculation results stay as they are.

  ```yaml
  appearance:
    language: en-GB  # a language tag
    dates: local     # iso or local
    numbers: local   # plain or local
  ```

### Keyboard shortcuts

With a keyboard: `/` search, `n` new note, `e` edit, `t` today's journal entry, `g h`, `g j`, `g s` go to Home, the journal and search, `?` Help. On the Settings and Account pages, Ctrl+F finds a setting. While editing: Ctrl+Enter or Escape for Done, Ctrl+S to save now, Ctrl+B, Ctrl+I, Ctrl+E and Ctrl+Shift+X for bold, italic, code and strikethrough, Ctrl+K for a link, Ctrl+F to find and replace (⌘ on a Mac). The **Help** dialog, at the bottom of the menu, lists them with a summary of the syntax.

## Development

Only Docker is required. [docs/dev-environment.md](docs/dev-environment.md) says what the host needs and how changes are checked in a browser. Then:

```sh
docker compose up
```

Or, with plain Docker, the same setup as [compose.yaml](compose.yaml):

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

[samples/notes/](samples/notes) holds a small set of example notes, in subfolders, with images and other attachments. To try Helium Notes with them, copy them into the development data folder (existing files are kept):

```sh
mkdir -p data/notes && cp -r --update=none samples/notes/. data/notes/
```

The tests use the same notes as fixtures, and a [public demo](#a-public-demo) starts with them and the sample templates, embedded in the executable ([src/server/demo-samples.ts](src/server/demo-samples.ts): a file added to `samples/` is listed there too, or a test fails), with every date moved so that the samples' own today, 2026-11-25 (`SAMPLES_TODAY` in [src/server/demo.ts](src/server/demo.ts)), becomes the current day: write new dates relative to it, as `2026-11-25` or `Wednesday, 25 November 2026`. Keep them in the repository; add to them when a feature needs an example.

[samples/templates/](samples/templates) holds example note templates, to copy into the data folder the same way:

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

The report lists only the tests that fail, each with its error, then the totals ([bunfig.toml](bunfig.toml)), so one run shows everything needed. Add paths or `-t <name pattern>` to run some tests only, e.g. `bun run test src/server/auth`. Run them with `bun run test`, not `bun test`: the script raises the per-test timeout to 30 s, which also covers `beforeEach` and `afterEach`, so a busy host does not fail them. Keep `/tmp` in memory (`tmpfs` in [compose.yaml](compose.yaml), `--tmpfs` above): the tests make throwaway data folders there, and on an SD card their database writes were the main reason a run took 172 s instead of 9 s, and timed out. They also hash passwords at a low cost (`TEST_HASH_COST`), where the app uses argon2id's full cost.

Index and search benchmark: generates a large notes folder (5,000 notes by default; it writes only to `/tmp` inside the container) and times the first build, re-scans, searches and backlinks. Results are in [docs/decisions.md](docs/decisions.md) ("Index speed").

```sh
docker compose run --rm helium-notes bun scripts/bench-index.ts 5000
# or
docker run --rm -v "$PWD:/app" -w /app --user "$(id -u):$(id -g)" -e HOME=/tmp oven/bun:1.5 bun scripts/bench-index.ts 5000
```

## Build the image

The image that runs in production is built on GitHub for each release ([Releases](#releases), below); [Run Helium Notes](#run-helium-notes) pulls it. Building it locally is for trying a change in the image before a release, such as on a staging host.

### Releases

Pushing a tag named after the version in `package.json` builds the image on GitHub ([.github/workflows/image.yml](.github/workflows/image.yml)), for both linux/amd64 and linux/arm64 under the same tags, and pushes it to the GitHub Container Registry as `ghcr.io/dsolera/helium-notes:<version>` and `:latest`. A tag that does not match the version fails the build. It can also be started by hand from the repository's Actions tab.

Once the image is pushed, the workflow makes a GitHub release for the tag, titled with it: the image's name, then one line per commit since the previous tag (only the name for the first tag). Started by hand on a tag (**Use workflow from** set to the tag), it makes the release for a tag pushed before; a tag that already has a release is left alone. Started on a branch, it builds the image only.

Old images are deleted at each release: those in the workflow's `semver-pattern` (now `<0.136.0`), with the [Delete old packages](https://github.com/marketplace/actions/delete-old-packages) action. Their git tags and GitHub releases stay, but the images can no longer be pulled. Raise the pattern to retire more.

```sh
git tag v0.131.0 && git push origin v0.131.0
```

With Claude Code, the `release` skill ([.claude/skills/release/SKILL.md](.claude/skills/release/SKILL.md)) does it when asked for a release: it checks that the version is ready, runs the tests, pushes `main` and the tag, waits until the image and the GitHub release are out, redeploys the public demo, which runs on Render (`scripts/deploy-demo.sh`, its settings in `.env.demo`, not committed), and sends a notification when all is done, or if the build fails.

The package is public, so pulling it needs no login. Were it made private (in its settings on GitHub), each host would log in once with a personal access token that has the `read:packages` scope: `docker login ghcr.io -u dsolera`.

### Local builds

```sh
scripts/build-image.sh                        # helium-notes:<git version> and helium-notes:latest
VERSION=0.1.0 scripts/build-image.sh          # explicit version
scripts/build-image.sh --save helium-notes.tar    # also export to a file
scripts/build-image.sh --platform arm64       # for an ARM host (default: amd64)
scripts/build-image.sh --no-prune             # keep old images and the whole build cache
```

After each build the script prunes, so builds do not fill the disk (on a Raspberry Pi's SD card each one leaves about 100 MB of image and more of cache): it keeps the 3 newest versions of the image (`KEEP_IMAGES`, the one just built included) and `latest`, removes dangling images, and trims the build cache to 2 GB (`CACHE_SIZE`), least recently used first, so the next build still finds the Bun packages. An image a container uses stays. `--no-prune` skips all of it; `scripts/copy-image.sh` passes it on.

The image is linux/amd64 unless `--platform arm64` (or `PLATFORM=arm64`) asks for ARM. Either one builds on an amd64 or an arm64 machine, such as a Raspberry Pi, with no emulation: Bun cross-compiles the executable. Both use the same tags, so building one replaces the other.

Build and copy the image over SSH to the host that runs it, without a registry, as `helium-notes-<version>.tar.gz`, and point the symlink `helium-notes-latest.tar.gz` there at it: scripts on that host can always load the same name, and earlier versions stay for a rollback (delete them by hand). Set the destination in `.env.copy` at the top of the repository (not committed), or in the environment:

```sh
COPY_HOST=192.168.1.10:2222         # host, optionally user@ and :port, or a ~/.ssh/config alias
COPY_DIR=/srv/helium-notes/images       # folder on that host, created if missing
PLATFORM=amd64                      # that host's CPU: amd64 (default) or arm64
```

The script connects first: without a user in `COPY_HOST` (or `COPY_USER`) it asks for one, and SSH asks for the password unless the host accepts an SSH key. Both are asked once, before the build.

```sh
scripts/copy-image.sh               # build, then copy
scripts/copy-image.sh --no-build    # copy the image already built
scripts/copy-image.sh --platform arm64   # build and copy for an ARM host
```

The host needs SSH and Docker, nothing else. There, load the archive (it carries both `helium-notes:<version>` and `helium-notes:latest`) and recreate the container as in [Run Helium Notes](#run-helium-notes), with the local image instead of the published one: `helium-notes:latest` at the end of the `docker run` command, or `HELIUM_IMAGE=helium-notes:latest` for `compose.image.yaml`.

```sh
docker load -i /srv/helium-notes/images/helium-notes-latest.tar.gz
docker rm -f helium-notes
docker run -d --name helium-notes ... helium-notes:latest    # as in Run Helium Notes
```

## Project layout

```
src/server/     Bun + Hono server: API, files, index
src/client/     Frontend, bundled by Bun (fonts/: bundled Monaspace Argon and Neon, Fantasque Sans Mono, Maple Mono)
src/shared/     Used by both: note paths and link resolution, the Markdown parser, the query parser
docker/         Container entrypoint
docs/           Development environment, design decisions, known issues, distilled versions of the large docs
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
