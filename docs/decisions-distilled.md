# Design decisions, distilled

The decisions that matter for everyday work, as short rules. Each one names its entry in the complete record, [decisions.md](decisions.md), shown as → "Entry title". Read that entry only when you need its details: why it was decided, the alternatives considered, measurements, or exact edge cases.

**Keeping the two in step.** When a decision is made or changed, write or update the full entry in decisions.md, then add or change its summary here, under the matching topic, in a line or a few: what to do and what not to do, without the reasons. A decision that is reversed is changed here, not kept as history: decisions.md keeps the history.

## Look and feel

* **One font:** Monaspace Argon (v1.400), bundled as four unmodified static WOFF2 files (Regular, Italic, SemiBold, SemiBoldItalic), declared with `FontFace` in `fonts.ts` (not `@font-face`: Bun inlines it as base64), served at `/fonts/`. `calt`, `liga` and `ss01`–`ss10` on at the root; never set `letter-spacing`; never subset or modify the files. → "Font: Monaspace Argon everywhere…", "Font: IBM Plex Mono everywhere"
* **Two weights:** 400 and 600 only; bold is `var(--weight-strong)`, never 700; `font-synthesis: none`; secondary text is dimmed with colour, not weight. → "Font weights: Regular and SemiBold only"
* **Colours:** every colour is a variable at the top of styles.css, written as `light-dark(…)` (Slate palette: near-neutral greys, steel-blue accent `#4a6d8c`/`#8aa9c6`, muted red for danger). Text colours keep at least 4.5:1. Code has `--code-bg` and `--code-*` colours. → "Slate palette", "Top bar and light/dark theme", "Highlights and code colours"
* **Theme:** Auto/Light/Dark per device, in the `markling-theme` cookie (not localStorage, which the wipe clears), applied by the inline script in index.html before first paint. → "Top bar and light/dark theme"
* **Column:** from 768px the text column is at most `calc(120ch + 2rem)`; code blocks wrap their lines in both modes. → "Content width on wide screens"
* **Same layout in both modes:** the editor matches view mode's block spacing (shared `--space-*` variables, editor-spacing.ts) and hangs list items' wrapped lines (editor-indent.ts). Tags and attributes are the same pills in both, with no padding that moves text off the grid. → "Same spacing in the editor", "Hanging indent in the editor", "Hashtags in view mode"
* **Struck-through text and cancelled tasks** use `--muted`. → "Struck-through text"
* **Mobile first, phones under 768px:** bottom bar with Home, Today, Search, New, Menu (it ignores `env(safe-area-inset-bottom)`; hidden while editing or while the keyboard is open, `keyboard-open`). Desktop keeps everything in the top bar, in the order Home, Search, New, Today, Menu. → "Bottom bar on phones", "Top bar and light/dark theme"
* **Dialogs:** native `<dialog>`; they close on Escape and on a tap outside (`closeDialogsOnTapOutside`); the page behind is locked by CSS (`html:has(dialog:modal)`); confirmations are bottom sheets on phones (`confirm-dialog`); on phones a dialog's buttons share their row. Cancel has the focus in destructive confirmations. → "No page scrolling under a dialog", "Help dialog", "Deleting notes"
* **Dates and times shown:** due dates coloured by `dueState` (overdue, today, tomorrow, within 7 days; never in the editor, never on ticked tasks; text says it too under tasks). Widgets show relative times on the scale of `changed-when.ts`, recomputed every minute; under a note, "Last changed" with the exact local date and time from the file's modification time. → "Due dates coloured by how soon they are", "When a note changed, in widgets", "Last changed, under each note"
* **Password fields** all have a show/hide eye button (`revealablePasswordField`). → "Show the password at login"
* **Toasts** (toast.ts) for what just happened and needs nothing more; **banners** for what must be read or decided (drafts to restore, conflicts, errors). One toast at a time; no Undo yet. → "Toasts for confirmations"
* **Touch:** targets at least 44px; buttons that act on the editor cancel `pointerdown`/`mousedown` and are not focusable, so the keyboard stays open. → "Phone formatting toolbar"
* **App icon:** default SVG plus PNGs made with `rsvg-convert` in a throwaway container; a custom `/data/icon.svg` or `/data/icon.png` replaces it. The `/api/icon*` routes are public by exception. → "App icon"
* **Help:** a dialog, one section open at a time; kept in step by hand with the README (the full reference) and `query.ts`. → "Help dialog"

## Notes, folders and files

* **One tree:** everything under `/data/notes/`, any depth; dot files and folders are ignored (never deleted). Templates are in `/data/templates/`, outside it and not indexed. → "Notes folder layout", "New notes and templates"
* **Attachments** go to an `Attachments/` folder next to the note (an existing `attachments` folder in any case is used instead); links are relative standard Markdown, percent-encoded; uploads never overwrite (`photo 2.jpg`), at most 100 MB, `.md` refused. Nameless files become `img-YYYYMMDD-HHMM.ext`. → "Attaching files", "Folder suggestions in dialogs", "Short names for nameless files"
* **Names start with a capital** in samples, docs and tests; name and folder fields use `autocapitalize="sentences"`. → "Folder suggestions in dialogs"
* **No twins differing in case:** every path a write can create goes through `matchFolders`/`matchPath`/`matchNote` (folders.ts, notes.ts), so `shared/x` saves into `Shared/x`; twins made by other tools stay separate (exact name wins). Attachments keep their names as given. → "No folders or notes differing only in case"
* **Every move** of a note or attachment goes through `moveFile` (it handles EXDEV across mounts, keeping the modification time). Empty folders left behind are removed (`removeEmptyFolders`), never a folder holding anything, hidden files included. → "Shared notes between instances", "Deleting notes"
* **Home is `Home.md`** at the top, shown at `/`; it cannot be renamed, moved or deleted from Markling (403 `home`). Written only on the first start. Query widgets leave out the note they sit in. → "Home is a note"
* **Magic templates:** `Default.md` (default for new notes and missing links) and `Journal.md` (every journal entry, chosen by path); "Blank" is `## {{title}}`. Written only on the first start, never again. Built-in templates start at `##`. Placeholders: `{{title}}`, `{{date}}`, `{{date±N}}`, `{{time}}`, `{{weekday}}`; nothing else runs. → "New notes and templates", "Journal", "Templates start with a level-2 heading"
* **Journal:** off unless `journal.folder` is set; entries are notes named by a real date directly in that folder; no file is written for a day until something is typed; dates are the server's (`TZ`). Today opens the entry in the editor. Page at `/calendar`. → "Journal", "Journal off by default, and its calendar", "Journal calendar out of settings"
* **Paths from the top of the notes folder** (`/projects/…`) are not links, deliberately. → "Paths from the top of the notes folder: not built"
* **Renaming and moving** a note (tap its name in view mode) rewrites the links to it in every note, and its own relative links, from the shortest target that still reaches it; code is never rewritten (`rename.ts`, pure functions). Attachments are renamed, moved and deleted in the attachment manager (`/settings/attachments`), which rewrites their links the same way. Files have no version check. → "Renaming and moving notes", "Attachment manager"
* **A note's attachments** that only it uses are offered in the Delete dialog (unticked) and the Rename dialog when the folder changes (ticked); the server checks that the note uses them. → "Deleting or moving a note's attachments with it"
* **Shared notes** between people: one host folder mounted at `/data/notes/Shared` in each container; no multi-user code. The entrypoint chowns root-owned folders Docker made on the way to mount points. → "Shared notes between instances"

## Markdown, links and syntax

* **Rendering:** markdown-it in the browser, with `breaks` on (a single new line is a line break); our own small rules in `src/shared/markdown-parse.ts`, shared with the server's index. **Raw HTML is never rendered.** → "Viewing notes: rendering, URLs and the API"
* **Two parsers agree:** every inline rule (wikilinks, embeds, hashtags, attributes, highlight) exists for markdown-it and for @lezer/markdown (`markdown-syntax.ts`), with a test that both find the same things. → "Hashtags in view mode", "Attributes and tasks"
* **Wikilinks** resolve as in Obsidian: by name, with folders only when needed; on ties the linking note's folder, then nearest the top. Resolved when asked for, not stored resolved. `[[file.ext]]` links a file when such a file exists; `![[file]]` embeds files only (no note transclusion); `|300` is a size. → "Viewing notes…", "Embedding files by name", "Linking files by name"
* **Hashtags:** after a space or punctuation, at least one non-digit, nested with `/`, case-insensitive, never in code or link text. → "Hashtags in view mode"
* **Attributes** `[name: value]`: belong to their list item, otherwise to the note; values typed as date, number or text (`values.ts`). Special names: `due`, `done` (added when ticking a task with a due date), `repeat` (shared/repeat.ts; ticking adds the next occurrence on a new line), `location` (`lat, lon`, five decimals). → "Attributes and tasks", "The done date on ticked tasks", "Recurring due dates", "Locations"
* **Tasks:** `[ ]` open, `[/]` in progress (counts as open), `[x]` done, `[-]` cancelled (closed, not done). The checkbox only toggles open/closed; other states are typed. A task never inherits its note's `due`. Markling writes `[done: …]` and repeats only on its own ticks, never on scans. → "Tasks in progress and cancelled", "Attributes and tasks"
* **`==highlight==`**; code coloured by the same Lezer grammars in both modes (`tok-*` classes), loaded on demand. → "Highlights and code colours"
* **Section links:** headings get anchors as GitHub makes them, stored as `data-anchor` (not `id`). → "Table of contents"
* **Pasting rich text:** Turndown with our own rules (no GFM plugin); plain text in code, for unformatted HTML and for preformatted sources. → "Pasting rich text"

## Saving, conflicts and offline

* **Versions:** a note's version is a hash of its content; every write sends the version it started from and is refused with 409 on a mismatch. Writes are atomic (temporary file, rename) and serialised through one `WriteQueue`; line endings and permissions kept. → "Editing and saving", "Importing notes from a ZIP file"
* **Autosave** one second after typing and at once on hide or leave; drafts in `localStorage` until saved. Requests time out after 8 s (plus 1 s per 20 KB). → "Editing and saving"
* **While editing** only Done (and Discard for a new note) is in the top bar; Done must never trap the user offline (Keep editing / Leave). → "Editing and saving", "Discarding a new note"
* **Changes made elsewhere** are noticed (foreground, reconnect, every minute) and never replace what is on screen without asking. → "Noticing changes made elsewhere"
* **Offline:** the service worker keeps only the app (shell, chunks found by following static imports, fonts), never `/api`. Notes for offline reading (last 50 opened, 5 MB) and widgets' last results are kept by the page in IndexedDB (`markling-offline`). Quick notes offline go to `localStorage` and become notes named by date and time. Everything is wiped with the session. → "Installable app (PWA)", "Opening offline…", "Reading recent notes offline", "Quick notes offline"
* **Drawn at once:** a note and its widgets are drawn from the kept copy, read only, then replaced only if the server's answer differs. → "Notes drawn at once from the kept copy", "Widgets drawn at once"
* **Sharing to Markling** (Android Chromium only): the service worker takes the post; always a new note named by date and time. → "Sharing to Markling"
* **Importing:** a ZIP file is merged on the server in two steps (check, then the choices for each conflict); files keep their ZIP times; a Markling download gives only its notes and templates. Dropped `.md` files become new notes (numbered when taken, keeping the file's date). → "Importing notes from a ZIP file", "Markdown files dropped become notes"

## Search, index and widgets

* **The index** is SQLite with FTS5 at `/data/.index.db`: a cache, never written back to notes, rebuilt when `PRAGMA user_version` changes (bump it with any change to the schema or to what is extracted; a test pins the schema's hash). Updated on save, by `fs.watch` re-scans, and every 5 minutes. `markling reindex` deletes it. → "Search index, search and backlinks"
* **Query syntax** lives in `query.ts`: words (prefix), `"phrases"`, `#tag` (with nested), `#a,b`, `-` to exclude, `name:value` and comparisons, `today±N`, `has:`, `is:task|open|done|doing|cancelled|note|tagged|broken|unresolved`, `near:`. Every term reaches FTS5 quoted. Keep Help and the README in step with it. → "Search index…", "Attributes and tasks", "Broken links and missing files", "Tags widget and is:note", "Searching by location"
* **Results** open their note at the matching line (`#L…`); widget rows open at the top unless `open=line`. "Show more" re-asks with a higher `limit`, 30 more each time. → "Opening a note at a line, and Show more", "Widget rows open notes at the top"
* **Widgets** are fenced blocks, ```` ```query ```` and ```` ```tags ````, with settings on the opening line (`name=value`, one description in `WIDGET_SETTINGS`); their text is not indexed; no card; a title is a heading one level below the one above. The configurator suggests settings only where Enter cannot mean a new line (never on a bare fence). → "Query widget", "Tags widget and is:note", "Tags widget: include and exclude", "Widgets as part of the note", "Widget configurator"
* **Tags widget rows** put the count right after the tag, in as many 15rem columns as fit. → "Tags widget: the count beside the tag"
* **Speed** was measured with `scripts/bench-index.ts`; re-check with it after changes to the index or the queries. → "Index speed"

## Editor

* **CodeMirror 6**, a separate chunk loaded on Edit (`--splitting` in the production build). Native selection on touch screens; drawn selection and Alt-drag column selection on computers only (`pointer: coarse` decides). → "Editing and saving", "Column selection on a computer"
* **Toolbars** from one table (`toolbar.ts`): on phones one row above the keyboard, scrolling sideways, in a fixed order; on computers a second row of the top bar, every button shown, wrapping instead of scrolling. The editing layout on phones is a fixed column (`interactive-widget=resizes-content`, VisualViewport on iOS), with no `viewport-fit=cover` and no bottom safe-area inset. → "Phone formatting toolbar", "Desktop formatting toolbar"
* **Suggestions** use `@codemirror/autocomplete` with our own sources only: tags after `#`, links after `[[`/`![[`, task states after a list marker, due dates and repeat rules in their values, widget settings and code languages after a fence. Due dates use the device's native date picker. → "Tag suggestions in the editor", "Link suggestions in the editor", "Due-date suggestions in the editor", "Repeat suggestions and dialog in the editor", "Widget configurator"
* **Find and replace:** `@codemirror/search` with our own panel; Ctrl+F and Ctrl+G are Find's while editing only. → "Find and replace in the editor"
* **Keyboard shortcuts:** never one the browser or system keeps, never Alt/Option; single keys away from fields; Mod+B/I/E/K/S, Mod+Shift+X, Mod+Enter and Escape in the editor. → "Keyboard shortcuts"
* **New bulleted items and tasks** are written with `*`. → "Phone formatting toolbar"
* **Tables** are edited as Markdown (`editor-table.ts`). On computers, a Table button, and in a table the table controls take the blocks group's place, as many buttons, so nothing moves; Heading dimmed. Only Tidy pads cells (the user's choice); new rows copy their row's widths. Tab/Shift+Tab, Enter and Alt+↑/↓ (CodeMirror's own line move, kept inside the table) work in tables on every device; phones get no table controls, Indent/Outdent standing for Tab. Cells split on unescaped pipes, as GFM. → "Table editing"

## Server, API and routes

* **URLs:** a note is shown at its path without `.md` (`/Projects/Garden%20plan`); reserved lowercase first segments (`api`, `fonts`, `settings`, `search`, `calendar`, `share`, `_bun`, `~`) push a note with that name to `/~/…`. App pages go under `/settings/` or a reserved segment. → "Viewing notes…", "Journal calendar out of settings", "Sharing to Markling"
* **API:** paths travel in the query string; the server refuses absolute paths, `.`/`..`, dot files and symlinks out of `notes/`; files are sent with `nosniff` and a sandboxing CSP. New features add `/api` routes or parameters behind the session, leaving the pinned table and `PUBLIC_PATHS` unchanged; `/api/counts` carries the menu's numbers. → "Viewing notes…", "Missing files on the menu's Attachments row"
* **Settings** are `config.yaml` options, read again at every use, changed on `/settings/config` through one list (`src/shared/config-options.ts`); written back with the `yaml` package by small text edits that keep comments, refused with 409 when the file changed since. The app never names config.yaml. Environment variables are not editable in the app. → "Settings page for config.yaml"
* **Due counts** on the menu, title, favicon and app badge are for tasks only, never notes; missing files are counted on the menu's Attachments row only. → "The due dot: tasks only", "Missing files on the menu's Attachments row"
* **Notifications:** one Web Push a day at `notifications.time` (server's `TZ`) via `web-push`; subscriptions live with the session; VAPID keys in `.auth/vapid.json`. → "Notifications of tasks due"
* **Account page** `/settings/account`: devices (with last address), notifications, password, storage (download and import). The ZIP download leaves out the index and all of `.auth/`: a restored copy sets a new password. → "Account page", "The download leaves out the auth folder"
* **Versioning:** semver in `package.json`, raised by hand, reported by `/api/health`, shown in the menu. → "Versioning"

## Agreed, not built yet

* **MCP** at `/api/mcp`, opt-in (`mcp.enabled`), on a new core `note-store.ts` (with the write queue) and `public-types.ts`; a few high-level tools, no delete; Bearer tokens (hashes in `.auth/`, read or write, per interface), never the session cookie; OAuth later, which needs `/.well-known/` routes. → "Agent access through MCP"
* **REST API** at `/api/v1`, opt-in (`rest.enabled`), on the same core and tokens; paths as URL segments; versions as `ETag`/`If-Match` (428 without, 409 when stale). → "REST API"
