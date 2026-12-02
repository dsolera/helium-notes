# Later

Ideas agreed on but deliberately not built yet, with enough context to pick them up.

## Save unsaved edits in the background (2026-11-26)

**Today.** When a note cannot be saved (offline), Done opens a dialog: keep editing, or leave with the changes kept on the device as a draft. The draft is only saved once the note is opened again and "Restore them" is chosen (decisions.md, Editing and saving).

**Idea.** Done always leaves the editor, and saving carries on in the background:

* View mode shows the user's version, not the server's, with a "Not saved yet" mark in the top bar.
* Markling keeps retrying while the app is open, also after moving to other notes, and at start-up and when the connection returns it saves the drafts of every note, without opening them.
* A note changed elsewhere meanwhile is never overwritten: the draft stays on the device and the conflict choice is offered the next time the note is opened.

**Why later.** It needs a small sync queue over all drafts rather than one saver per open editor, and overlaps with the offline and PWA work (Requirements: Mobile, PWA and offline): the service worker, background sync and quick notes written offline (requirement 34) should share it. "Full offline editing and sync of existing notes" stays out of scope; this only finishes saving edits already made.

## Notifications for tasks due today (2026-11-26)

**Today.** The in-app part is built (0.31.0; decisions.md, "The due dot: tasks only"). Open tasks overdue or due today put a dot on the menu button, a Due item in the menu that opens `is:open due<=` today, the count before the page title, a dot on the tab's icon, and a badge on the installed app's icon where the Badging API exists (not on Android). All of it shows only while Markling is open, or on the app's icon after it last ran: nothing reminds you when it is closed.

**Idea.** **Phone notifications (Web Push)**, which would also be the only way to mark the app's icon on Android:

* Once a day, at a set time (for example 08:00 in `TZ`), one notification: "3 tasks due today, 1 overdue", which opens that search.
* A task with a time (`[due: 2026-12-10 15:00]`) also gets its own notification at that time, or a set number of minutes before it.
* **How:**
  * The server already knows the tasks (the `tasks` table, indexed by `checked, due`). A timer in the server process checks it at the set time and each minute for timed tasks, and sends Web Push messages.
  * The VAPID keys and the browser subscriptions are kept under `/data`, like sessions.
  * Subscribing and unsubscribing needs a new `/api` route behind the session. That route table change is deliberate, and server.test.ts must be updated with it.
  * A task is notified once: what was sent is remembered by note path, line and due value, so a restart or a re-scan doesn't send it again.
  * Times follow `TZ` (README).

**Why later.** Web Push needs HTTPS, a service worker and the installed PWA (Requirements: 31), so it belongs with the offline and PWA work, tested on the NAS staging container. Requirements should get a new item when this is agreed in detail.

## More for recurring due dates (2026-12-02)

**Today.** Built in 0.40.0 (decisions.md, "Recurring due dates"): ticking a task with `[due: …]` and `[repeat: …]` in view mode or a widget adds its next occurrence on a new line under it.

**Still open:**

* **Ticked elsewhere** (in the editor, in another app, or on disk): no next occurrence is written, since Markling never rewrites files on its own while scanning. The index could notice a ticked repeating task with no open copy after it and offer "Create the next one" on that task in the search page and the widgets.
* **From completion:** `[repeat: every 2 weeks after done]`, counted from the day it was ticked rather than from the due date.
* **A small sign** for repeating tasks in task lists, besides the `repeat` attribute already shown.
* **Months after a short one:** a monthly task due on the 31st steps to the 28th in February, and from that line on to the 28th of each month: the written due date is all Markling knows. Ticking one late skips from the original date and keeps the 31st. An anchor (`[repeat: monthly on 31]`) could keep it, if missed.

## More for widgets (2026-11-27)

Ideas after the query and Tags widgets, agreed for later.

* **"This note" in queries:** for example `links:this` (notes linking here) or `in:this` (this note's own tasks). That makes widgets useful in templates, such as the daily journal note (Requirements: 25) listing the tasks due that day. Needs a design: how `this` is resolved, and what it means on the search page, where there is no note.
* **Insert a widget from the editor:** a button in the phone toolbar (Requirements: 33) that adds a ```` ```query ```` block with the cursor inside, since backticks are awkward to type on a phone.
* **Group tasks by note** in a query widget (`group=note`): the note's name as a heading, its tasks under it, for long Todo lists.


## More editor shortcuts (2026-11-27, updated 2026-11-30)

**Today.** Built in 0.14 (Requirements: 41; decisions.md, "Keyboard shortcuts"): Mod+B, Mod+I, Mod+E and Mod+Shift+X wrap or unwrap bold, italic, inline code and strikethrough; Mod+K makes a link; Mod+Enter and Escape are Done; Mod+S saves. They are listed in the Help dialog. `Mod` is Ctrl, or ⌘ on a Mac.

**Still open, each with its key problem:**

* **Highlight** (`==…==`), with `toggleWrap`. Mod+Shift+H is Firefox's History window; to check whether a page can take it, or pick another key.
* **Wikilink**, as the toolbar's button (`insertWikilink`). Mod+Shift+K is Firefox's web console, which a page probably cannot override; another key is needed.
* **Toggle the task** on the current line, as the toolbar's button (`toggleTask`). Mod+Enter, first thought of for this, is now Done.
* **Headings:** make the line a heading of level 1 to 3, or plain text again. Mod+1 to Mod+3 switch browser tabs on Windows and Linux and cannot be taken; Mod+Alt+1 to 3 (Google Docs) would avoid that, but Option combinations type characters on a Mac.
* **With nothing selected, wrap the word under the cursor** instead of inserting an empty pair, as some editors do. To decide whether it helps more than it surprises.
* **Show the shortcuts in the tooltips** of the editor's buttons on desktop (Done, Attach), besides the Help dialog.
* **A setting to turn off the single-key shortcuts** (`n`, `e`, `t`, `g …`), which WCAG 2.1.4 asks for. Only if Markling is ever shared: they are inert while typing.

**Why later.** Each needs a free key first. Notes are mostly written on the phone, where the formatting toolbar covers task, wikilink and tag.

## Check for known vulnerabilities in the dependency check (2026-11-27)

**When.** Once the app is mostly done, before it is relied on day to day.

**Today.** The daily dependency check (CLAUDE.md, "Keep dependencies up to date") only looks for newer versions: npm packages, the Bun image and the Debian base image. A known vulnerability in a version we still use, or in one of its indirect dependencies, would only be noticed by updating.

**Idea.** The same check also does a quick web search for known vulnerabilities (CVEs, security advisories) in the components used: Bun, Hono, markdown-it, CodeMirror and Lezer, SQLite as Bun bundles it, and the Debian base image. Anything found is fixed by updating, or written down with why it does not apply to Markling. The result goes into the log in dev-environment.md, as the version checks do. `bun audit`, which checks the installed packages against the npm advisory database, could cover the npm side.

**Then.** Add the step to CLAUDE.md's dependency rule.

## Table of contents while editing (2026-12-01)

* The table of contents (decisions.md, "Table of contents") is in view mode only. The editor could show the same dashes and list, from the headings in its syntax tree, jumping to their lines and following the cursor's section.

## Long caching for the app's hashed files (2026-12-02)

**Today.** Checked on the production image (0.37.0): the page and the bundled JS and CSS (`/chunk-<hash>.js`, `/chunk-<hash>.css`) are served by Bun with an `ETag` and no `Cache-Control`, so the browser keeps them but asks again on every load (`304 Not Modified`): about 4 to 6 small requests per page. Fonts have `max-age=604800` (7 days), `sw.js` and the manifest `no-cache`. The chunks are versioned by their names: each build changes the hash, and the page links to the current ones. The service worker (sw.ts) is network first for every app file, with its cache only when the network fails or is slow, so it does not save these requests either.

**Idea.**

* `Cache-Control: public, max-age=31536000, immutable` on `/chunk-*` files: their content never changes under the same name, so the browser skips the checks. The page stays `no-cache` (with its ETag), so a new release shows on the next load.
* Possibly, in the service worker, cache first for the hashed chunks (network first only for the page), for the same gain where it is installed.

**Why later.** The gain is small on the LAN (304s with no body), larger on a slow mobile connection. Bun serves the bundled files itself from the HTML import, without a way to add headers, so the `/chunk-*` paths need a wrapper around its handler: a change to the route table pinned in `src/server/server.test.ts`, to be decided deliberately (CLAUDE.md). It must work the same in development (where the server does not split chunks) and with both Compose and `docker run`.

## Undo in toasts (2026-12-02)

**Today.** Renaming, moving and deleting notes and attachments are confirmed in a toast (decisions.md, "Toasts for confirmations"), without a way back.

**Idea.** An Undo button in the toast, as Gmail and Drive have. For a rename or a move it is another rename, back to the old path (the links updated go back too). For a delete it needs the server to keep the file for a while: a trash folder in the data volume, emptied after some days, and a restore route.

**Why later.** A trash is a feature of its own (where it lives, which files the index ignores, how long they stay, how it is emptied), and a new API path. Undo for renames alone would be uneven.


## Rendered HTML blocks (2026-12-02)

**Today.** Raw HTML in notes is shown as text, never rendered (decisions.md, "Raw HTML in notes is not rendered"): a note can come from anywhere, and its markup could run scripts next to the session.

**Idea.** A fenced block whose HTML is rendered, for the little Markdown cannot do: `details`/`summary`, `kbd`, `sub`/`sup`, `u`, `abbr`, tables with `colspan`/`rowspan`.

* **Syntax:** ```` ```html render ```` rather than a language of its own (`render-html`): the language stays `html`, so the editor, GitHub and other editors still colour it as HTML, and the setting sits on the opening line as the widgets' do. A plain ```` ```html ```` block stays code.
* **Two ways to contain it:**
  * **Sanitized, in the page** (preferred for basic HTML): DOMPurify (a new dependency) with a short allowlist of tags; no scripts, event handlers, `iframe`, `form`, `object`, `svg` or `<style>`. The `style` attribute is dropped, or limited to a few properties (`color`, `background`, `text-align`): `position: fixed` could cover the app's controls, and fixed colours break the dark theme. It gets the app's font, theme and column for free. Relative `img src` and `a href` resolve to attachments and notes as Markdown links do.
  * **A sandboxed iframe** (`srcdoc`, `sandbox` without `allow-same-origin`): full HTML and CSS, even scripts, isolated from the session. But the frame must size itself through `postMessage`, the bundled font and the theme do not reach inside, and attachment images do not load (no session cookie from its opaque origin). More a mini-app block than basic HTML.
* **Around it:** search indexes the block's visible text, not its markup; `#words` inside are not tags, as in code; the editor shows the source, as for widgets; the offline view (offline-note-view.ts) renders it the same way.

**Why later.** Not needed now. It reverses a recorded decision, so Requirements and decisions.md need an entry saying what is allowed and why when it is built.
