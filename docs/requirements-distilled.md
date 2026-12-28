# Requirements, distilled

The specification as short rules, with the same numbers as the complete one, [requirements.md](requirements.md), which other docs and the code cite ("Requirements: 23"). Read that file's requirement only when a task needs its exact behaviour: wording of messages, limits, edge cases.

**Keeping the two in step.** A change of scope is written in requirements.md first, then its line here is added or changed, under the same number. Numbers are never reused or renumbered.

Helium Notes: a personal web app for notes kept as plain Markdown files, one user, one container image.

## Principles

1. Files are the source of truth; any index or cache is rebuilt from them.
2. Mobile first: Android (Chrome) tested first, iOS (Safari) just as well, desktop comfortable.
3. Fixed features, no plugins or scripting inside notes.
4. Small surface: one container, one data volume, one port.

## Functional requirements

### Storage

1. Notes are `.md` files in `notes/`, any depth; name = file name without `.md`, path includes folders. None of `# [ ] | < > : " ? *` in a new note's name, a new name or a new folder's (app, MCP, REST); notes and folders that have them stay and work. No folder or note differing only in case from one there (writes go to the existing spelling; a name taken in another case is refused; twins made elsewhere stay separate). Dot names and the `ignore` list (default `@eaDir`, `#recycle`) are skipped everywhere.
2. Attachments are any other file inside `notes/`, linked with relative Markdown links or by name (`![[…]]`, `[[file.ext]]`).
3. Changes made outside Helium Notes are detected and indexed.

### Viewing and editing

4. View mode by default; empty items at the end of a list not shown. Home (`/`) is `Home.md`, not renamed, moved or deleted from Helium Notes (its name opens a dialog with History only); a new instance's starts with the widgets, then a guide (the widgets fill as pages are created, tasks to try the app, Markdown habits, Help) to delete once read; recreated on request with the widgets only. Table of contents (every heading, a `#` title (the note's only `#`; several are all at the outer level) at the outer level and the rest one in, three levels besides it; dashes at the top right, beside the note's first line, from two headings besides the title, while one is below the first screen, in view mode and while editing; with a mouse and a margin of 15rem or more right of the column, pinnable there as an open list, per device). A footer under it, open or folded per device (cookie): labelled Changed (weekday, date, time, from the file's modification time), Folder (if any), Length (words), then the links (14); folded, only the change (no seconds) and folder, unlabelled. Prints cleanly: the note alone, light colours, folds opened, web addresses after link text, date and folder at the end, no controls.
5. Explicit Edit; the place in the note is kept both ways between view mode and the editor. Back in the browser while editing is Done (view mode), then the page before (at once for a new note with nothing typed); Forward opens the editor again.
6. Autosave after a pause and on hide/close; never overwrites a newer version: merged with it line by line from the version the edits started from (shown in place, toast), a conflict only where both changed the same lines (Keep mine there / Keep theirs there; the rest merged), or without that text or for a deleted note (keep mine / use the other). Changes made elsewhere are noticed and offered; shown by themselves when the page is idle and nothing is unsaved; while editing with unsaved changes, merged the same way. One tab or window at a time edits a note on a device (another: a toast, finish there first; HTTPS or localhost only). A note renamed or moved elsewhere while edited: the editor follows it (toast); view mode offers Open.
7. Unsaved changes survive a crash and are offered back; those of an existing note are also saved by themselves once the server is reachable (merged as in 6, toast; overlapping ones stay, a banner on any screen). A new note can be discarded while editing.
8. CommonMark + GFM, with: new lines kept as line breaks, `==highlight==`, code colouring in both modes (language names suggested after a fence), lists separated by a blank line stay separate, a Copy button on code blocks; a few HTML tags (`kbd`, `sub`, `sup`, `u`, `ins`, `s`, `del`, `small`, `abbr title`, `br` inline, closed in their paragraph; `details`/`summary` lines; comments, hidden but searchable), anything else shown as text and not coloured in the editor.
9. A well-known maintained editor component (CodeMirror 6). Find and replace (Ctrl+F while editing); column selection with Alt-drag on computers; rich text pasted becomes Markdown.
10. External links of any protocol are clickable.
11. Tasks are ticked in view mode. States `[ ]`, `[/]` in progress (counts as open), `[x]`, `[-]` cancelled (closed, not done), set in the editor. Ticking a task with a due date adds `[done: …]`; unticking removes it; typing `[x]` adds nothing.

### Links

12. Wikilinks `[[Name]]`, `[[Name|text]]`, with the folder when names clash; `![[file]]` embeds a file by name (`|alt`, `|300`); `![[Note]]` and `![[Note#Heading]]`, with no file of that name, alone on a line, show the note or section in place in view mode (read only, title linking to it, 3 levels deep, loops and inline ones as links, kept copy offline), and count as links; `[[file.ext]]` links a file by name; `[[Note#Heading]]` and `[[#Heading]]` link sections. Notes and files are suggested after `[[` and `![[`, written as their shortest link; a note's headings after `[[#` and `[[Note#`.
13. A link to a missing note is shown as such; opening it creates the note. New note: a name (date and time at first), a folder and a template; `Default.md` is the default. A template's line `{{folder: Log/{{date}}}}` (dates, weekday, time as `09.05`; never in the note, nor the empty lines around it) fills the folder in instead of the open note's, never over one typed or picked; also offline and in REST quick capture without `folder`, ignored for links and the journal (not suggested in Journal, which says its folder is set in Settings). Templates are managed on `/settings/templates` and edited in the note editor (renamed or deleted from the name in the top bar); Default and Journal always listed, never renamed or deleted, with Reset to built-in (enforced by the server).
14. Backlinks under each note, with the linking line, in its footer under "Linked from" (count, Search: `links-to:`); "Links to" (count, Search: `linked-from:`) shows the targets as chips, up to eight.
15. Renaming or moving a note updates the links to it everywhere (Rename and Cancel, in the note's, an attachment's and a template's dialog, enabled only once the name or folder is changed), and its own relative links and by-name links; renaming or moving a file updates links to it. Rename, move and delete from the note's name, in view mode or while editing (saved first; renaming keeps the editor open at the new address, deleting goes Home, to the bin with Undo, 47); moving offers its own attachments (ticked), deleting offers them (unticked). Empty folders left behind are removed.

### Hashtags

16. `#tags` anywhere outside code; links to their search in view mode; suggested after `#` while editing, most used first.
17. A tag's page is its search (`/search?q=%23tag`), nested tags included.
18. Default tags are written in templates (`Default.md` for every new note).

### Attributes

19. `[name: value]`: belongs to its list item, otherwise to the note; shown as `name: value`, linking to its search.
20. Attributes are indexed and searchable.
21. Special attributes:
    * `due` sets a due date; suggestions in the editor (Today, Tomorrow, working days, In a week, In a month, Pick a date…), coloured by how soon outside the editor.
    * `repeat` (`daily`… `every N …`, `weekdays`, days of the week; suggestions, a toolbar button and a Custom… dialog; on touch screens a tap anywhere on `[due: …]` or `[repeat: …]` opens them): ticking keeps the task and adds the next one under it.
    * `location` (`lat, lon`, five decimals): the phone toolbar's pin writes the device's position (HTTPS only); in view mode it opens a map (Google Maps, or `maps` in settings).
    * Open tasks overdue or due today: a dot on the menu button and favicon, a Due item in the menu, the count in the title and the app badge. Tasks only, never a note's own due date; on the device's date.
    * Daily Web Push notification of tasks due at `notifications.time` (server's `TZ`), and a reminder per open task with a due time, `notifications.remind` minutes before (0 default, `off`), opening its note at the task; all in Settings → Notifications (the time, the reminders' minutes, this device's switch, Send now); subscriptions end with the session.

### Search

22. Full-text search over contents, names, tags, attributes and attachment names. With the box empty, searches to try under "Try", folding per device (cookie), open at first.
23. One query syntax for the search box and widgets: words, phrases, `#tag`, `#a,b`, attributes and comparisons, `is:` (task, open, done, doing, cancelled, note, tagged, broken, unresolved), `near:`, `folder:`, `changed:` (when a note last changed), `links-to:`/`linked-from:` (a note by name or path, or an attachment; `this` in widgets), `-` to exclude, `OR` (binding tighter than the space) and parentheses. Terms suggested while typing a search (search box and Widget dialog): the syntax's and the notes' tags, folders, attributes and values; Ctrl+Space anywhere.
24. Engine: SQLite FTS5, inside the container.

### Journal

25. Today opens today's entry in the editor, from `Journal.md` (the entry's day in its dates). Off unless `journal.folder` is set. A new entry is saved with its template as soon as it opens; Discard deletes it.
26. Entries are ordinary notes, one per day, named by date in the journal folder; while the journal is on they cannot be renamed or moved (app, MCP, REST; 403 `journal_entry`), only deleted; previous/next links skip missing days; `/calendar` shows one month on a phone, 2 columns on a tablet, 3 on a desktop, in 2 rows when they fit without scrolling, else 1; the current month last. They come after the other notes in relevance-ordered search results (page, widgets, MCP, REST) and in `[[` suggestions, silently (an exact name still first; sorts asked for unchanged).

### Widgets

27. Fenced blocks rendered in view mode: `query` (any search; settings for title, limit, group, sort, where rows open, whether rows say when they changed, tasks grouped by note, `columns=1…6` on a computer, fewer where they do not fit (2 without it; tags: as many as fit); tasks tickable, staying a few seconds after ticking; its own note left out), Todo (`is:open`), `tags` (counts, nested by short name side by side under their parent, include/exclude, title linking to their search, columns of even height on a computer). No frame; title only when set, one heading level below. Drawn at once from their last results on the device. One description of the settings feeds the parser, Help, editor suggestions (never on a bare fence) and the Widget dialog with a live preview (What and How it looks, only the settings useful for what it shows, Try presets, fixed title row and actions, Settings/Preview panes on phones); Fix… on a widget with an error.
28. Widgets are fixed, built-in features with parameters, not scripts.

### Attachments

29. Attach by paste, drop or picker (camera on phones): saved in `Attachments/` next to the note (an existing `attachments` in any case is used), numbered when the name is taken, a relative link inserted; nameless files get `img-`/`file-` date names. Dropped or picked `.md` files are offered as new notes ("New note from file": numbered when taken, file's date kept; in the editor Create and link, or Insert here). Dropped ZIP files offer Import (or Attach while editing).
30. Attachment manager: every non-note file, its users, unused and missing files; rename (the extension fixed beside the name, changed only once tapped), move, delete (to the bin, with Undo) with links updated. The menu shows the number of missing files; unused files are not flagged.

### Mobile, PWA and offline

31. Installable PWA.
32. Mobile layout first: bottom navigation, 44px targets, no hover-only interactions, keyboard and safe areas handled. Phone dialogs: confirmations as bottom sheets, Help, Widget and Icon full screen, short forms centred. Every titled dialog but confirmations has × beside its title, and no Close button.
33. Phone toolbar above the keyboard, one scrolling row in a fixed order (task, wikilink (the Link dialog, 64), tag, due, attachment, location, heading, undo, then the rest, Repeat after Find); computers get every button as a second row of the top bar. Undo/Redo dimmed when there is nothing to do. Help (the dialog at Writing) ends the phone toolbar; on computers it is beside Done. An Icon button (51) before it; a last Widget button opens the Widget dialog on the widget the cursor is in, else writes an empty `query` block and opens it on that (cancelling removes the block). Alt+↑/↓ on computers (no toolbar buttons since 0.104.0, their place given to Icon): the list item with its sub-items past its sibling, same level and list, numbered lists renumbered (also after deleting items, from the list's first number; a list split by an empty line numbers its lower part from 1, joined again it runs on; only lists in sequence); in a table the row, elsewhere the line. New items written with `*`. Tables: on computers a Table button, and in a table the blocks group becomes the table controls (rows, columns, align, Tidy, inline code; Heading dimmed); only Tidy pads cells. Everywhere in a table: Tab/Shift+Tab (phone: Indent/Outdent) cell to cell, Tab in the last adds a row; Enter adds a row (an empty last row leaves); Alt+↑/↓ move body rows. No table controls on phones.
34. Offline: every note is kept on the device and synced (at an online start at most every 2 min, at once back online; changed ones fetched), drawn at once from its copy online too. Those kept notes can be edited offline too (Edit on the kept copy; saved once back, merged as in 6, also after leaving: 7; the editor kept once the app ran online with its service worker), and their checklists changed (49). New notes too: New note offline (folders, templates and taken names as last listed, the template filled on the device) and links to missing notes (default or journal template), created once back, under a numbered name if taken meanwhile (banner: Save mine under a new name / Discard mine; left ones, a banner); never Home; templates asked for again when back online (and every 5 min, and after editing one). Renaming and deleting need the server; attaching is refused offline (button faint, a toast says why; pasted or dropped files too). Suggestions degrade: links from the notes and files last listed (and created offline), headings from kept copies, no tags. Offline, Home, Search, New note and Today stay (bottom bar on phones, top bar on computers; no menu); Today offline: today by the device's date in the journal folder kept on the device, its kept copy in the editor or a new entry from the journal template, kept at once. Search offline lists every note on the device by name (created offline first), filtered as you type by name containing the text (case ignored); no Others list on an offline note; other pages "Cannot connect" (Try again, how many notes are kept, a link to Search). Quick notes gone (0.121.0; waiting ones become notes created offline).
35. Android share target: whatever is shared becomes a new note (files attached); offline, text becomes a note created on the device, opened in the editor (files not kept). Saved at once only in the installed app; in a browser tab (any website can send one) shown first, to save or discard.

### Authentication

36. One user, one password (and two-factor login when turned on, 58).
37. Session cookie; failed logins rate-limited per client address (`X-Forwarded-For` only from `HELIUM_TRUSTED_PROXIES`). Only an argon2id hash is stored. First run: a setup code in the log. `helium-notes reset-password` ends every session and shared folder. Requests possible without a session are held to 64 KB. `noindex` everywhere, login page and demo included. Nothing from the data folder is served without a session, except the custom icon. Sessions expire after 30 days unused.
38. Several devices logged in at once, each its own session, stored in the data volume.
39. Account page: devices (end one or all others; which get notifications), password (changing it ends other sessions), agent access tokens (requirement 42), Data → Storage, a page of its own (`/settings/storage`, not in the menu; also linked from Settings' History and bin), with the total (space used, history and bin apart; ZIP download without index and `.auth/` (a restored copy sets a new password), with history and bin when ticked (unticked on opening, not kept; `-full`/`-history`/`-bin` names; ZIP64 only when needed); Import notes from a ZIP file (1 GB) with a question per conflicting file (a kept note's imported text to the bin unless its history holds it); a Helium Notes download gives its notes and templates, and its history and bin merged (asked, both ticked; versions added or numbered, never replaced; bin entries whole, past `bin.keep-days` skipped; the note here kept as Already there when no longer the latest); ZIP times kept, files owned by the server's user). An ended session wipes everything kept on that device. Optional soft storage limit, `storage.limit` (`20 GB`; off by default), in config.yaml only (not in Settings, refused by `PATCH /api/config`): a new file (attach, share, REST upload) that would take the whole data folder past it is refused (507, used and limit shown); notes saved, versioned, binned and imported past it. Shown when set on the Storage page (a read-only row below the total, % used), with an alert at the top while at or past it.

### Help

40. Help dialog in the menu: short references (writing, search, widgets, placeholders, shortcuts); the README is the full reference. Every dialog closes on a tap outside.
41. Keyboard shortcuts: single keys away from fields (`/`, `?`, `n`, `e`, `t`, `g h|j|s`), Ctrl+K search; in the editor Ctrl+Enter/Escape, Ctrl+S, Ctrl+B/I/E, Ctrl+Shift+X, Ctrl+K, Ctrl+F/G; in tables Tab/Shift+Tab, Enter, Alt+↑/↓. None replaces a browser or system shortcut, except Ctrl+F and Ctrl+G while editing.

### Agent access (built)

42. MCP server at `/api/mcp`, opt-in (`mcp.enabled`, or its Settings switch; making a token and allowing an app ask for the password; turning it off there asks for confirmation and revokes its tokens and apps, a both-interface token keeping the other): search, read, list, tags, create, edit with the version, append to the journal, rename, delete to the bin (47); no attachment changes. Bearer tokens (made by hand, or through OAuth: a consent page with the password, MCP only, renewing, revocable), hashed, per interface, revocable; cookies never work there; `reset-password` revokes them. While diagrams (46) are on, the instructions and the write tools say it can draw Mermaid diagrams with Font Awesome Free icons (`fa:fa-car`), and writes answer `warnings`.

### REST API (built)

43. `/api/v1`, opt-in (`rest.enabled`, or its Settings switch; off there, its tokens revoked), same tokens: CRUD for notes and files, search, tags, backlinks, quick capture, append. `If-Match` for changes, never overwriting; documented in `docs/api.md`; `v1` only grows. Built (0.75.0).

### Frontmatter (built)

44. YAML frontmatter at the very top (`---`, a mapping, errors allowed, `---` or `...`) is data only: its simple values shown at the top as one wrapping block of attribute and tag pills, the rest hidden; keys are note attributes (spaces as `-`, values as written), `tags`/`tag` its hashtags; other values hidden but searchable; values never parsed as Markdown; no key changes behaviour (special attributes keep theirs); never written by Helium Notes; anything else stays Markdown. Built (0.78.0; one block, no fold, 0.78.1).

### Closed tasks last (withdrawn)

45. Withdrawn (0.93.0): `[tasks: done last]` is an attribute like any other, changing nothing; replaced by checklists (49).

### Diagrams (built)

46. ```` ```mermaid ```` blocks drawn as Mermaid diagrams in view mode, opt-in (`mermaid.enabled`, or its Settings switch; off, code blocks; the files the same): app colours by theme, the one font, shrunk to the column, never enlarged, opening full screen (50); Font Awesome Free icons written as in the text (`icon:car`, `icon:bell/outline`, 51) or Mermaid's (`fa:fa-car`, `fab:`, `far:`), in labels and icon shapes; unreadable or offline, the code with Mermaid's message; labels keep a few formatting tags (others shown as written) and icons, no styles, scripts or loads from a diagram, its settings unable to change labels, theme or font; source coloured in the editor. Through MCP, instructions say how, and writes answer `warnings` (fence line, message; unknown icons too), saving anyway. Built (0.82.0; icons 0.82.1).

### History and the bin (built)

47. Versions of notes and a bin, recording only what Helium Notes does (outside changes not watched; the file on disk kept first as `outside` when it differs from the latest version, as `existing`, "Already there", when there is none). Plain files `/data/history/<path>.md/<UTC time>_<source>.md`, matched by path, moved with renames in Helium Notes. A save within 10 min from the same source replaces the latest version; leaving the editor, rename, delete, restore, import, conflict, outside change or another source starts one; agents never merged with the user. Thinned (all for a day, hourly a week, daily a month, weekly to 1 year), then deleted; a live note's latest kept; rules stated on the history and Settings pages; no size cap. History from the name dialog (Home's has History only): view (fenced blocks as written, fences included), diff since the version to the note now (reversible to what restoring would change), Older/Newer (← →), the latest opening the note itself when it is the note now, Restore (a new version), Delete this version. Bin (`/data/bin/<time>_<source>/notes/…` and `…/files/…`, menu, no count): deleted notes' histories and attachments (attachments: bin only, no history), plus histories with no note ("Removed outside Helium Notes"); 30 days; Delete forever. Restore clash: same content does nothing, else Keep both (numbered, links rewritten in the restored note) or Replace (current to the bin), neither preselected; warning when by-name links change. Delete toast has Undo; a link to a binned note offers Restore; Discard skips the bin; MCP gets delete, to the bin. `history.interval`, `history.max-age`, `bin.keep-days`. No template history yet; in the ZIP download when ticked, merged from a Helium Notes download's on import (39).

### Math and calculations (built)

48. Math, opt-in (`math.enabled`, or its Settings switch; off, shown as written; the files the same): LaTeX formulas `$…$` (a `$` before a non-space, closed by the next `$`, after a non-space, not before a digit, same line, else text; `\$` a dollar), `$$ … $$` lines and ```` ```math ```` typeset as MathML (the one font, symbols from the device's math font; no links, styles, scripts; macros per note; unreadable, as written with the reason); ```` ```calc ```` lines evaluated in order (mathjs syntax, units, `%`, variables and functions through the note, `#` comments, `precision=2`), each typeset with its result, errors per line; `` `=expr` `` inline values; numeric attributes as variables. Results never written. Editor colours both. MCP: instructions, and `warnings` for formulas Temml cannot read and calc lines that do not parse, saving anyway. Built (0.90.0).

### Lists (built)

49. **Checklists** (`[list: checklist]`), used in view mode without the editor: an ordinary bulleted list, marked in the heading above it or alone on a line above it (not shown, nor in the heading's text; other `[list: …]` values, and the marker in quotes, items, code or beside text, are plain attributes). Covers the bulleted lists right after it, blank lines and marker changes included; none: an empty checklist. Items are Markdown, with their sub-items and further lines, tasks only with a due date (nested boxes too), then in full: Todo, Due counts, notifications, `[done: …]` and the next occurrence on ticking (0.147.0; Untick all leaves past occurrences ticked) (words, tags and links are the note's); `has:list` finds the notes. Open items, then the add field, then ticked items, struck, each as written; only the box ticks (a tick moves at once; a nested box ticks in place); a tap on the text edits its first line in place (Enter or leaving saves, Escape cancels; links open); × removes with what is nested (Undo), the field adds after the last item (focus kept; an item there already unticked); Remove ticked (Undo) and Untick all (nested boxes too) as small text at the end of the ticked items (in the fold); reorder within a group by long press and drag (touch), drag (mouse) or Alt+↑/↓, moving the lines in the file (not with `by name`); options after a comma: `show done`, `hide done` (else folded from five), `by name`, `no adding`; an unknown one is said above the list. Editor: Checklist button (marks, unmarks, starts one), suggestions in the marker. Each change shown at once, saved alone on the file as it is (no version; a gone item changes nothing), in order, one history version per run; a dot on Edit until saved, then a tick for a moment (0.137.4); Remove ticked and Untick all only the items shown. Offline (kept notes) too: changes kept on the device and sent later (back online, every 30 s), the note drawn with them, "N changes waiting to be sent"; what could not be made, or was refused, in a banner on any screen until OK; logging out with changes waiting asks. Each change can be made twice to no effect (an id remembered a week by the server; changes say what the list becomes; the checklist named by its marker's line too). Read only in the kept copy drawn while the server is asked and in embedded notes; as written in the history. Rows, the add field and the done count clear the table of contents' rail. MCP `edit_list`. Built (0.93.0 as a fenced block; editing 0.102.0; offline 0.118.0; a marked list 0.146.0).

### Zooming images and diagrams (built)

50. View mode: images and diagrams shrunk to the column, never enlarged, an image never above 100% of its own size even with a larger width written (`|400`; SVG excepted), nor taller than 75% of the window; a tap opens one full screen, fitted: drag pans, pinch and the wheel zoom at the point, double tap switches fitted/100%, up to 400%; × closes (Escape too), − % + along the bottom; keys + − 0 1 and arrows. A Zoom button in the corner while shrunk. Images in links follow the link. Built (0.101.0).

### Icons (built)

51. Font Awesome Free icons in a note's text: `icon:car` (solid, else brands), `icon:bell/outline` (regular), Font Awesome's names as they are, Helium Notes' own prefix. In paragraphs, headings, tasks, tables, quotes, link text; not in words, paths, addresses, code, names, tags or attribute values; `icon\:car` is text. Drawn in view mode and history, one line high, in the text's colour; no text added (anchors, table of contents, word count, search, task text). Unknown names, or offline before the set was first loaded, shown as written, underlined, reason on hover. Editor: `icon:` coloured; suggestions after `icon:` with each icon drawn, by name, word of the name, or Font Awesome's search terms and old names; `/outline` after each icon that has it, only those after `/`; in ```` ```mermaid ```` blocks too, not other code. Icon dialog from the toolbar: every icon with its name, search, category (Font Awesome's, plus Brands), Outline switch, Recent first (cookie); a tap writes `icon:name` at the cursor (spaces as needed) and closes; full screen on phones, no focus in the search there. MCP: instructions, `warnings` for unknown icons (line), saving anyway. Built (0.103.0; dialog 0.104.0).

### Security events in the log (built)

52. The server's log names, with the device and client address: wrong passwords and setup codes (and when further attempts are held back), also where the password is asked again; logins, logouts, devices ended, password changes; tokens made, revoked or refused (unknown, expired, other interface), apps disconnected, MCP/REST turned on or off; everything deleted for good (bin entries by hand or expired, orphan histories, a history version, versions thinned (by note), a discarded new note, a template); ZIP downloads and imports; shared folders (55): invitations made and accepted, shares ended, keys or invitations refused, deletions held and allowed. Requests of 2 s or more, and the server held up as long (`Slow:`, 0.142.0). Never a secret or a note's text. Built (0.106.0). One line per entry, of limited length, whatever a request holds.

### Appearance (built)

53. Built-in palettes, Slate (default), Grey and Paper, each light and dark (the theme stays per device, in the menu): `appearance.palette` in config.yaml or Settings → Appearance, the same on every device, applied at the next page elsewhere, the last one seen kept per device (cookie) for the first paint. Due, danger, code and highlight colours keep their meaning; text 4.5:1 or more (palettes.test.ts). Font Argon (default) or Neon, both Monaspace (same metrics and features), Fantasque (Sans Mono, ×1.06, looped k) or Maple (Mono), symbols they lack from Argon at their width; global like the palette (`appearance.font`, `helium-font` cookie); only the font in use downloaded and kept offline. Text size Small, Normal, Large per device (cookie, Settings → Appearance), the whole interface, touch targets unchanged; iOS fields and editor keep 16px at Small. Built (0.108.0; fonts 0.109.0, Fantasque and Maple 0.128.0).

### Language and formats (built: English, French, German, Italian, Spanish)

54. `appearance.dates` (`iso` default, `2026-12-17 15:04`; `local`) and `appearance.numbers` (`plain` default, `12345.6`; `local`) in config.yaml or Settings → Appearance, global (cookies for the first page): every date, number and size the interface shows (shared/format.ts); never what is written in notes, searches, calc results, file names, logs, MCP/REST; time zones unchanged. The interface in a language (`appearance.language`, a tag such as `it`, `en-GB`, Settings → Appearance; English default and fallback, French, German, Italian, Spanish); syntax, special names, config keys, logs, MCP/REST, shortcuts, docs, syntax checkers' messages and device names always English; counts with zero/one/several wording, placeholders, the language's plural forms. Formats built (0.110.0), language (0.111.0), Italian (0.112.0), French (0.115.0), Spanish (0.116.0), German (0.117.0).

### Shared folders (built)

55. A folder shared with another Helium Notes on another machine (same server: a mounted folder, lighter, technical 7): both sides equal, holding and changing the same notes, files and subfolders; never history, bin, templates, settings or tokens (each side's own; the other side's changes are versions named `<name> (sharing)`, its deletions go to this side's bin). Names may differ per side (a share id; paths below the folder the same; by-name and relative links work, links spelling the folder's own path do not). Opt-in (`sharing.enabled`, Settings → Sharing); `instance.name` names this Helium Notes to the other side (empty: its address). Shares page `/settings/shares`: Share a folder… (folder, password) gives an invitation (`helium-share:…`: address, share id, secret; once, 24 h; listed as waiting, Cancel), also as a QR code; Accept an invitation… takes it pasted or scanned (Scan a QR code: live camera over HTTPS, else a photo), previews it (name, address, folder, counts, size), then a folder here (new, or with notes: merged) and the password; nothing to confirm on the inviting side; a folder already shared (or invited), inside or around one refused, said in the dialog as it is typed and left out of the suggestions; own invitations refused. The accepting side runs the syncs (every minute, a few seconds after a change there, when the other side asks after a change); only it needs to reach the other. Each path against the last sync's record: one side changed, copied (deletes to the bin); renames in Helium Notes made as renames there, links rewritten; both changed, notes merged by lines (6), overlapping lines from the side changed last and the other's whole text as a conflict copy `Plan (conflict, Anna, 2026-12-21).md` on both; files the newer, the other a conflict copy; changed vs deleted, the change comes back; never overwritten unseen; shared folders never removed when empty, and suggested in New note and moving a note even while empty (online). Held: 10 or more deletions and over a quarter of the folder, until Allow deletions (either side); incoming files count against `storage.limit`; a folder gone stops the syncs. Rows: other side, last sync, badge (deletions waiting, not syncing, ended), Sync now (or a request to the other side), Stop sharing (either side; folders stay; the other side shows Ended, Remove). `/api/share/v1` with a per-share key reaching only its folder (never a session or token), refused on both sides once the share is ended; `reset-password` ends every share, a password change none; symbolic links out of the folder not followed for the other side; password asked to invite and accept; refusals rate-limited; logged (52); keys in `.auth/sharing.db`, out of the ZIP. One other side per folder for now (records kept per link). Built (0.125.0).

### A public demo (built)

56. `demo.enabled` (config.yaml only, read at startup), or `HELIUM_DEMO=true`, which writes it into config.yaml at startup with the samples' settings not set there (journal `Journal`, diagrams, math): only on an empty data folder, filled with the samples (embedded) and marked `/data/.demo`, or one so marked (filled again when its notes are gone); any other folder stays as it is, the demo off, the log saying why. Visitors logged in without a password (a session each, a day unused); off, 403 `demo`: login, logout, password, Account and Storage pages (download, import; a dropped ZIP not imported, attached in the editor), MCP, OAuth and REST, shared folders, notifications, `PATCH /api/config`; settings for every visitor shown read only (device ones kept), Notifications, Agents and Sharing groups hidden; no manifest or service worker (not installable); 50 MB storage limit unless set; a banner on every screen. Reset every 30 minutes, fixed (notes, templates, history, bin emptied, samples written again, their dates always moved so "today" in them is the current day; sessions and settings kept); also by deleting the notes and restarting. Built (0.126.0).

### QR codes in notes (built)

57. ```` ```qr ```` blocks drawn in view mode as a QR code of their text as written (always on; other apps show code): black on white in every theme, at the left, 15rem (larger when dense, never wider than the column), full screen on a tap (50); the text under it with Copy (an `http(s)` address alone a link), hidden with `text=no`; `caption="…"`; no other settings. Empty, over 2331 bytes or another setting: stays code, with the reason; code too in history and offline before the drawing code was ever loaded. `qr` suggested after a fence. MCP: instructions, and `warnings`, saving anyway. Built (0.132.0).

### Two-factor login (built)

58. Optional TOTP login, off by default. Turned on from Account → Login (the password, then the key as QR code, text and `otpauth://` link, then a first code; a clock that is off is said; the dialog resumes after a page reload, ten minutes). Login: password, then a code, asked only once the password is right. Where the password is asked again (tokens, OAuth, shared folders' invitations), a code instead; changing the password asks for both; new recovery codes and turning off, a code. A code works once (one step either side accepted). Ten recovery codes, single use, valid wherever a code is; shown once, how many left on the Account page (a warning at 3), a new set replaces the old. Wrong codes count in the login rate limits; the right password alone never clears failures. Emergency: `helium-notes disable-2fa` (`reset-password` turns it off too). `.auth/totp`, not in the ZIP; unreadable: no login, never the password alone. Logged (52), never a code. Not in a demo (56). Built (0.137.0).
59. Finding a setting on the Settings and Account pages: a button in the top bar turns the title into a focused field; only matching rows stay (still working), then the other page's as links opening it at the setting, highlighted. By name, explanation, choices, group and synonyms, in the interface's language, no case or accents. ×, Escape and Back close it, scrolled where it was; Ctrl+F opens it. Search and `/` stay the notes'. Built (0.138.0).
60. The server updated under an open page: noticed at the page's next request, a banner on any screen names the new version, with Refresh and Later (hidden until a reload or another version); never refreshed by itself; while editing, it waits until Done. Built (0.139.0).
61. Links to a search: `[[?query]]`, `[[?query|text]]`, the query as in the search box, opening the search page; a magnifier before it; also in tables; `links-to:this` is its note. Not a link to a note (never missing, no backlink, not renamed); its tags are not the note's. The search box's suggestions after `[[?`. Built (0.141.0).
62. A tap shows its page at once, not waiting for the server (a note from its kept copy); a thin line at the top of the screen while a note or the app's start takes over 0.25 s. Built (0.142.0).
63. Items pasted into a list join it: its marker, numbers, indentation, quoting and task boxes (their own kept), never doubled; above, under or in place of the item by where the cursor is; sub-items stay nested. As it is in the middle of a text, in code or away from a list. Built (0.143.0).
64. Link dialog, from the toolbar's note link button: find a note, file (All, Notes, Files) or search, or name a new note; write a link or show it in place (Embed, Show it), with section, text, and the Markdown shown. Best match chosen when something is typed (Enter writes it); a tap only chooses, Insert writes. Starts from the selected text, or the link the cursor is in (Update). A note embedded goes on a line of its own, not in tables or blocks. "List the results in the note, as a widget…" hands a search to the Widget dialog. Typing `[[` as before. Built (0.144.0).
65. Web link dialog (toolbar, Ctrl+K): Address (completed with `https://`, `http://` on the local network, `mailto:`; encoded; refused when no address) and Text, the Markdown shown; `<address>` without a text. Starts from the selection, or the link the cursor is in (Update, Remove link). Built (0.145.0).

## Technical requirements

### Packaging and deployment

1. One container image, run with Docker Compose or plain `docker run`, both supported and documented.
2. AMD64 by default, ARM64 on request, either built on either host without emulation.
3. One data volume `/data` holding all application data, and one HTTP port; HTTPS from a reverse proxy.
4. Configuration: environment variables and `/data/config.yaml` (created commented out). The Settings page edits the file's options in place (all but `storage.limit` and `demo.enabled`, file only) (keeping comments, refusing when the file changed since, never writing invalid YAML), as rows in groups, each change saved at once ("Saving…", then "Saved" by the label). The MCP and REST rows give their address.
5. Runs as a non-root user with configurable `PUID`/`PGID`.
6. Multi-stage Dockerfile, small image.
7. Shared notes: one host folder mounted in each person's container (`/data/notes/Shared`); moves across mounts work. History and bin per instance: a shared note's history is incomplete (others' changes are `outside` versions; their deletes are orphans here). Recommended on one server (lighter); shared folders between instances (55) for different machines.

### Data folder

`/data`: `notes/` (with `Home.md`, the journal folder, `Attachments/` folders), `templates/` (`Default.md`, `Journal.md`), `config.yaml`, optional `icon.svg`/`icon.png`, `.demo` (a demo's folder, 56), `.auth/` (password, two-factor key and recovery codes, sessions, push keys, shared folders' keys and records: not rebuildable), `.index.db` (rebuildable); `history/` and `bin/` once 47 is built (not rebuildable).

### Stack

7. Bun + Hono, TypeScript.
8. SQLite FTS5.
9. CodeMirror 6, loaded only for editing.
10. markdown-it.
11. One bundled font at a time, Monaspace Argon by default (or Neon, Fantasque, Maple, chosen in Settings, 53), never from a CDN; in typeset math (48) only, symbols it lacks from the device's math font.

### Development

12. Only Docker and git on the host; everything runs in containers.
13. Daily testing over plain HTTP on the LAN, phones included.
14. HTTPS features tested on a staging container.
15. The development environment should not be open to the internet.
16. User data is never committed.

## Out of scope

Multiple users in one instance (for now); custom CSS or themes of the user's own (built-in palettes only, 53); plugins or scripting; the user's own Widget dialog presets (for now); real-time collaboration.
