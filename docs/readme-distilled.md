# README and manual, distilled

For AI agents: which file and section documents what, when to update it, and the commands used most. [README.md](../README.md) holds setup, updating and configuration; [manual/](manual/README.md) is the user's full reference, a file per topic (the Help dialog is the short one). Find the section here, then open only that one: to change it, or when a task needs its exact wording or examples.

**Keeping them in step.** When a section is added, removed, moved or changes what it covers, change its line here, and the manual's index ([manual/README.md](manual/README.md)) if it is in the manual. Ordinary edits inside a section (a new search term, a new option's example) need no change here.

## What each section holds, and when to update it

### [README.md](../README.md)

| Section | Holds | Update when |
|---|---|---|
| Intro, Why Helium Notes, What it does, Is it for you?, Documentation | Two screenshots (`docs/images/`; how to take them: docs/dev-environment.md, "The README's screenshots"), the link to the public demo; Why Helium Notes (the selling points, with a recording of the app on a phone, `phone-demo.gif`, and a link to the announcement telling the reasons), What it does (the feature list, a line per area), Is it for you? (its limits: one user per instance, how shared folders' changes arrive, search offline); links to the manual, MCP, REST, CONTRIBUTING.md (where bugs, ideas and security problems go, how to send a change) and the developers' docs | A major feature lands, one of the limits changes, or a doc is added |
| Run Helium Notes | The published image `ghcr.io/dsolera/helium-notes` (`latest` or a version, both platforms, releases linked); `docker run` the default, Compose the second option; HTTPS proxy needed for the app's install, offline and notifications | The image's name or tags change |
| First run | `docker run` first, then Compose (`compose.image.yaml` downloaded with `curl`, variables in `.env`); the setup code in the log, choosing the password | Ports, volumes, env vars or startup change (both setups, always) |
| Data and backups | What each part of `/data` is and whether the ZIP download has it (a table); the ZIP as a backup, restoring one | What lives in `/data` or the download changes |
| Updating | Upgrading (docs/upgrading.md) and a backup first; pull, `rm` and `run` again, or `pull` and `up -d`; pinning a version and going back; the message with Refresh on pages left open | How updates or the image tags work changes |
| Password and search index | `reset-password`, `disable-2fa` (two-factor login off, an emergency) and `reindex` for both setups | The CLI commands change |
| Configuration: Environment variables | `HELIUM_PORT`, `HELIUM_DATA_DIR`, `PUID`/`PGID`, `HELIUM_TRUSTED_PROXIES`, `HELIUM_DEMO`, `TZ` | A variable is added or changes meaning (`compose.image.yaml`'s comments too) |
| Configuration: Options in config.yaml | Changing it in Settings or by hand; **every option, its default and allowed values**, in one table, each linked to the section explaining it | An option in `src/shared/config-options.ts` is added, or its default or values change |
| Ignored files | Dot names, the `ignore` option, its default | Skipping rules change |
| Behind a reverse proxy | Which address to put in `HELIUM_TRUSTED_PROXIES`, and why; the examples are in docs/reverse-proxy.md | Client-address handling changes |
| Custom icon | `icon.svg`, `icon.png` in `/data` | Icon routes or rules change |
| Project layout | Top-level folders and files | A top-level folder or file is added |
| License | MIT, copyright Dario Solera (`LICENSE`); the bundled Monaspace, Fantasque and Maple fonts (OFL), Font Awesome Free (CC BY 4.0 icons, OFL fonts, MIT code) and npm packages under their own licenses | The license or a bundled font, icon set or asset with its own license changes |

### [docs/upgrading.md](upgrading.md)

| Section | Holds | Update when |
|---|---|---|
| Upgrading | What a version asks beyond updating the container, a section per version, newest first; nothing so far | A change breaks an existing setup: an option, variable, volume, port or stored format that the user must act on |

### [docs/reverse-proxy.md](reverse-proxy.md)

| Section | Holds | Update when |
|---|---|---|
| Caddy, nginx | Complete examples, tried: Caddy with `docker run` and with `compose.caddy.yaml`, nginx on the host | Ports, variables or startup change (both setups, and `compose.caddy.yaml`), or the upload limits |
| Any other proxy, Checking it | The headers needed and why, the size limits, how to see that it works | Host, scheme or client-address handling changes |
| Cloudflare | A tunnel's connector; Access in front, and what agents, scripts and shared folders then need (details in docs/mcp.md) | The same |

### [docs/manual/writing.md](manual/writing.md)

| Section | Holds | Update when |
|---|---|---|
| Notes and editing | Edit/Done, autosave, conflicts, toolbars (hiding them), moving list items, pasting (formatted text, lists into lists), tables, Find and replace, column selection, New note, rename/move/delete, the footer (fields, links, Search, folding), printing, TOC (pinning it), code blocks, HTML tags | Editing or note-level actions change |
| Tags and attributes | Tags, attributes, YAML frontmatter (read as attributes and tags), `location` and the `maps` option | Syntax, frontmatter or the map option changes |
| Links and images | Table of link and embed syntax, links to a search (`[[?query]]`); the Link and Web link dialogs; the characters a note's or new folder's name cannot have; resolution rules; note embedding (`![[Note]]`); videos of YouTube and Vimeo, played by a tap; images of other sites (`external-images`); zooming images and diagrams full screen | Link syntax or resolution changes |
| Attachments | Attaching, `.md` and ZIP drops, the attachment manager | Attaching or the manager change |
| History and the bin | Versions (from the name dialog: view, changes, restore, copy, delete one), how often versions are made, outside changes, thinning, the Bin page, restore clashes, the options, the folders on disk, in the download and the import | History, bin or their options change |

### [docs/manual/icons-diagrams-math.md](manual/icons-diagrams-math.md)

| Section | Holds | Update when |
|---|---|---|
| Icons | `icon:name` and `icon:name/outline` (Font Awesome Free names), where they work, no words added, unknown names and offline, the toolbar's Icon dialog (search, categories, Outline, recent), suggestions after `icon:` (search terms, `/outline`, in Mermaid blocks), agents warned | Icon syntax or suggestions change |
| Diagrams | Mermaid blocks, turning them on (Settings → Notes, `mermaid.enabled`), how they look (shrunk to the column, tap to zoom), icons (`icon:car` as in the text, or Mermaid's `fa:fa-car`) and what labels keep, errors and offline, agents' diagrams checked | Diagram behaviour or the option changes |
| QR codes | `qr` blocks (addresses, Wi-Fi syntax), the text under the code and `text=no`, `caption`, tap to zoom, the size limit, errors, offline and history, agents warned | QR code behaviour or settings change |
| Math and calculations | `$…$`, `$$ … $$`, ```` ```math ```` and ```` ```calc ```` blocks, `` `=expr` ``, turning it on (Settings → Notes, `math.enabled`), the dollar rules, Temml and the math font, mathjs syntax (units, `%`, variables, functions, `precision=2`), numeric attributes as variables, calculations between a table's cells (`B1`, `C1:C4`, `above`, naming a value, `[decimals: 2]`), errors and offline, agents' math checked | Math or calculation behaviour or the option changes |

### [docs/manual/tasks-and-lists.md](manual/tasks-and-lists.md)

| Section | Holds | Update when |
|---|---|---|
| Tasks and due dates | Task states, due/repeat suggestions, date formats, `[done: …]`, repeats, a pointer to Lists for shopping lists, the due dot, notifications and reminders of tasks with a time (all in Settings → Notifications; `notifications.time`, `notifications.remind`) | Task behaviour or notifications change |
| Lists | Checklists (`[list: checklist]`): the marker, where it goes and what it covers, the Checklist button, items (Markdown, sub-items, tasks only with a due date, repeats, `has:list`), ticking by the box, editing by tapping the text, ×/Undo, the add field, Remove ticked, Untick all, options, saving without conflicts, changes offline (kept and sent later, the count waiting, the banner, made once), MCP `edit_list` | Checklists change |

### [docs/manual/search.md](manual/search.md)

| Section | Holds | Update when |
|---|---|---|
| Search and widgets | **The full query syntax table**; `query` and `tags` widget settings, suggestions, Widget dialog, Fix… | Any change to `query.ts` or widget settings (keep Help in step too) |
| Map widget (in Search and widgets) | ```` ```map ```` blocks: searches, settings, gestures, turning it on (Settings → Locations, `map-widget.enabled`), what the images' provider sees, another provider (`map-widget.tiles`, `map-widget.attribution`), offline | Map behaviour or its options change |

### [docs/manual/home-templates-journal.md](manual/home-templates-journal.md)

| Section | Holds | Update when |
|---|---|---|
| Home page | `Home.md` | Home behaviour changes |
| Templates | Templates page, placeholder table, a template's folder, the cursor's place, `Default.md` and Blank | Placeholders or template rules change |
| Journal | Turning it on (`journal.folder`), Today, `/calendar`, `Journal.md`, entries last in search and `[[` suggestions | Journal behaviour changes |

### [docs/manual/app-and-account.md](manual/app-and-account.md)

| Section | Holds | Update when |
|---|---|---|
| Installing, offline and sharing | PWA install, the message about an expired sign-in of a proxy in front, every note kept on the device and synced (readable and editable offline, merged when back; lists usable), new notes offline (created when back, numbered if taken), Search offline listing every note filtered by name, wipe on logout, Android share target | PWA or offline behaviour changes |
| Account and devices | Subsections (Finding a setting, Devices and password, Storage, Importing notes, Two-factor login, Agents and API access): Finding a setting (on Settings and Account); devices (which get notifications), password, the Storage page (not in the menu; space used, the storage limit set in config.yaml only, download with history and bin when ticked, Import notes, a Helium Notes download's history and bin merged); two-factor login (turning it on, recovery codes, a lost phone); agent access (switches in Settings, tokens made, listed and revoked, apps connected with OAuth listed and revoked; connecting an agent is in docs/mcp.md, the REST API in docs/api.md) | The Account page changes |
| Appearance | Settings → Appearance: the palette (Slate, Grey, Paper; light or dark still per device in the menu; `appearance.palette`, the same on every device), the font (Argon, Neon, Fantasque, Maple; `appearance.font`, the same on every device), the language (`appearance.language`, a tag), dates and numbers (ISO or local, plain or local; `appearance.dates`, `appearance.numbers`, the same on every device; notes unchanged) the text size (per device; iOS fields at Small) and the content width (Narrow, Normal, Wide; per device), the editor toolbar (shown or not; per device) | Palettes, fonts, formats, the text size, the content width, the toolbar's switch or the theme change |
| Keyboard shortcuts | All shortcuts | A shortcut is added or changed |

### [docs/manual/sharing.md](manual/sharing.md)

| Section | Holds | Update when |
|---|---|---|
| Several people, with shared notes | `docker run`, then Compose, with a shared mount (the way on one server); owners, first start, links, backups | Anything about mounts or moves across them |
| Shared folders between instances | Turning it on (`sharing.enabled`, `instance.name`), the Shared folders page, invitations (once, 24 h, also as a QR code) and accepting (pasted or scanned), who reaches whom (the accepting side syncs), merges and conflict copies, renames, held deletions, links, Stop sharing, keys in `.auth/sharing.db` | Shared folders change |

### [docs/manual/troubleshooting.md](manual/troubleshooting.md)

| Section | Holds | Update when |
|---|---|---|
| Troubleshooting | Symptoms and what to do, by area: starting (folder owners, config.yaml), logging in, installing and offline, notifications, search and attachments, agents and shared folders, slow pages; it quotes messages of the app and the log | A quoted message, a limit or a default it names changes; a problem users meet is understood |

### [docs/manual/security-log.md](manual/security-log.md)

| Section | Holds | Update when |
|---|---|---|
| The security log | What the log records (logins, tokens, deletes for good, exports, imports), the line prefixes, a `grep` to see them; the `Slow:` lines | Security log lines are added or change prefix |

### [docs/manual/public-demo.md](manual/public-demo.md)

| Section | Holds | Update when |
|---|---|---|
| A public demo | `HELIUM_DEMO=true` on an empty data folder (`docker run`, then Compose), writing `demo.enabled` and the samples' settings into `config.yaml` (or the option by hand), removing the variable not enough to end it, the samples filled and the folder marked, what is off, read-only settings, the 50 MB limit, the banner, never on a folder with notes, the samples' dates moved to today, reset every 30 minutes (fixed), or sooner by deleting the notes and restarting | Demo mode changes |

### [docs/dev-environment.md](dev-environment.md)

| Section | Holds | Update when |
|---|---|---|
| Development | Dev server (Compose and `docker run`), `TZ` via `.env`, `HELIUM_DEV_HOSTS` behind an HTTPS proxy, `HELIUM_DEV_HMR=false` to test on a phone, dev `reset-password`/`disable-2fa`/`reindex`, sample notes and templates, typecheck and tests, the index benchmark | Dev setup or scripts change |

### [docs/build-image.md](build-image.md)

| Section | Holds | Update when |
|---|---|---|
| Build the image | Production built on GitHub, local builds for trying the image; Releases: the workflow on a `v<version>` tag, both platforms to `ghcr.io/dsolera/helium-notes`, then a GitHub release for the tag, announced in Discussions (`scripts/release-notes.sh`: the summary in the tag's message, the commits since the previous tag), a tag per platform (`<version>-amd64`), old images and orphaned untagged ones deleted (`cleanup.yml`: `RETIRE_BELOW`, `scripts/prune-images.sh`, dry run by hand), the `release` skill, the public demo on Render redeployed (`deploy-demo.sh`, `.env.demo`; its service must reference `latest`), the package public (login if made private); Local builds: `build-image.sh` options and pruning, platforms, `copy-image.sh` with `.env.copy`, `docker load` and `HELIUM_IMAGE=helium-notes:latest` | Build or copy scripts, or the workflow, change |

## Commands used most

```sh
docker compose up                                      # dev server, port 3000, LAN only
docker compose run --rm helium-notes bun run typecheck
docker compose run --rm helium-notes bun run test          # add paths to run some files
docker compose exec helium-notes bun run reset-password    # dev password
docker compose exec helium-notes bun run reindex           # dev index
docker compose run --rm helium-notes bun scripts/bench-index.ts 5000
mkdir -p data/notes && cp -r --update=none samples/notes/. data/notes/
scripts/build-image.sh [--platform arm64] [--no-prune]
scripts/copy-image.sh [--no-build] [--platform arm64]  # destination in .env.copy
scripts/deploy-demo.sh [version]                       # the public demo on Render; settings in .env.demo
```

In the running image: `/app/helium-notes reset-password`, `/app/helium-notes disable-2fa` and `/app/helium-notes reindex` (through `docker exec` or `docker compose exec`).
