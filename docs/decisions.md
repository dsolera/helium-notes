# Design decisions

Choices that are not obvious from the code, with the reasons behind them. Add an entry when a decision is made; update it rather than deleting it when the decision changes.

**This is the complete record.** For everyday work read [decisions-distilled.md](decisions-distilled.md), the same decisions as short rules; come here only when a task needs an entry's details (the reasons, alternatives, measurements or exact edge cases). Every entry added or changed here is also summarised there, under its title.

## Font: Monaspace Argon everywhere, with ligatures and texture healing (2026-11-30)

**Decision.** The whole interface uses one monospace font, [Monaspace Argon](https://github.com/githubnext/monaspace) (v1.400): rendered notes, the editor, menus, forms and buttons. It replaces IBM Plex Mono (the entry below, kept for its reasons and for how fonts are bundled, which still apply). Its texture healing and all its coding ligatures are on, in both modes.

**Why Argon.**

* The humanist member of GitHub Next's Monaspace superfamily: warmer than its siblings (Neon, the neo-grotesque one, reads like a coding font, as JetBrains Mono did), closer to Plex in spirit.
* **Texture healing** (OpenType `calt`): a narrow letter next to a wide one lends it room (`m` widens beside `i`), so text has the even colour of a proportional font while every character keeps its cell. Lines break exactly where they would without it, so the editor and view mode stay identical.
* Coverage since 1.4: Latin (over 200 languages), Cyrillic (with Bulgarian and Serbian forms, `cv12`/`cv13`, not turned on), Greek, Vietnamese and IPA. The same scripts as Plex, plus Vietnamese and IPA. CJK, Arabic, Hebrew and emoji come from the system's fonts, as before.
* SIL Open Font License 1.1, with "Monaspace" and its subfamily names reserved.

**Ligatures and features.** `font-feature-settings` on the root (styles.css), inherited everywhere, the editor and form controls included: `calt` (texture healing), `liga` and the stylistic sets `ss01`–`ss10` (all of Monaspace's coding ligatures: `->` →, `>=` ≥, `!=` ≠, `|>` ▷…). A ligature takes the cells of the characters it joins, so the grid and the line breaks hold, and the editor still shows (and the caret still moves through) every character. The same settings in both modes mean a note looks the same while edited and when rendered. `letter-spacing` must stay unset on text: it turns ligatures off.

**Metrics.** A character is 0.62em wide (Plex: 0.6em), so the 120-character column is about 3% wider; capitals are 0.73em tall (Plex: 0.75em).

**How it is bundled.** As Plex was (see below): four static WOFF2 files, Regular, Italic, SemiBold and SemiBoldItalic (about 200 KB each: about 6,000 glyphs per style), unmodified, from `fonts/Web Fonts/Static Web Fonts/Monaspace Argon/` of the repository at tag `v1.400`, each checked against its git hash in that tag; the licence is `OFL.txt`. Only the styles a page uses are downloaded (most pages: Regular). The variable font (one 540 KB file) was not chosen: every page would load all of it, italics come from a slant axis that needs mapping by hand, and any weight or width would be possible, leaving the 400/600 rule and the column to CSS alone. To update, replace the four files with those of a newer tag. Do not subset or modify them: the names are reserved.

## Font: IBM Plex Mono everywhere (2026-11-25)

*Replaced by Monaspace Argon (above) on 2026-11-30. The bundling and weights below still apply, with the files named `MonaspaceArgon-*.woff2`.*

**Decision.** The whole interface uses one monospace font, [IBM Plex Mono](https://github.com/IBM/plex): rendered notes, the editor, menus, forms and buttons. No second font is used anywhere.

**Why monospace.** A note must look the same while it is edited and once it is rendered: same characters, same widths, same line breaks. That is only possible if the editor and the rendered view share one font, and an editor for Markdown source reads best in a monospace font. Using the same font for menus and tools keeps the interface consistent.

**Why IBM Plex Mono.**

* Readable and open: wide, clearly distinguished letter shapes (`0`/`O`, `1`/`l`/`I`), comfortable for prose and not only for code.
* Proper italics and several weights, so emphasis and headings look the same in the editor and in view mode (see the weights below).
* Latin with accents, Cyrillic and more.
* SIL Open Font License 1.1: free to bundle with Markling, no usage restrictions beyond the licence.

**Why not iA Writer Mono.** It was the first choice: it is IBM Plex Mono tuned by iA for writing Markdown, and SilverBullet bundles it (as "iA-Mono", the `iAWriterMonoS` files). Its licence (OFL) would allow bundling, but iA's [usage guidelines](https://github.com/iaolo/iA-Fonts) ask text editors not to bundle the iA Writer fonts or use them as their default typeface, and point to IBM Plex instead. Using them in other editors is only welcome as fonts installed by the user for personal use, not distributed with the editor. Markling is an editor distributed as an image anyone can run, so it uses Plex Mono.

If wanted later, Markling could prefer a locally installed "iA Writer Mono" and fall back to the bundled Plex Mono. That respects iA's personal-use rule, but is not implemented.

**Alternatives considered.** JetBrains Mono (crisp, but clearly a coding font, narrower and more technical for prose); Commit Mono (neutral and modern, but a smaller project with fewer styles).

**How it is bundled.**

* The font files are in [src/client/fonts/](../src/client/fonts/), with the licence in `OFL.txt`. They come unmodified from the `fonts/complete/woff2/` folder of IBM's npm package `@ibm/plex-mono` (version 2.5.0). To update them, replace the files with those of a newer release.
* Four styles are bundled, about 50 KB each: Regular and SemiBold, each with its italic (see the next entry).
* The files are served by Markling itself at `/fonts/<file>.woff2` ([src/server/fonts.ts](../src/server/fonts.ts)), embedded in the compiled executable. Any other path under `/fonts/` answers 404. No CDN: no requests to third parties, and the fonts work offline and on the local network.
* The faces are declared with the `FontFace` API in [src/client/fonts.ts](../src/client/fonts.ts), not with `@font-face` in the CSS. Bun's bundler inlines fonts referenced from CSS into the stylesheet as base64, which made the CSS about 400 KB, render-blocking, and downloaded every style at once; it also refuses absolute `url()` paths it cannot resolve. Declared from the script, the browser downloads a style only when text uses it, and caches it.
* Do not subset or otherwise modify the files: "Plex" is a Reserved Font Name under the OFL, so a modified version could not be called IBM Plex Mono.
* The CSS variable `--font-mono` in [styles.css](../src/client/styles.css) holds the font stack, with system monospace fonts as fallback while the font loads. Form controls and code elements are set to inherit it, since browsers do not do that by default.

## Font weights: Regular and SemiBold only (2026-11-25)

**Decision.** Two weights of the font (IBM Plex Mono at first, Monaspace Argon now), each with its italic: Regular (400) and SemiBold (600). Nothing else is bundled.

| Weight | Used for |
|---|---|
| Regular 400 | Note text, the editor, inputs, buttons, menus, secondary information (dimmed with colour, not with a lighter weight) |
| Regular italic | `*emphasis*` |
| SemiBold 600 | `**bold**`, headings, the page title, labels that need weight |
| SemiBold italic | `***bold italic***` |

**Why.**

* In Plex Mono, SemiBold already reads as bold. In a monospace font every glyph has the same width, so at Bold (700) wide letters such as `m`, `w` and `@` become crowded and dark, especially on phones and in dark mode. 600 stands out clearly and stays clean.
* 600 and 700 next to each other are hard to tell apart, so using both blurs the hierarchy instead of adding to it. One "strong" weight is a simple rule that the editor and the rendered view can follow identically.
* Light and Thin weights read poorly on Windows, on low-resolution screens and in grey; Medium (500) is too close to both 400 and 600 to make a visible step.
* Fewer files to download: four of about 50 KB.

**How.**

* The CSS variable `--weight-strong` (600) is the only bold weight. `b`, `strong`, `th` and `h1`–`h6`, which browsers make 700 by default, are set to it.
* `font-synthesis: none`: the browser never fakes a bold or a slanted italic, so every style on screen is a real font file. Asking for 700 anywhere would show 600 (the nearest bundled weight), but should not be done.
* Heading levels are not settled yet: with a single heading weight they will differ by size, or by keeping the `#` markers visible, decided together with the editor.

## Notes folder layout (2026-11-25)

**Decision.** All notes live in `/data/notes/`, in subfolders of any depth. Attachments are ordinary files anywhere in that tree, and the journal is one of its subfolders (`Journal/` by default, see "Journal"). There is no separate `pages/`, `journal/` or `attachments/` folder at the top of the data volume. The rules are in [requirements.md](requirements.md) (Storage, Links, Journal, Attachments, Data folder).

**Why one tree.** It is how people organise files anyway, and how other Markdown tools (Obsidian, iA Writer, plain folders in git) see them, so the notes folder can be opened in any editor without surprises. Journal notes are ordinary notes and can have attachments like any other, so they belong in the same tree.

**Where new attachments go: an `attachments/` folder next to the note.** A file attached to `notes/projects/Plan.md` is saved as `notes/projects/attachments/photo.jpg` and linked as `attachments/photo.jpg`. Compared with the alternatives:

* Same folder as the note: simplest, but folders fill up with images and files between the notes.
* One shared folder (`notes/attachments/`): easy to find, but links from deep folders become long (`../../attachments/...`) and break more easily when notes move.

With the chosen layout, moving a folder moves its attachments with it, and the relative links keep working. Files placed anywhere else by hand are still attachments: the attachment manager finds every file that is not a note.

**Links use relative paths and standard Markdown** (`![](attachments/photo.jpg)`), so they work in other editors and on GitHub. Markling rewrites them when a note or an attachment is moved or renamed.

**Same note name in several folders: allowed, with the folder in the link when needed.** `[[Ideas]]` resolves when one note is called "Ideas"; when several are, the link must say which, as in `[[work/Ideas]]`. This is how Obsidian behaves, so it is familiar. Requiring unique names was rejected: Markling could enforce it for its own changes, but files added or renamed outside Markling could break it anyway.

**Dot files are ignored.** Files and folders whose names start with a dot (`.git`, `.obsidian`, `.DS_Store`) are not notes or attachments, so the notes folder can be a git repository or shared with other tools.


## Viewing notes: rendering, URLs and the API (2026-11-25)

**Rendering: markdown-it, in the browser.** markdown-it is actively maintained, implements CommonMark with tables, strikethrough and autolinks built in, and is small and fast enough to run on a phone. Wikilinks and GFM task lists are two small rules in `src/shared/markdown-parse.ts` (shared with the server since 2026-11-26, see Search index) rather than third-party plugins, most of which are unmaintained. Rendering happens in the client, which will also host the editor and offline support.

**New lines are kept.** A single new line inside a paragraph is rendered as a line break (markdown-it's `breaks` option), not joined into one line as CommonMark specifies. Notes are written on phones line by line, and the editor shows them that way, so view mode matches what was typed. Obsidian (by default) and GitHub comments do the same. Two trailing spaces or a backslash still work, and a blank line still starts a new paragraph. A note opened in a strict CommonMark tool shows those lines joined; nothing in the file changes.

**Raw HTML in notes is not rendered**: it is shown as text. A note can come from anywhere (pasted, synced, edited elsewhere), so letting it insert markup would let it run scripts in the app, next to the session. markdown-it also refuses `javascript:` and similar link targets. If inline HTML is ever wanted, it needs a sanitizer first.

**Links inside a note.**

* Relative Markdown links and images are resolved against the note's folder, as other editors do. Images and other attachments are loaded from `/api/file?path=…`; links to `.md` files open the note in the app.
* Wikilinks resolve as in Obsidian (Requirements: Links). When several notes share the linked name and the link has no folder, Markling picks the one in the linking note's folder, otherwise the one nearest the top of `notes/`, rather than failing. Links to missing notes are shown dimmed and dashed.
* A note in a subfolder shows its folder, with a folder icon, at the right of the footer under it in view mode, across from the last change (until 0.32 a grey chip above the note, which pushed the text down for information rarely needed while reading; 2026-12-02). Every level is separated by slashes (`work / clients / acme`). On a phone the folder goes to its own line, still at the right, when both do not fit; a long path wraps between levels rather than overflowing. Each level links to the search for what is in it, `folder:work/clients` (0.33; `folder:` finds the folder and the ones under it, as a tag finds the tags nested under it; ignoring case, so a search typed by hand need not match it exactly). The folder is not in the top bar or the tab title, which show the note's name only.
* External links open in a new tab.

**URLs (changed 2026-11-26).** A note is shown at the root, at its path inside `notes/` without `.md`, each segment URL-encoded: `/projects/Garden%20plan`. The address is readable, matches the file, and can be bookmarked.

* A few lowercase first segments are reserved and never mean a note: `api` and `fonts` (served by the server), `settings` and `search` (the app's own pages, such as `/settings/account`), `_bun` (the development bundle) and `~`. Matching is exact and case-sensitive, so a note called "Settings" is still `/Settings`.
* A note whose path starts with a reserved name (a top-level folder called `api`, say) is shown at `/~/api/…`; `/~/` followed by a path always means a note. The links Markling generates use this form automatically.
* Dot-prefixed paths (`/.settings`) were considered for the app's pages, since they can never be notes, but many reverse proxy configurations block paths starting with a dot.

**API.** `GET /api/notes` lists every note; `GET /api/note?path=` returns one note's Markdown and version; `PUT /api/note?path=` saves it (see Editing); `GET /api/file?path=` returns any file in the notes folder. Paths travel in the query string so names with any characters need no special routing. The server refuses absolute paths, `.` and `..` segments, dot files and symbolic links that lead outside `notes/`. Files are sent with `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`, so an HTML or SVG attachment opened on its own cannot run scripts.

**Sample notes.** `samples/notes/` holds example notes with images and attachments (the images are generated, not taken from anywhere). They are used by the tests and can be copied into a development data folder.

## Editing and saving (2026-11-25)

**Editor: CodeMirror 6, loaded on demand.** The editor code (about 500 KB minified) is a separate chunk, fetched when Edit is tapped; the app itself stays about 120 KB. This needs `--splitting` in the production build: Bun splits chunks only there, the development server bundles everything into one file. The editor uses the page font and colours and the view mode's heading sizes, and the native selection and caret, which behave best with Android and iOS keyboards (on touch screens; on a computer the editor draws them since 0.58, see Column selection).

**Versions and conflicts.** A note's version is a hash of its content. Every save sends the version it started from; the server writes only if the file still has that version (or does not exist, for a new note), otherwise it answers 409 with the current content and nothing is written. The editor then stops saving and asks: keep my version (saved over the other) or use the other one. A hash rather than the modification time also catches a file rewritten within the same second, and edits made by other tools. Saves are serialized on the server, so two at once cannot both pass the check. Files are written to a hidden temporary file and renamed, so a crash never leaves half a note, and keep their permissions and line endings (CRLF files stay CRLF).

**Autosave.** Changes are saved one second after typing stops, and at once when the app is hidden or closed (`visibilitychange`, `pagehide`, with `keepalive`), when leaving the editor and when navigating away. Phones, iOS in particular, may kill a hidden app without warning, so saving on hide matters more than saving on close.

**Unsaved edits on the device.** Every change is also kept at once in `localStorage` as a draft, with the version it started from, and removed once saved. When a note is opened and a draft for it differs from the server, Markling offers to restore or discard it. A restored draft whose base version is no longer the current one goes through the conflict choice. The session wipe clears drafts with everything else.

**While editing, the top bar holds only Done** (and, on desktop, Attach beside it: see "Attaching files"). Home and the menu are hidden (the shell's `is-editing` class), so leaving the editor always goes through Done, which saves first. The browser's back button still works and saves on the way out.

**Save state on the Done button**, not in a line above the note:

* Saved: the check mark alone.
* Waiting or saving: a small accent dot on the check mark. No text, so the bar does not change width every time typing pauses.
* Offline, could not save, or a conflict: a short label before the check mark ("Offline", "Not saved"), red for the last two.
* The full explanation is the button's tooltip and accessible name, and a hidden status line reads changes out to screen readers. A conflict has its own banner with the choices.

**A way out when Done cannot save.** With Home and the menu hidden, Done is the only way out of the editor, so it must not trap the user when the server is unreachable. Tapping Done when the note cannot be saved (offline, or refused) opens a dialog, a native `<dialog>`, since it answers the tap:

* **Keep editing** (the default, also Escape): the editor stays open and keeps retrying.
* **Leave**: the editor closes and the note shows the last version the server has (including saves made earlier in this edit), with the usual banner offering to restore the changes kept on the device. Restoring them once the server is back saves them without a conflict, as they are based on that same version. Retries stop on leaving.
* If a retry saves while the dialog is open, it closes by itself and Done completes.
* **Quick to appear.** When saving is already failing, Done asks at once (and tries once more meanwhile). Otherwise it waits at most 5 seconds for the save. A save still waiting then gets the same dialog.

**Requests have a time limit.** A server whose machine does not answer at all (rather than refusing the connection) used to keep a request waiting until the browser gave up, often 20 seconds or more. Every API request now fails after 8 seconds, plus about 1 second per 20 KB sent so large notes on a slow connection are not cut off, and at once when the device knows it is offline (`navigator.onLine`). Either way it counts as offline, and saving is retried. A save can time out after the server has written it; the retry then finds the note "changed elsewhere" with exactly its own content, which is taken as saved rather than shown as a conflict.

Later, saving could continue in the background instead (Done always leaves); see [later.md](later.md).

**New notes.** Opening a note that does not exist (a dimmed link) opens the editor with a `# Name` heading. The file is created by the first save, so nothing is created if nothing is typed.

**Tasks in view mode.** Checking a task changes only the `[ ]`/`[x]` character on that line of the file and saves with the same version check. If the note changed meanwhile, the latest version is shown instead.

## Highlights and code colours (2026-11-26)

**Decision.** `==highlight==` and syntax colouring in fenced code blocks (Requirements: 8), in both view mode and the editor.

**`==highlight==`.** The same syntax as Obsidian and iA Writer, so notes stay portable; other editors show the `==` as plain text, which is still readable.

* View mode: rendered as `<mark>` by a small inline rule in `markdown-parse.ts`, which is markdown-it's own strikethrough algorithm with `=` as the marker, so highlights nest with emphasis and links the same way. `markdown-it-mark` was not used: unchanged since 2023 and without types, for about 50 lines of code.
* Editor: a `@lezer/markdown` extension in `markdown-syntax.ts`, modelled on its Strikethrough, styled like `<mark>`, with the `==` muted like other Markdown markers. Tests check that both parsers agree on the same cases.
* `==` stays literal in code, when surrounded by spaces (`a == b`) and when not closed.
* Style: a yellow background (`--mark-bg`), softer in dark mode; no change of weight.

**Code colours: one highlighter for both modes.** The editor colours code with Lezer grammars from `@codemirror/language-data`. View mode uses the same grammars and `highlightCode` from `@lezer/highlight` (`code-highlight.ts`), and both emit the `tok-*` classes of `classHighlighter`, coloured by the same CSS. No second library such as highlight.js or Shiki.

* Each grammar is loaded the first time a block uses it (a separate chunk in the production build). View mode renders the note at once with plain code blocks, then colours them in place, so opening a note never waits for a grammar; offline, blocks stay plain.
* Colours: a small palette of CSS variables (`--code-*`) with light and dark values. Only colour and italic (comments): weights stay 400 and 600.
* The colour rules are scoped to code blocks in view mode and to the editor, and limited to code tokens, so Markdown text in the editor keeps its own styles.
* Code has its own background, `--code-bg` (2026-12-02): in the light theme `#f8f9fa`, a lighter grey than the other surfaces (`#f4f5f6`, which looked heavy behind long blocks); the same as `--surface` in the dark theme. Every code colour stays at least 4.7:1 on it.
* Blocks without a language, or with an unknown one, stay plain.
* Known difference: the editor wraps long code lines (the whole note wraps), view mode scrolls them sideways.

## Content width on wide screens (2026-11-26)

**Decision.** From 768px up, the text column (notes in view mode and in the editor, and every other page) is at most 120 characters of the font wide, about 1150px of text (about 1190px with Monaspace Argon): `max-width: calc(120ch + 2rem)` including the padding. The top bar's background stays full width, but its contents line up with the column (see Top bar).

**Why 120 characters.** It is the usual upper limit for lines of code, so code blocks and tables rarely need to scroll, while prose lines stay readable. Expressed in `ch`, it follows the font rather than a pixel size. Phones are unaffected: they are narrower than the column. Since 0.37.1 code blocks wrap their long lines instead of scrolling sideways (2026-12-02), as the editor always did: on a phone, about 40 characters wide, most lines scrolled; on desktop the 120 characters rarely wrap. A wrapped line restarts at the left edge, so deep indentation and text drawings suffer on a phone; Copy still copies the original lines. The first lines wrap around the Copy button in the corner (a float the size of the button), so nothing is hidden under it.

## Phone formatting toolbar (2026-11-26)

**Decision.** While editing on a touch screen, a toolbar sits at the bottom of the visible area, just above the on-screen keyboard (Requirements: 33). It was minimal at first: Undo, Task, Link to a note, Tag and Due date. The attachment button (a paperclip, at the end) came with attachments (see "Attaching files").

* **Task** turns the selected lines into tasks (`text` and `- text` become `- [ ] text`), or a task back into a list item.
* **Link** inserts `[[]]` with the cursor inside, or wraps the selection.
* **Tag** inserts `#`, with a space before it when needed.
* **Due** inserts `[due: <today>]` with the date selected, so typing replaces it.
* The edits are pure functions of the editor state (`editor-commands.ts`), tested without a browser.

**More buttons, scrolling sideways** (2026-12-04, 0.47.0). The toolbar grew from 7 to 16 buttons (20 since 0.48.0), ordered by how often they are used on a phone, and became one row that scrolls sideways instead of buttons sharing the width.

* **What a phone keyboard makes hard:** characters on its second symbol page (`[`, `#`, `*`, `=`) and keys it lacks. **Indent** and **Outdent** are Tab and Shift+Tab (CodeMirror's `indentMore` and `indentLess`), without which list items and tasks cannot be nested on a phone; **Redo** has no key either.
* **Order** (since 0.48.1): Task, Link to a note, Tag, Due, Attach, Location, Heading and Undo fill a phone's width, Undo at the right edge so that Redo, half shown, sits just beyond it: the two together. Then Bulleted list, Numbered list, Indent and Outdent together, Bold, Italic, Highlight, Web link, Quote, Code and Code block. At first (0.47.0) Undo was first, Redo ninth, and Indent and Outdent on the first screen.
* **Heading** steps the line through `#`, `##`, `###` and back to text (deeper levels go back to text too); **Quote** adds `> ` to the selected lines, or takes one level away when all are quoted; **Highlight** wraps in `==` as Bold does in `**`; **Web link** is Ctrl+K's `[text]()`.
* **Labels that say what they do:** Task is a ticked box, not the `[ ]` it writes; Tag is a small `#tag` pill, drawn as tags are in the note, so it is not mistaken for Heading's **H**. Link to a note is `[[]]`, without the space it inserts: `[[ ]]` was too wide beside the tag pill (0.47.1). Bold, italic and highlight are drawn in their own style.
* **Lists and code** (0.48.0, at the user's request, at the end): **Bulleted list** and **Numbered list** make the selected lines items, change items of the other kind (a task keeps its box), or, when all are that kind already, make them text again (a task's box goes too); numbers run on from a numbered item just above at the same indent. New bulleted items and tasks are written with `*` (since 0.50.1, the user's choice; `-` before): an item already in a list keeps its marker when made a task, and a selection that is made a bulleted list is written with `*` throughout, including items that had `-`. **Code** wraps in `` ` `` as Ctrl+E does, its label an `a` in a grey box; **Code block** puts the selected lines between ```` ``` ```` fences, or opens an empty block on an empty line or after the cursor's line.
* **Left out:** a button to hide the keyboard (Android has its own), strikethrough (rare on a phone), and buttons that appear only in some places (inside a list, say): they would move the others and break muscle memory.
* **Scrolling:** the buttons share the width so that eight and a half fit (`clamp(44px, width / 8.5, 52px)`): Undo, the eighth, ends at the edge, and Redo is cut in half, a hint that more follow. Below 382px the 44px touch-target minimum wins, and Redo is hidden whole; above about 450px (tablets) they stop growing at 52px. Without the location button (over plain HTTP, the development server) Undo is seventh. The first version had a fixed 46px, which put whichever button happened to fall there at the edge. The edge with hidden buttons also fades, over 0.75rem (a mask, toggled from the scroll position). The buttons scroll inside the bar, which keeps its background and border still. When all fit, auto margins centre them; when they overflow, those margins are 0. The scrollbar is hidden, and `overscroll-behavior-x: contain` keeps the swipe from reaching the browser's back gesture.
* **Focus:** `pointerdown` is cancelled on the whole bar, not just the buttons, so a swipe that starts between buttons does not take the focus from the editor and close the keyboard. That does not stop the scroll (only cancelling `touchstart` would), and a swipe that ends on a button does not press it (browsers drop the click after a pan).

**Above the keyboard: a fixed column, not an overlay.** While editing on a touch screen the app becomes a fixed column the height of the visible area: the top bar, the note (the only part that scrolls) and the toolbar in normal flow at the bottom (`html.editing` in styles.css). Nothing is positioned over the page, and the page itself never scrolls.

* Android Chrome: the viewport setting `interactive-widget=resizes-content` (index.html) makes the keyboard shrink the page, so the column, and the toolbar at its end, stop above the keyboard. CSS only, no script.
* iOS Safari ignores that setting and never resizes the page for the keyboard, so pure CSS cannot work there: the column's top and height follow the visual viewport (`--app-top`, `--app-height`), set from the VisualViewport API. Not yet tested on an iPhone.
* Since the page does not scroll, the browser's address bar no longer slides in and out while editing, so nothing moves under the toolbar.

**What did not work** (first attempts, the same day): a toolbar with `position: fixed; bottom: 0`, moved up by the height the keyboard covers (VisualViewport API). On Android it flickered while scrolling and was sometimes left raised, looking twice as tall, after the keyboard closed, until the next scroll. Scrolling the whole page makes Chrome slide its address bar, which resizes the viewport while fixed elements are drawn, and the window and the visual viewport report their new sizes at different moments. Removing `viewport-fit=cover` from script after the page had loaded did not help either: Chrome reads it once.

**Pinned to both edges, not `height: 100%`.** Android Chrome resolves percentage heights against the viewport *with its address bar shown*, even while the bar is hidden. A column of `height: 100%` therefore ended one address-bar height above the bottom of the screen whenever the bar was hidden (for example after scrolling down before tapping Edit), and the empty strip under the toolbar looked like a toolbar twice as tall. The column is `top: 0; bottom: 0` instead. This was also the likely cause of the "twice as tall until scrolling up" seen with the earlier overlay.

**No `viewport-fit=cover`.** With it, Android Chrome draws the page behind the gesture navigation bar and reports that bar's height as `env(safe-area-inset-bottom)`; the toolbar's safe-area padding then made it twice as tall. Without it, iPhones keep the page clear of notches and the home indicator, and the insets are 0.

**No bottom safe-area inset while editing** (2026-11-26, later). Removing `viewport-fit=cover` was not enough. After the keyboard is collapsed, Android Chrome still reports the navigation bar's height as `env(safe-area-inset-bottom)`, although the page ends above that bar (the address bar is shown, and the navigation bar is below the page). While the keyboard is open the inset is 0. So the toolbar's `padding-bottom: env(safe-area-inset-bottom)` made it one navigation bar taller whenever the keyboard was collapsed, until it opened again.

* The first attempt moved the inset to the column's `bottom` instead. The toolbar kept its height, but the same strip appeared below it in the page background: the inset itself is wrong there, not where it is applied.
* So while editing, nothing uses the bottom inset: the column ends at `bottom: 0`, the toolbar's padding has none (53px tall, always), and neither has the note above it.
* If the page ever did extend behind the navigation bar, the bar would cover the bottom of the toolbar. That needs `viewport-fit=cover` or a scrolled-away chin, and in editing the page neither has the setting nor scrolls.

Confirmed on the developer's Android phone in Chrome (2026-11-26): the toolbar keeps its height after the keyboard is collapsed. Confirmed in the installed app too (2026-11-30, 0.16.0, NAS staging), where there is no address bar: the toolbar is fine there as well. So is the bottom bar (see "Bottom bar on phones").

**Focus.** The buttons cancel `pointerdown`/`mousedown` and are not focusable, so tapping them never takes the focus from the editor and the keyboard stays open.

**Touch screens only** (`pointer: coarse`): on a desktop the bar is hidden. Since 0.49.0 a computer has its own toolbar instead (see "Desktop formatting toolbar").

## Desktop formatting toolbar (2026-12-04)

**Decision** (0.49.0, the user's request: "richer and without scroll"). While editing on a computer (not `pointer: coarse`), every toolbar button is shown at once, as a second row of the top bar (Requirements: 33). The phone's bar stays as it was; both are built from one table of buttons (`toolbar.ts`), each with its name, label and shortcut.

* **Where:** inside the top bar, which is sticky, so the toolbar stays at the top while the page scrolls, in the text column with its first icon in line with the title. The editor's scroll margin (`EditorView.scrollMargins`) is the top bar's bottom, so the cursor never hides under it. A bar at the bottom, as on phones, would sit far from the text on a tall screen.
* **Groups**, divided by a thin line: history (Undo, Redo); text (Heading, Bold, Italic, Strikethrough, Highlight); blocks (Bulleted list, Numbered list, Task, Indent, Outdent, Quote, Code, Code block: inline code beside the block, since 0.49.1); links and attributes (Link to a note, Web link, Tag, Due, Location, Attach). Strikethrough is on the desktop only: rare on a phone.
* **Richer:** each tooltip gives the button's shortcut, in the computer's own form (Ctrl+B, ⌘B on a Mac), or what to type (`[[`, `#`); the real shortcuts are also in `aria-keyshortcuts`. Buttons darken on hover.
* **No scrolling:** a window too narrow for one row wraps the groups onto a second. The group that starts a row has its divider cut off: the groups sit in a box shifted left by one divider, with that strip clipped (`clip-path`).
* **Attach** moved from beside Done into the toolbar, its last button.
* **Even padding** (0.49.1, both toolbars): a button with a text label (`[[]]`, `due`) has 7px on each side, as far as a 22px icon is from the top and bottom of its 36px button. The boxed labels (highlight, code, tag) are inline blocks one line tall with about as much padding above and below the letters as beside them; before, their box was the font's taller line with padding only at the sides.
* **Undo and Redo follow the editor's history** (0.49.3, both toolbars): Undo is dimmed until the note has an edit to undo, Redo until there is an undone edit to redo (CodeMirror's `undoDepth` and `redoDepth`, reported by the editor whenever either changes). Dimmed means `aria-disabled` and a click that does nothing, not `disabled`, so clicking one still never takes the focus from the editor.
* **Focus:** as on phones, the buttons are not focusable and cancel `mousedown`, so clicking one leaves the cursor in the note; the keyboard has the shortcuts.

## Top bar and light/dark theme (2026-11-26)

**Top bar.** Same colours as the page (dark text on white in the light theme), set apart by a soft drop shadow instead of a dark band. Its contents line up with the text column: the title starts at the text's left edge, and the last icon ends at its right edge (the 44px buttons are wider than their icons, so the row of buttons reaches 10px past the column). On wide screens the row is centred like the column, and the menu opens under its button. After the page's own buttons and the separator, the navigation buttons go Home, Search, New note, Today (the journal), Menu (2026-11-30): where to go first, then what to create, the menu last. The bottom bar on phones has the same order.

**Theme.** The menu has Theme: Auto, Light, Dark. Auto, the default, follows the system setting.

* The choice is per device, kept in a cookie (`markling-theme`, about 400 days, the longest browsers allow), not in localStorage: localStorage is wiped when a session ends, and the theme is a device preference, not note data. The server ignores the cookie.
* A small inline script in index.html applies the cookie before the first paint, so a page never flashes in the other theme. `theme.ts` does the same when the choice changes.
* Every colour is written once as `light-dark(<light>, <dark>)` in styles.css, chosen by `color-scheme`: `light dark` follows the system, `data-theme="light"` or `"dark"` on the root element forces one. Native controls (scrollbars, checkboxes) follow it too.
* The browser's own toolbar colour (`theme-color`) matches the top bar in both themes.

**Accent colour: the icon's blue.** Links, primary buttons, the selected theme, the saving dot and the line in the app icon share one muted blue, readable as text on white and under white button text. The icon's first blue (`#60a5fa`) was too light for text on white (2.5:1). The dark theme uses a lighter tint of the same hue, with dark text on buttons. The code colour for definitions uses the same blue. First `#4677b8` / `#7ea0ce`; since the Slate palette (below), the steel blue `#4a6d8c` / `#8aa9c6`.

**Text, headings and icons.** Body text keeps the near-black `--fg`. Headings, in view mode and in the editor, and the top bar's title share a greyer colour (`--heading`, 7.4:1 on white), so size and weight carry them rather than darkness. Top bar and phone toolbar icons are softer still (`--icon`, 6.5:1 on white), so they recede next to the text. Each colour has a dark-theme value.

**Task checkboxes are drawn in CSS** (`appearance: none`): browsers choose the colour of their own check mark and it cannot be set, and on the dark theme's light blue it stayed white, hard to see (2.6:1). The tick now uses the colour of text on buttons: white on the light theme's blue, near-black on the dark theme's (7.2:1). The box is 0.875em of the text's size, centred on the capital letters: 1/16em above them and 1/16em below the baseline.

**A task's checkbox takes the bullet's place.** In a bulleted list the checkbox hangs in the bullet column, so a list can mix tasks and ordinary items: their text lines up and the list keeps its normal padding. (Earlier, a list with any task lost its padding, which pushed the bullets of ordinary items off to the left.) In a numbered list the checkbox stays after the number.

## App icon (2026-11-26)

**Default icon.** A white "M" over a blue text cursor on dark slate (`src/client/icons/icon.svg`), readable at 16px on light and dark browser tabs. Three forms:

* `icon.svg`, used by current browsers at every size;
* `icon-32.png`, a fallback for browsers without SVG icons;
* `apple-touch-icon.png`, 180px with square corners and no transparency: iOS rounds home-screen icons itself and fills transparent corners with black.

The PNGs are made from the SVG with `rsvg-convert` in a throwaway Debian container (no tools are installed on the VM):

```sh
docker run --rm -u 0 -v "$PWD/src/client/icons":/icons debian:trixie-slim sh -c '
  apt-get update -qq && apt-get install -y -qq librsvg2-bin && cd /icons &&
  rsvg-convert -w 32 -h 32 icon.svg -o icon-32.png &&
  sed "s/ rx=\"112\"//" icon.svg | rsvg-convert -w 180 -h 180 -b "#25272a" -o apple-touch-icon.png &&
  rsvg-convert -w 512 -h 512 icon.svg -o icon-512.png &&
  rsvg-convert -w 512 -h 512 icon-maskable.svg -o icon-maskable-512.png &&
  chown 1000:1000 *.png'
```

**Custom icon: a file in the data folder.** `/data/icon.svg` and/or `/data/icon.png` (square, at least 512px, opaque for iOS) replace the default; without them the default is used. No upload page yet: a settings page can later write the same files.

| Route (public) | Serves |
|---|---|
| `/api/icon` | the tab icon: `icon.svg`, else `icon.png`, else the default SVG |
| `/api/icon/png` | browsers without SVG icons: `icon.png`, else the default 32px PNG |
| `/api/icon/apple-touch` | iOS home screens, which need a PNG: `icon.png`, else the default 180px PNG |
| `/api/icon/large` | the installed app (since 2026-11-30, see "Installable app"): `icon.png`, else the default 512px PNG |
| `/api/icon/maskable` | the default icon for Android home screens, always the default (`icon-maskable.svg`: a full square, the "M" shrunk into the middle 80% that every launcher shape keeps) |

* **Public, by exception.** Browsers fetch the icon on the login page and when the app is added to a home screen, without a session, so these paths are in `PUBLIC_PATHS` (pinned in server.test.ts). They are the only data-folder files served without a session, and they can only return those two fixed file names or a bundled default: no path comes from the request.
* **Checked before use.** A custom file is used only if it is a regular file (not a symlink or folder), not empty, at most 1 MB, and, for `icon.png`, starts with the PNG signature. Otherwise the default is served, so a broken file never leaves the app without an icon.
* **Served safely.** Fixed `Content-Type`, `nosniff`, and a sandboxing CSP, so an SVG opened on its own cannot run scripts or load anything (SVGs used as icons never run scripts anyway).
* **Not resized.** The server has no image library; browsers scale the icon down well. A single large PNG serves every size.
* **Caching.** `no-cache` with an ETag (size and modification time for a custom file, content hash for a default): browsers keep the icon but check it on each use, so a replaced icon shows on the next reload. An icon already on a phone's home screen keeps its image until the app is removed and added again.
* **Links added by script.** Bun's HTML bundler tries to bundle every `<link>` href as a file, so it fails on API paths. The small inline script in index.html's head, which already applies the theme, adds the three icon links before the first paint. Browsers that ask for `/favicon.ico` regardless get the app shell, which they ignore.
* The default files are embedded in the executable (`type: "file"` imports in `src/server/icon.ts`), like the fonts.

## Search index, search and backlinks (2026-11-26)

**Decision.** A SQLite database with FTS5 (bun:sqlite) at `/data/.index.db` holds what search and backlinks need (Requirements: 1, 3, 14, 22–24). It is a cache: built from the notes, never written to them, and deletable at any time ([src/server/search-index.ts](../src/server/search-index.ts)).

**Schema.**

| Table | Holds |
|---|---|
| `notes` | one row per note: path, name (and lowercased), folder, modification time and size |
| `notes_fts` | FTS5 over name, path, text (the note as plain text, see Snippets below) and `hidden` (image and link addresses) (`rowid` = `notes.id`), `unicode61` with accents removed, prefix indexes for 2 and 3 characters |
| `links` | each link: `wiki` (target as written, without `#heading` or `.md`), `md` (relative link to a note, resolved path) or `file` (relative link or image to any other file, resolved path with its extension), the target's last segment lowercased (the lookup key), the line and its plain text |
| `files`, `files_fts` | every attachment (any file in the notes folder that is not a note): path, name, folder, modification time and size; FTS5 over name and folder |
| `tags` | each hashtag, lowercased, with its line and that line's plain text |
| `attributes`, `tasks` | see Attributes and tasks |

`PRAGMA user_version` is the schema version. An index of another version, or one that cannot be opened, is deleted and rebuilt, so a change to the schema or to what is extracted only needs the number bumped.

**Same rules as the client, by sharing the code.** `src/shared/` holds what both sides need: `links.ts` (note paths, wikilink and relative link resolution), `markdown-parse.ts` (the markdown-it parser with the wikilink, hashtag, highlight and task rules, plus `extractNote`: a note's plain text, links and tags in one pass) and `query.ts`. The client renders with the same parser, so a link or tag counts for the index exactly when it is a link or tag in view mode: never inside code. (Tags were first found with a regular expression over the text; they are now parser tokens, see "Hashtags in view mode".)

**Wikilinks are resolved when backlinks are asked for, not when indexed.** Where `[[Ideas]]` points depends on which notes exist (shared names, folder preference), so a resolved target stored at indexing time would go stale whenever a note is added, removed or renamed elsewhere. The index stores the target as written; backlinks of `work/Ideas` take the links whose key is `ideas` and keep those that `resolveWikilink` (the client's function) resolves to `work/Ideas` among the notes that exist now. A link to a missing note becomes a backlink as soon as the note appears. Relative Markdown links do not depend on other notes and are resolved when indexed.

**Detecting changes.**

* **On start-up**, in the background (the server answers meanwhile; search says `indexing` until done): the notes folder is walked with the same function as the note listing (`walkNotesFolder`: no dot files or folders, no symbolic links), and each file's modification time and size are compared with its row. Only new or changed notes are read; attachments are never read, only their names are indexed; rows of missing files are deleted. The sample notes take about 50 ms.
* **When Markling saves** a note, it is indexed at once, so a search right after saving finds it. The watcher's re-scan that follows finds it up to date.
* **Changes made elsewhere** (another editor, git, sync): a recursive `fs.watch` (inotify) on the notes folder. Events are collected for 300 ms, then the same re-scan runs. A full walk costs only `stat` calls, and is more robust than following single paths through folder renames and `git checkout`. Events inside dot folders (`.git`) and Markling's own temporary files are ignored.
* **Every 5 minutes** a re-scan runs anyway: inotify can overflow, and gives no events for network shares or some Docker Desktop bind mounts.
* Re-scans never overlap; one asked for during another runs once more after it.
* Time and size together miss only a rewrite of the same size within the file system's time resolution (nanoseconds on ext4), which in practice does not happen with edits.
* **Rebuilding by hand: `markling reindex`** (changed 2026-11-26; README for both setups). Needed rarely, for example after a tool rewrote a note keeping its size and modification time, which a re-scan cannot see.
    * The command only deletes the index files, like `reset-password`, so it is safe to run as any user: `docker exec` runs as root by default, and a database it built would belong to root and could not be written by the server.
    * The server checks that its file still exists at every search and backlinks request (one `stat`), and at every re-scan. Once it is gone, it starts over: the first answer is empty with `indexing: true` (the search page says the index is being built), and a few hundred milliseconds later results are back for the sample notes. A stopped server builds it on start.
    * Deleting `.index.db` (with `-wal` and `-shm`) by hand has the same effect.
    * No button in the app: it would need an API route that changes state, for something the index rarely needs. It can come with a settings page.

**Search** (`GET /api/search?q=`). The query is parsed into terms by `query.ts`, separately from how they are searched, so the full syntax of requirement 23 (`name:value`, `due<…`, `is:task`) can be added as new kinds of terms:

* `word` matches words starting with it (search as you type), `"phrase"` the words in order, `#tag` the tag or a tag nested under it (`#garden` finds `#garden/veg`), `-` excludes. Every term must match; exclusions alone find nothing. Attributes and tasks (`status:active`, `due<today`, `is:open`) are in Attributes and tasks.
* Every term reaches FTS5 inside double quotes, so FTS5 operators typed in the box (`OR`, `NEAR`, `*`, column filters) are searched as text, never run.
* Ranking: a note whose name is exactly the query first, then `bm25` with weights 10 for the name, 4 for the path, 1 for the text, 0.5 for image and link addresses.
* Each result has the name, folder and a snippet of about 14 words from FTS5 `snippet()`, the matches between two private-use characters. The client turns those into `<mark>` elements as DOM nodes, never as HTML. A search by tag only shows the line with the tag.
* At most 30 results (up to 1,000 with `limit`), and `more` says whether there are others; see "Show more" below.

**Snippets show the text as it reads, not the Markdown** (changed 2026-11-26; at first they showed the source, `[[Garden plan]]`, `**bold**`, `![…](…)`). The index stores each note as plain text, made by `extractNote` from the parsed tokens, in the same pass that finds links and tags:

* No Markdown syntax: emphasis, highlight and strikethrough marks, heading `#`, list and task marks, quote `>`, table pipes, link targets. Wikilinks read as their displayed text, hashtags as `#tag`, code as its text, escapes and entities as their characters.
* Images are text, never pictures: an image reads as its alternative text ("Hills at sunset"), or its file name when it has none. The addresses of images and links (decoded: `attachments/hills-at-sunset.png`, `seed-list.txt`) go to a separate FTS column, `hidden`, which is searched (with the lowest weight) but never shown, so a note is also found by the names of the files it shows or links to (Requirements: 22). The files themselves are found too, see Attachments in search.
* A note found only that way has nothing to mark in its text, so its snippet would be the start of the note, unexplained. It shows instead the line holding the first image or link whose file name has every word searched, then that file name with the words marked: "Hills at sunset · ⟨hills-at-sunset.png⟩". The words are matched in the name the way FTS5 matches them (letters and digits, lowercased, without accents, the last word of a term as a prefix). A note that uses the same image as another shows its own line, with its own alternative text. A note found by the address of a web link (not a file) keeps the start of the note.
* One line per block (paragraph line, heading, list item, table row, code block). In a snippet the lines are joined with ` · `, so a heading and the list items under it do not run together.
* Backlinks and tag-only results show the plain text of the line too.
* Attributes read as `status: active`, without the brackets, as in view mode.

Schema version 4: an existing index is rebuilt once. (Version 3, the same day, lacked the `hidden` column: an index built as version 3 during development was kept as it was, without it. A test now pins a hash of the schema to its version, so changing the schema without a new version fails the tests.)

**Attachments in search** (2026-11-26, Requirements: 22). Every file in the notes folder that is not a note is indexed by name and folder: never its content (PDFs, documents, images), only what `stat` gives. Words are split at `-`, `_`, `.` and spaces, so `hills` or `sunset` finds `hills-at-sunset.png`, and `projects attachments` every file in that folder.

* Found and changed like notes: the same walk at start-up and at every re-scan (the watcher sees any file), one `stat` per file. Renamed, moved, added or deleted on disk, a file is found under its new name at the next re-scan.
* `GET /api/search` answers `files` (with `moreFiles`) after the notes: path, name with the matching words marked, folder, and `usedIn`, the notes that show it or link to it. `usedIn` comes from `file` links: images and relative links to files are resolved against the note's folder when the note is indexed, which is also what the attachment manager (Requirements: 30) and updating links when files move (Requirements: 15) will need.
* Ranking: a file whose name is exactly the query, with or without its extension, first, then `bm25` with name 10, folder 2.
* A query with a `#tag` finds no files: files have no tags. `-word` leaves files out too.
* On the search page, a "Files" group under the notes: each row has the name (matches highlighted), the folder, and "Used in …" or "Not used in any note". A tap opens the file in a new tab through `/api/file`: images and PDFs show in the browser, other files download. When the attachment manager exists, each file gets a page in the app and the result will lead there. Enter with a keyboard opens the first note, never a file.

Schema version 5 (files tables and `file` links).

**Backlinks** (`GET /api/backlinks?path=`): one entry per linking note, with the line of its first link, sorted like the note listing; a note's links to itself are left out.

**Search page: a route, `/search?q=…`**, rather than an overlay. Back from a note opened from the results returns to them, the query is in the address, and on a phone Back closes search like any page. This made `search` a reserved first segment (see URLs).

* The magnifier sits in the top bar before Home and, like Home, is hidden while editing. On desktop `/` or Ctrl+K (⌘K) opens it.
* Opened empty, the box gets the focus (the keyboard opens on a phone). Opened with a query, from a tag or by going Back, it does not, so the keyboard does not cover the results. 16px text so iOS does not zoom; results update 150 ms after typing stops, and answers arriving out of order are dropped.
* Enter on a phone closes the keyboard to show the results; with a mouse and keyboard it opens the first result, and arrow keys move through them.
* Each result is one full-width link: the name, the folder after it, and the snippet on at most three lines.
* While the box is empty, the query syntax is shown by example, grouped (words, tags and attributes, tasks, notes and files), each example with a few words on what it finds. Every example is a row (44px) that puts it in the box and searches: easier than typing `<` or quotes on a phone. Keep this list in step with `query.ts` when the syntax grows.
  *Replaced on 2026-11-30:* with the Help dialog in place, the empty search page shows one line (words, `#tags`, `status:active`, `is:open`) and "All search terms", which opens the Help dialog at its Search section (`showHelpDialog("search")`), over the page. One list of the syntax to keep in step with `query.ts` instead of two; the examples can no longer be tapped to search.
  *Extended on 2026-12-02 (0.40.4):* the one line looked bare, so the page shows six searches to try under "Try", one of each kind (a word, a tag, an attribute, overdue tasks, tasks done this week, a folder), as rows like the results: the search in a pill, what it finds under it, two columns on wide screens. A tap puts it in the box and searches, as the first version did. Only six, not the whole syntax (the folder example gave way to a quoted phrase in 0.41.1, being the less used of the two: the user's choice): "All search terms" still opens the Help dialog, which stays the one list to keep in step with `query.ts`. *Extended on 2026-12-10 (0.69.0, the user's request):* three more, at the end, to show `OR` and parentheses: the two most used tags with `OR` (`#garden OR #work` until the notes have two tags, neither under the other), a group in parentheses with the top attribute value `OR` the other tag, and `is:open due<=today+7 OR is:doing`.
  *From the user's notes (0.41.0):* `garden`, `#garden`, `status:active` and `folder:projects` only make sense in the sample notes. So the word, the tag, the attribute and the folder come from the index (`searchExamples`): the most common word of four letters or more in note names (Home and date-named notes left out), the most used tag, the most common attribute value that is text (not `due`, `done`, `repeat`, nor a date or a number), and the top-level folder with the most notes, unless most of its notes are named by a date (the journal). Since 0.41.1 a quoted phrase replaces the folder: the most common two words in a row of a note's name, three letters or more each (`"garden plan"`; made up, `"raised beds"`). Values with spaces are quoted; ties go by name, so the page does not change between visits. Each stays made up until the notes have one, so a new instance shows the same page as before. The two task searches are the same everywhere. No new route: an empty query to `/api/search` answers them as `examples`, so the pinned route table is unchanged; the page shows the last ones at once on a later visit, then the new ones.
* **Quiet, short help** (2026-11-27): the examples were first drawn as bordered buttons, which made the page heavy. Now each row looks like text, the example in the accent colour and its meaning beside it in small muted text (also on phones, in a 13ch column), with a background only on hover or tap. The list keeps one example per kind of term (13 rows, was 18), with shorter meanings: a reminder, not a manual. Rarer forms (`with:"Anna B"`, `is:task`, `-is:done`) and the widget settings are in the README (Search and widgets), with the full syntax. One closing line says that terms combine and names the `query` and `tags` blocks, without their settings.

**Backlinks under the note** in view mode: "Linked from 1 note" (or "3 notes"), then the same rows as search results, with the linking line, as plain text, as the text. Hidden while editing and when there are none. They load with the note, and the note is shown without them if they fail.

**In development**, `bun --hot` runs the start-up code again on every change; the previous index (its watcher and timer) is closed first.

## Hashtags in view mode (2026-11-26)

**Decision.** A hashtag in a rendered note is a link, drawn as a pill, to the search for that tag: `#garden` opens `/search?q=%23garden`, which lists the notes tagged `#garden` or a tag nested under it (`#garden/veg`). For now this search is the tag page of Requirements 17; a page of its own can come with the Tags widget.

**One rule, a parser token.** Hashtags are an inline rule of the shared parser (`hashtagRule` in `markdown-parse.ts`), like wikilinks, so view mode and the index agree by construction:

* `#` at the start of the text or after a space or punctuation, then letters, digits, `_`, `-` and `/`, with at least one character that is not a digit (`#1` is not a tag, as in Obsidian). A trailing `-` or `/` is left out.
* Not after a letter, digit, `_`, `&`, `/` or `#`: not `c#sharp`, not the `#frag` of a URL, not `##`.
* Not in code, escapes (`\#x`) or entities (`&#35;x`), which their own rules consume first, and not in a link's text (`[#x](…)`), since a link cannot hold another link. Headings (`# Title`) are block syntax and never reach the rule; a tag inside a heading's text is a tag.
* Shown as written (`#Garden`), matched without regard to case.

The index's schema version went to 2 with this change, so an existing index is rebuilt once.

**The pill: one class, `hashtag`, in view mode and in the editor**, so a tag looks the same in both (changed the same day: view mode's pill first had padding and 0.875em text, the editor only a coloured glow, and they did not match).

* The size of the text around it, and no padding: the text keeps its place on the monospace grid, and lines break at the same place in both modes. The pill's ends are two copies of its background, 0.2em to each side, drawn with `box-shadow`, which takes no room. 0.2em leaves a small gap between two tags separated by a space (0.62em in Monaspace Argon). Since 0.23.2 a side with text right against it (`ab[due: …]`, `(#tag)`, `#tag,`) is not widened, in view mode (`touches-start`, `touches-end`, from the parser), and attributes are never widened in the editor (their brackets pad them): the widening painted over the character before the pill, and showed behind the one after. Emphasis marks around a pill (`**#tag**`) do not count, since they are not shown.
* Taller in view mode (0.34.2): 0.15em of padding above and below, so the pill is 1.445em tall rather than the font's 1.145em, closer to a tag in the Tags widget, which fills its 1.5em line. Vertical padding on an inline box moves no text, so the grid and line breaks stay as in the editor, which keeps the plain pill. It stops just short of the pills on the next line.
* Corners of 0.35em: a fully round end (999px) would cut into the `#` at the start, since the shadows add only 0.2em.
* A tint of the accent behind accent-coloured text: `#3b68a3` on `#e8eff8` (4.9:1) in the light theme, `#9dbbe0` on `#1f2a37` (7.4:1) in the dark one. In view mode, tapped or hovered, it takes the accent colours of a primary button (the shadows follow, through the `--pill` variable). No underline: the shape says it is a tag.
* Inline, so a long nested tag wraps; `box-decoration-break: clone` keeps both ends of each piece rounded.

**In the editor too.** The editor's Markdown parser (@lezer/markdown) gets the same rule as an extension (`Hashtag` in `markdown-syntax.ts`), and a test checks that both parsers find the same tags on the same cases, including link text, code, escapes and entities. Lezer's `hasOpenLink` stands in for markdown-it's `linkLevel`. The editor's highlight style gives tags the same `hashtag` class as view mode, so they share one CSS rule. One known difference: a `#tag` after a `[` that is never closed is a tag in view mode but not in the editor, which cannot know yet whether the bracket will become a link.

**In-app links keep their query.** The click handler for `data-nav` links now passes the path and the query (`/search?q=…`), not the path alone.

## Attributes and tasks (2026-11-26)

**Decision.** `[name: value]` attributes (Requirements: 19–21) and GFM tasks are parsed, shown and indexed, and the query syntax (Requirements: 23) gains attribute terms and task searches. The widgets (Todo, Query, Tags) came after, on top of this ("Query widget", "Tags widget and is:note").

**Syntax: one inline rule, shared** (`attributeRule` in `markdown-parse.ts`, and `Attribute` in `markdown-syntax.ts` for the editor, with a test that both find the same attributes, as for tags).

* `[name: value]`: the name is a letter, then letters, digits, `_` or `-`, with the colon right after it; the value is everything up to `]` on that line, trimmed, and not empty. Names ignore case (`Due` is `due`); values keep their case.
* Not an attribute: inside code; followed by `(` or `[` (`[note: x](url)` stays a link); inside a link's text; `[x]` and `[ ]` (no colon, so task checkboxes are untouched).
* markdown-it scans a link's text with the inline rules in "silent" mode, and treats anything that consumes a `[` with more after it as a nested link, which cancels the outer link. The rule does nothing in silent mode, so `[see [a: b]](url)` stays a link, as before attributes.
* **Who it belongs to.** In a list item's text (any line of it, any paragraph): that item. Anywhere else: the note, including inside a sentence ("Met [with: Anna] today"). The requirement speaks of "a line of its own"; text written mid-sentence would otherwise silently not count.
* The same name may appear more than once; every value is kept.

**Shown as a pill**, like tags but grey: `status: active`, the name dimmed (`--attr-name`, 5.3:1 on the pill, since `--muted` was 4.4:1), the brackets not shown. A link to the search for that value (`status:active`, quoted when it has spaces). A short value (24 characters or fewer) stays on one line, so a date never breaks after its hyphens; a longer one wraps. In the editor the same pill around the source, `[` and `]` dimmed; CodeMirror draws it as several spans side by side, so only the brackets carry the rounded ends and the shadows that widen the pill (otherwise each piece's shadow covered the end of the one before). In plain text (snippets, backlinks) it reads `status: active`.

**Values have a type** (`values.ts`), decided by their text:

* a date, `2026-12-15` or `2026-12-15 14:30` (a real one: `2026-02-30` is text), or the same with slashes, year first (`2026/12/15`; since 0.23: day or month first would be a guess, `03/04/2026`), stored as `YYYY-MM-DD` or `YYYY-MM-DD HH:MM`, strings that sort like the dates;
* a number, `4`, `-2`, `2.5` (`30 min` is text);
* anything else is text, compared ignoring case.

**Tasks.** A GFM task-list item (`- [ ]`, `* [x]`, `1. [ ]`). The index keeps its note and first line, the first line of the task it is nested in, its text (first paragraph, plain, without its attributes), whether it is checked, and its own `due` as a date. A task does not inherit its note's `due`: a project with a deadline would otherwise fill the Todo list with all its tasks.

**Index** (schema version 6):

| Table | Holds |
|---|---|
| `attributes` | note, line, `item_line` (the list item's first line, `NULL` for the note), name, value, `value_key` (lowercased), `value_date`, `value_num`, the line as plain text |
| `tasks` | note, line, `parent_line`, text, checked, due |

`attributes.item_line` = `tasks.line` joins a task to its attributes.

**Query terms** (`query.ts`):

* `name:value`: equals; `name<value`, `<=`, `>`, `>=`: compares. Quotes for spaces: `with:"Anna B"`. The query value's type chooses the comparison: a date compares dates (only the day, when the query gives no time, so `due:2026-12-15` also matches `2026-12-15 14:30`), a number numbers, anything else text; a stored value of another type never matches.
* `today`, `tomorrow`, `yesterday`, each with an optional `+N` or `-N` days (`today+7`, `tomorrow+1`): dates relative to the server's local date: the container's time zone, set with `TZ` (README), UTC without it.
* `has:name`: the attribute with any value.
* `-` before any term leaves out what matches it, so a query of exclusions only finds everything else: `-#garden` is every note without the tag and every file (files have no tags), by name. At first exclusions alone found nothing, which felt broken (changed 2026-11-27); an empty query still finds nothing.
* `is:task`, `is:open`, `is:done`: tasks instead of notes. `-is:` leaves that kind out (see `-is:note` below): `-is:done` is every task not done (since 0.44.0, open, in progress and cancelled), `-is:open` is the done and cancelled ones, and `-is:task` finds notes and files as if it were not there, or every note and file when alone. Changed 2026-11-27: at first `-is:done` only narrowed `is:task`, and alone found nothing.
* A value starting with `//` is not an attribute term, so `https://…` stays a word; times like `10:30` are words too (a name starts with a letter). `is:` with anything else is an attribute called `is`.

**What they match.**

* **Notes:** an attribute anywhere in the note, its own or one of its items'. Changed while building: at first only the note's own attributes counted, but then the pill on a task (`with: Anna B`) led to a search that found nothing. So `due<today` finds notes that are due, or have something due. The snippet of a note found by an attribute only is the line holding it, the attribute marked. Files have no attributes: such a search finds no files, while every file lacks one, so `-status:active` alone finds them all.
* **Tasks** (`is:…`): an attribute term matches the task's own attribute; when the task has no attribute of that name, its note's: `is:open status:active` gives the open tasks of active projects, but a task with its own `[status: waiting]` is not one of them. Except `due`, never taken from the note. `#tag` means the note has the tag. Words match the task's text, or its note's name or folder; minus words exclude by the task's text.
* Tasks are sorted open first, then by due date (none last), then by note as the note listing sorts, then by line.

**On the search page**, tasks are a list of their own: a box drawn like the note checkboxes (ticked when done; not a control, the row opens the note), the text (struck through and dimmed when done), then the note, its folder and the due date, in the danger colour with "(overdue)" once past this device's date. Enter with a keyboard opens the first result's note.

## Index speed (2026-11-26)

**Measured** with `scripts/bench-index.ts` (README: Development), which generates a notes folder, the same on every run: a quarter journal notes, folders up to three deep, shared names, wikilinks, tags, attributes on 30% of the notes, about ten tasks per note with due dates around today, images and attachments. In the development VM (6 cores), in a container, with the dev server running beside it. Median of 20 runs.

| | 5,000 notes | 20,000 notes |
|---|---|---|
| Attachments | 1,667 | 6,667 |
| Tasks (deliberately many) | 50,000 | 200,000 |
| First build (in the background) | 9 s | 54 s |
| Index file | 60–70 MB | 250 MB |
| Re-scan, nothing changed | 35 ms | 145 ms |
| Re-scan, 20 notes changed | 105 ms | 246 ms |
| Typing a search (`g`, `gar`, `garden`) | 12–20 ms | 26–44 ms |
| Phrase, tag, `status:active` | 1–6 ms | 3–17 ms |
| `due<today` (notes) | 29 ms | 104 ms |
| `is:open due<today+7` | 19–27 ms | 113 ms |
| `is:open` (all open tasks) | 48–68 ms | 245 ms |
| Backlinks | under 1–15 ms | 2–52 ms |
| Server memory | 100 MB | 120 MB |

**Fixed after the first run** (5,000 notes):

* **Re-scan: 1.4 s → 35 ms.** The walk checked the files one at a time (`await stat` in a loop); it now checks a folder's files, and walks its subfolders, in parallel. The watcher runs a re-scan after every change, so this matters most.
* **Task searches: 128 ms → 19 ms** (`is:open due<today+7`). They loaded every task and sorted in JavaScript; now SQLite sorts and stops after 31, `due` uses the task's own indexed column (so for tasks only a real date counts: `[due: soon]` is not `has:due`), and words first narrow the candidates with the notes' full-text index (a task matching every word is in a note matching every word).
* **Dates as ranges.** `due<=2026-11-26` is `due < 2026-11-27`, not `substr(due, 1, 10) <= …`, so the date index can be used. Same results, including dates with a time.
* **`due<today`: 516 ms → 29 ms.** After adding the date index, SQLite chose it for the snippet's lookup of one note's attribute too, going through every past date once per result; that lookup now names the per-note index (`INDEXED BY attributes_note`).

**Left as it is.**

* `is:open` alone sorts every open task to show 30: 245 ms with 140,000 of them, under 70 ms with a realistic number. The Todo widget will ask for `is:open has:due`, which is fast.
* The first build: one-off, in the background; search says the index is being built meanwhile.
* The index size grows with the text (about 3.5 times it): the full-text index keeps the plain text for snippets. Deletable at any time.
* Searches return 30 notes, 30 tasks and 30 files at first, so answers stay small (under 15 KB) whatever the folder; "Show more" asks for 30 more each time.

## Opening a note at a line, and Show more (2026-11-26)

**Links to a line.** Every result opens its note where it matched: `/recipes/Pasta%20al%20pomodoro#L20`, numbered from 1 as on GitHub (the index counts from 0).

* A task: its line. A backlink: the line of the link.
* A note found by words: the first line holding every word searched, or failing that, any of them. For this the index keeps, for each line of a note's plain text, the source line it comes from (`notes.text_lines`, schema version 8; `extractNote` records it while making the text: a paragraph's lines, a table row, each line of a code block). A note found by its name only opens at the top.
* A note found by a tag or an attribute: the line holding it. By a file name: the line with that image or link.
* At first only tasks and backlinks had a line; opening a note found by words at the top was reported as not working, which it fairly was.

* The renderer marks every block (paragraph, heading, list item, table row, quote, code block) with the source line it starts on (`data-line`, a markdown-it core rule in `markdown.ts`). The task checkboxes already carried theirs.
* On opening, the note looks for the last block starting at or before that line. Of several starting on the same line it takes the first that is not just a container: a list item, not its list; a table row, not its table or `tbody`; a code block's `pre`.
* It scrolls the block to the middle of the screen and highlights it in the `==highlight==` colour, fading out over 2.5 s, with reduced motion too: only a colour changes, nothing moves. (At first, with reduced motion, it stayed 4 s and disappeared without fading; on a Windows computer with animation effects off, which reports reduced motion, it went out abruptly while it faded on the phone, since 0.67.1.)
* Only when the note is loaded (opened, or reloaded after a change elsewhere): leaving the editor does not scroll back.
* In-app navigation now keeps the `#…` part of a link (it kept the path and the query only).

**Show more.** Under all the results (notes, tasks and files), a "Show more" button when any kind has more than is shown. It asks again with 30 more of each kind (`limit`, up to 1,000), so the order stays exactly the same and the page does not jump. The number shown is in the address (`/search?q=kiwi&n=60`), so going Back from a note brings back the same list; typing a new search starts again at 30. This replaced "Only the first results are shown; add words to narrow the search".

* Asking again rather than for the next page (an offset) keeps it simple: the slowest search, `is:open` alone, sorts every task anyway, and the answers stay small.
* The button sets no `display` in CSS: that would override its `hidden` attribute (it did, for a while, under a single result).

## Renaming and moving notes (2026-11-26)

**Decision.** Tapping a note's name in the top bar (in view mode) opens a dialog to rename it, move it to another folder, or both (Requirements: 15). The server renames the file and rewrites the links to it in every other note.

**Tap, not double-click.** Phones have no double-click: a double tap zooms or selects a word. A single tap (or click) on the name is the same everywhere; on a desktop a dotted underline on hover, and a "Rename or move" tooltip, say it can be clicked. While editing it does nothing: Done comes first, so nothing unsaved is left behind. *Changed on 2026-12-10 (0.70.0):* it works while editing too; see "Renaming and deleting while editing".

**The dialog**: a native `<dialog>` with the name (selected, so typing replaces it) and the folder (the existing folders suggested as it is typed, see "Folder suggestions in dialogs"; a new one is created). Refused in the dialog, before anything changes: an empty name, `/` in the name (the folder field moves the note), a name starting with a dot, a note already at the new path, a note changed elsewhere since it was opened (the same version check as saving). A change of case only works, through a temporary name. Afterwards the note opens at its new address, which replaces the old one in the history (Back does not lead to a note that no longer exists), with a banner: "Renamed. Links updated in 3 notes." Unsaved edits kept on the device follow the note.

**`POST /api/note/rename`** with `{path, to, base}`, behind the session check, in the same queue as saves so nothing is written meanwhile. The index is brought up to date first, then:

* **Which notes may change**: those with a wikilink by the old or the new name, or a relative link to the note (`linkCandidates` in the index), and the note itself. Each is read from disk and checked with the resolution rules: the index only narrows the search.
* **Wikilinks to the note** get the shortest target that reaches it at its new path from that note: its name, or its name with as many folders as needed. `#heading` and `|text` are kept. `[[Garden plan#Layout|the beds]]` → `[[Vegetable garden#Layout|the beds]]`.
* **Wikilinks that would change by accident** keep their target: a new name shared with another note could take over `[[Ideas]]` links meant for that one; those are rewritten with the folder. Links to missing notes stay as they are, even if the new name now completes them.
* **Relative Markdown links to the note** are recomputed from each note's folder, special characters escaped (`%20`).
* **The moved note's own links**: when its folder changes, every relative link (images, attachments, notes) is recomputed so it still reaches the same file (`attachments/a.png` → `../../projects/attachments/a.png`), and its wikilinks are adjusted where the new folder's preference would pick another note. Renamed in its folder, nothing in it changes. Its attachments stay where they are, unless the dialog's option moves those only it uses: "Deleting or moving a note's attachments with it" (since 0.39.0).
* **Code is never rewritten.** Only lines the parser found links on are read (plus the next two, for a link whose text spans lines), so code blocks are never touched. On those lines, inline code is set aside before rewriting (`codeSpans`, the CommonMark rule: a run of backticks up to the next run of exactly as many, within a paragraph), so `` `[[Garden plan]]` `` beside a real link stays as written, with one or two backticks, and also when the code span continues on the next line. A lone or escaped backtick is text.
* Known imprecision: the parser does not count a line break inside inline code, so a link after a code span that spans two lines is reported one line early. Renaming reads the next two lines anyway; opening a search result or backlink at that link lands one line above it.
* Changed notes are written atomically, as saves are. One open in an editor on another device gets the usual "changed elsewhere" conflict on its next save; nothing is overwritten.
* The answer gives the new path and version, and the notes whose links changed. The rewriting rules are pure functions (`rename.ts`), tested on their own; the route has its own tests on a fresh copy of the sample notes each time.

**Empty folders** (2026-11-27): a move removes the folder the note leaves, and its parents, when they are left empty (`removeEmptyFolders`, as for deleting: see "Deleting notes"). A folder that still holds anything stays, its `attachments/` folder or hidden files included.

**Not yet**: renaming folders, undo (git covers it for now). Moving attachments came with the attachment manager, and moving a note's own attachments with it in 0.39.0 ("Deleting or moving a note's attachments with it").

## Query widget (2026-11-27)

One generic widget covers Todo and Query (Requirements: 27). Todo is `is:open`. Tags will be a widget of its own, since it counts tags rather than searching.

* **Syntax: a fenced block in the `query` language.** Its body is the query, as typed in the search box; its lines are joined with spaces. Settings go on the opening line: `title="…"`, `limit=` (1–100, default 10), `show=notes|tasks|files`, `sort=relevance|name|modified`. Other editors and GitHub show a readable code block. An unknown setting or a bad value is shown as an error in the card, never guessed.
* **Not the note's text.** A query block's words are left out of the index (markdown-parse.ts), otherwise a widget for `garden` would always find the note it sits in. Its `#tags` were never tags, being code. The index version went to 9, so existing indexes are rebuilt.
* **Rendering.** The renderer stays synchronous: it leaves a placeholder carrying the settings and the query (markdown.ts). Once the note is on the page, widget-view.ts fills each one from `/api/search`. The rows are the search page's own, compact (no snippets); notes sorted by `modified` show when they changed ("15 minutes ago", "yesterday 18:30"; see "When a note changed, in widgets"). The title and "More in search" open the search page with the same query and sort. Widgets refresh whenever view mode is shown again, including after editing.
* **Sort.** A new `sort` parameter on the existing `/api/search` route (no new route). The default stays as before: best match first when there are words, by name otherwise. The search page follows `&sort=` from its address but has no control for it.
* **Ticking tasks from a widget.** It reads the task's note, checks that the task's line still holds the same task (its text, as the index has it), changes that one character (tasks.ts) and saves with the version just read. If anything changed meanwhile, nothing is written: the widget refreshes and says so. A task in the note being shown reloads that note too, keeping the scroll position. Ticking stays out of the search page.

## Tags widget and is:note (2026-11-27)

* **Tags widget** (Requirements: 27): a fenced block in the `tags` language. Settings: `title`, `limit` (top-level tags shown before "Show all", default 20), `sort=count|name`. The body is empty for every tag, or one tag (`#garden`) for that tag and the ones nested under it. *Since 2026-11-30: zero or more tags to include and to exclude, see "Tags widget: include and exclude".* Each row is the tag's pill, linking to its search, and its number of notes; nested tags are indented under their parent. A nested tag counts for its parents too, once per note: a note with `#garden` and `#garden/veg` counts once for `garden`. Tags are shown lowercased, as indexed.
* **`GET /api/tags`**: every tag (and every parent of a nested one) with its number of notes. A new route under `/api`, behind the session like the others. The pinned lists in server.test.ts (top-level routes, public paths) are unchanged.
* **`is:note`**: every note, by name, narrowed by any other term. Without it, a query with no words, tags or attributes finds nothing, so a widget could not list "the latest notes" (`is:note` with `sort=modified`). `-is:note` finds files only: every file by name when alone, by name with words; with a tag or attribute nothing, since files have none (at first it found nothing at all, which felt broken). With `is:task` and the like, tasks are searched and `is:note` is ignored. It leaves files out, so with words it means notes only.
* A `tags` block's text is left out of the index like a `query` block's. The index version went to 10.

## Versioning (2026-11-27)

* **Semantic versioning, raised by hand.** The version lives in `package.json`. Each commit that changes the app raises it: the patch for a small change, the minor for each step of the initial development (with the patch back to 0). 1.0.0 marks the end of the initial development. Docs-only commits keep it. Started at 0.1.0. Nothing raises it automatically: no build step or git hook writes to the repository.
* **Where it shows.** The server reads it from package.json (shared/version.ts, built into the executable) and reports it in `/api/health`, which is public. The menu shows it at the end of Help's row, its last (until 0.35 "Markling 0.1.0" on a line of its own under Help; one row for both since 2026-12-02, small and muted like Due's counts, read out as "Markling version 0.35.1"), asking `/api/health` once per page load, so the client bundle carries nothing from package.json (importing it there put the whole file, dependencies included, into the page's script). `scripts/build-image.sh` tags the image with it by default. `MARKLING_VERSION` is gone: the version is the code's, not the environment's.

## New notes and templates (2026-11-27)

* **Templates live in `/data/templates/`, next to `notes/`, not inside it.** They are not indexed, so a template's tasks, tags and words never show up in searches or widgets (its `{{date}}` tasks would otherwise be found). Markling only reads them; they are edited on disk for now. One Markdown file per template, named as shown; only files directly in the folder, no symbolic links in the list, never a path outside it.
* **Placeholders:** `{{title}}`, `{{date}}` and `{{date±N}}`, `{{time}}`, filled on the server (dates in its `TZ`, like `today` in searches). Anything else in `{{ }}` stays as written: no scripting (Requirements: 28). `{{weekday}}` came with the journal (see "Journal").
* **Default tags are written in the templates** (Requirements: 18), not set in `config.yaml`: one place for what a new note starts with, and one setting fewer. A first version had `default_tags` in `config.yaml` and a `{{tags}}` placeholder; it was dropped. Tags for every new note go in `Default.md`.
* **`Default.md` is the default template**, a name with a meaning: when it exists, it is first in the dialog and chosen at first, and notes created by opening a link to a missing note start from it. "Blank" (the built-in `## {{title}}`, `#` until 0.63.2) stays in the dialog, last, for a note without the default's content. Without `Default.md`, Blank is the default. On the first start (no templates folder yet), the folder is created with a `Default.md` equal to the built-in blank: new notes look the same, but the file to change them is there to find. Only then, so a `Default.md` deleted on purpose never comes back. The sample one (samples/templates) adds `#inbox`, as an example.
* **New note** is a `+` in the top bar. Its dialog asks for a name, a folder (the open note's, at first, with the existing folders suggested) and a template: Default, the others, then "Blank (no template)" last, after a separator. Phones draw their own list and ignore option styles, so Blank is told apart by its label and place (greyed and italic where the browser allows). **Create writes the note at once** and opens it in the editor: unlike opening a missing link, which creates the note only at its first save, the note was asked for and already has content. The server fills the template (`GET /api/template`), and the note is created with the ordinary save (`PUT /api/note` with no base), which refuses a note already there: one creation path, no new write route. `GET /api/templates` lists them. Both are under `/api`, behind the session; the pinned lists are unchanged.

## Folder suggestions in dialogs (2026-12-02)

* **Our own list, not `<datalist>`** (folder-suggest.ts), under the Folder field of the New note, Rename and attachment dialogs. The native list looked different in every browser, could not be styled, and on phones was a plain grey menu. The new one is drawn like the editor's tag and link suggestions: the app's font, 44px rows, the typed part in bold, the one chosen with the keys in the accent colour, and at the right each folder's number of notes (of files, for attachments).
* **What:** for notes, every folder holding notes and every folder above one, counting the notes under it too, as `folder:` finds them. On focus, all of them; once something is typed, those containing it, ignoring case: starting with it first, then with a level starting with it (`cli` finds `work/clients`), then the rest, each by name. A new folder is still typed freely.
* **Keys:** arrows move, Enter takes the highlighted folder (or submits, when it is already what is typed), Escape closes the list and not the dialog, Tab leaves. A combobox for screen readers (`role="combobox"`, `aria-activedescendant`).
* **Placed** fixed to the screen under the field, as wide as it, so the dialog does not clip it; above the field when there is more room there, as with a phone's keyboard open.
* **A capital first letter on phones** (2026-12-03, 0.46.5): the Name and Folder fields of the New note and Rename dialogs, and the Folder field of the attachment dialog, have `autocapitalize="sentences"` (it was off for the folders, unset for the names), so the keyboard starts with a capital: notes and folders are mostly named that way. The suggestions ignore case, so a lowercase folder is still found. A file's name stays `off` (`photo.jpg`).
* **Names start with a capital** (2026-12-03, 0.46.5), notes and folders alike: the sample folders are `Projects`, `Recipes` and `Work` (were lowercase), and the examples in Help, the README and Requirements follow (`folder:Projects`, `[[Work/Ideas]]`). Attachments keep the names they come with. Searches ignore case, so this is a matter of style, not of what is found.
* **`Attachments`, capitalized** (2026-12-03, 0.46.6), like the other folders: attaching puts files in `Attachments/` next to the note (was `attachments/`), and so do moving a note with its attachments and the attachment manager's folder suggestions. A folder already there named `attachments` (any case) is used instead, so existing notes folders never get a second one beside it, and it counts as the note's own everywhere: embeds prefer it, the Delete and Rename dialogs do not name it, a note moved takes the subfolders inside it along. The server picks the folder (`attachmentsDirName`) and the upload's answer says which, so the link inserted matches it. Nothing is renamed on disk: links already written keep working as they are.

## Tag suggestions in the editor (2026-11-27)

* **CodeMirror's own autocompletion** (`@codemirror/autocomplete`, already installed as a dependency of the Markdown language package; now a direct one). Only Markling's source runs (`override`), so no other suggestions appear.
* **When:** right after `#` where a tag can start (the same rule as the parser: not glued to a letter, digit, `&`, `/` or `#`), and not in code, links' text, addresses or HTML (tag-completion.ts, from the editor's syntax tree). A lone `#` at the start of a line is not suggested yet: it may become a heading; `#g` there is. The toolbar's tag button opens the list too.
* **What:** every tag in the notes, from `/api/tags` (as the Tags widget), fetched once when the editor opens; lowercased, as indexed. Matches are ranked by CodeMirror, then by use (a boost growing with the number of notes), with the number of notes beside each. Rows are 44px tall, in the app's font and colours. Offline, no suggestions: typing works as before.

## Bottom bar on phones (2026-11-27)

* **Why:** with New added, the top bar held the title and five buttons on a note (Edit, New, Search, Home, menu): little room for the note's name, and no room for more. Requirements 32 asks for bottom navigation on phones anyway.
* **Phones (narrower than 768px):** the top bar keeps the title and the page's own buttons (Edit; Done, which saves, while editing). Home, Search, New and Menu move to a bar at the bottom, each a quarter of the width and 52px tall (as the top bar), icons only: the four are familiar, and their names are there for screen readers and as tooltips (the first version had them under the icons, which only took room). The current page's is in the accent colour. The bar is fixed at the bottom, and the page's end stays above it. Like the formatting toolbar, it ignores `env(safe-area-inset-bottom)`: Android Chrome reports the navigation bar's height there although the page ends above that bar, which left an empty strip under the buttons (seen on the developer's phone). The menu opens above it, from Menu.
* **Hidden** while a note is edited (the formatting toolbar sits at the bottom then) and while a field on the page has focus (the search box, for example), where the on-screen keyboard would lift it over the results. Since 0.9.3, while the on-screen keyboard is open rather than while a field has the focus: on Android, closing the keyboard (Back, or its collapse key) leaves the focus in the search box, so the bar stayed hidden and the search page had no way out but a result. `keyboard.ts` sets `keyboard-open` on the root while a text field has the focus and the visual viewport is more than 150px shorter than the tallest seen at that width (the keyboard shrinks it on Android and iOS alike; the browser's own bars change it by less).
* **Desktop (768px and wider):** unchanged, everything in the top bar.
* **Today** joined the bar with the journal (see "Journal"): five buttons, each a fifth of the width.
* **Installed app:** confirmed on the developer's Android phone (2026-11-30, 0.16.0, NAS staging): the bar sits directly on the navigation bar, with nothing below it and nothing covered.
* Also: a deeper shadow under the top bar, and more space between it and the page.


## Deleting notes (2026-11-27)

* **Where:** a bin icon in the dialog that opens when you tap the note's name (view mode only; while editing too since 0.70.0, see "Renaming and deleting while editing"), at the far left of the row with Cancel and Rename, away from Rename. It is outlined in the danger colour, and named "Delete note…" for screen readers and in its tooltip. The dialog is now called "Rename, move or delete", as is the name's tooltip. The top bar has no room for another button (see "Bottom bar on phones"), and deleting is rare, so it does not need a button of its own. An icon, not a "Delete note…" label, so the three buttons fit in one row on a phone (with the label, Rename wrapped onto a second row).
* **Confirmation:** a modal of its own, "Delete this note?", with the note's name and folder, "This cannot be undone", and, when other notes link to it, how many do and that their links will show as missing. When this device keeps unsaved changes for the note, it says those go too. **Cancel has the focus**, so Enter or a stray tap deletes nothing. Delete is drawn in the danger colour.
* **`DELETE /api/note?path=…` with `{base}`**, behind the session check, in the same queue as saves and renames. `base` is the version shown. When the note changed elsewhere since, nothing is deleted, and 409 returns the current version, as for a save. The modal then says the note was changed elsewhere and was not deleted. The index forgets the note at once (a re-scan).
* **Only the note's file goes**, and **no empty folder is left behind**: its folder, then each parent up to the notes folder (which always stays), is removed when the deletion leaves it empty (`removeEmptyFolders` in notes.ts, also used when a note is moved out of a folder, and for deleting attachments later). A folder holding anything, hidden files included (`.git`, `.DS_Store`), stays: Markling ignores those files but never deletes them. Its attachments stay (unless asked: "Deleting or moving a note's attachments with it"), so their `attachments/` folder and the note's folder stay with them. Links to it in other notes are not touched: they show as missing, and opening one creates the note again (Requirements: 13). Unsaved edits this device kept for it are removed.
* **Afterwards** Home opens with a notice, "Deleted "Garden plan" in projects.". Home replaces the note's address in the history, so Back does not lead to a note that no longer exists. Back would only offer to create it again.
* **No trash, no undo** for now. git covers it, as for renames. Deleting the attachments only the note uses, when asked: "Deleting or moving a note's attachments with it" (since 0.39.0).

## Home is a note (2026-11-27)

* **`Home.md` at the top of the notes folder** is shown at `/`, in view mode like any other note: Edit, widgets, ticking tasks and backlinks all work there. Its own address (`/Home`) works too. A magic name, like `Default.md` among the templates, not configurable for now (it could become a setting in `config.yaml`, next to the journal folder). The path and the first content are in `src/shared/home.ts`, shared by the server and the client.
* **Not renamed, moved or deleted from Markling.** On Home the note's name in the top bar is plain text, not the "Rename, move or delete" button, and the server refuses `POST /api/note/rename` and `DELETE /api/note` for it (403, `home`). Another note may still be renamed to `Home` when there is none. On disk it can be changed like any file.
* **Its first content:** a heading, a query widget for the 20 notes changed last (`is:note`, `sort=modified`), and the Tags widget. Written when the notes folder is created on a first start (storage.ts), and in the samples. Only then, as for `Default.md`: Markling never writes it again by itself.
* **Missing** (deleted or renamed on disk, or an instance from before this): `/` says there is no home note and offers to create it with that content, in one tap (the ordinary save, `PUT /api/note` with no base). It does not open the editor on the blank template, as a missing note's address does.
* **The list of every note by folder is gone** from Home. The search page covers it (`is:note`, sorted by name).
* **Home is not listed in its own "Recently changed".** Rather than a query term to leave one note out, **every query widget leaves out the note it sits in** from its notes: a widget always shows what is elsewhere, and the reader is already on that note. Its tasks still show (a Todo widget on a dashboard lists the dashboard's own tasks too), and so do its files. The widget asks the search for one row more than its limit, drops its own note, and cuts back to the limit (`rowsShown` in widgets.ts), so it still shows as many rows. The search page, which sits in no note, is unchanged.

## Attaching files (2026-11-27)

* **Where files go: one `attachments` folder per note folder** (Requirements: 29), shared by the notes in it. Chosen over one global folder (name clashes, `image.jpg` from every phone, long links from deep notes, notes and files far apart) and one folder per note (many small folders, renaming a note must rename its folder too, files shared between notes are awkward, not what Obsidian does). It is Obsidian's "In subfolder under current folder", keeps links short, and copying a folder copies its files. Known weakness: a note moved to another folder leaves its files behind (its links are rewritten and still work); the attachment manager (Requirements: 30) or the rename dialog may offer to move the files only that note uses.
* **`POST /api/attachment?note=…&name=…`, the body being the file's bytes** (not a form: no parsing, streamed to disk). Behind the session check like every `/api` route; the pinned route table and public paths are unchanged. The note need not exist yet (a new note being written): its folder and `attachments/` are created. Answers 201 with the final name. The checks are those of a save (`resolveWritablePath`): never out of the notes folder, through `..` or a symbolic link.
* **Names** (attachments.ts): the browser's file name, without folders, control characters and `<>:"|?*` (refused by Windows and SMB shares, so replaced with `-`), without leading dots (hidden from Markling) and trailing dots and spaces, at most 120 characters keeping the extension. `.md` is refused: it would become a note. A name already taken gets a number, `photo 2.jpg`, as in the requirement: nothing is ever overwritten.
* **Writing:** the bytes go to a hidden temporary file in the notes folder first, outside the write queue, so a slow upload does not hold up saves. Choosing the free name and renaming the file into place happen in the queue, so two uploads of `image.jpg` at once get `image.jpg` and `image 2.jpg`. 100 MB at most: refused at once when the size is announced, and checked again once written. The index re-scans, so the file is found in search at once.
* **In the editor:** paste and drop anywhere in the note; on phones also the paperclip at the end of the formatting toolbar (Requirements: 33), which opens the system's picker (camera included on phones). On desktop the same paperclip ends the desktop formatting toolbar (since 0.49.0; before, without a toolbar, it sat in the top bar beside Done while editing). When a paste holds text as well as files, the text is pasted: office apps add a picture of the copied text.
* **The link goes where the file was put**, even when the note is edited meanwhile: the place is moved through every edit (editor.ts, `Insertion`), and text typed there stays after the link. An image gets a line of its own; another file goes inline, spaced from the words around it. Several files are uploaded one after another, each link after the previous one.
* **Links** (shared/links.ts, `attachmentMarkdown`): relative, `attachments/` then the name, with spaces and the characters that would break a Markdown link percent-encoded (`%20`, `%28`); accents are kept, as Obsidian writes them. Images by extension (png, jpg, jpeg, gif, webp, avif, svg, bmp), with their name without the extension as the alternative text. HEIC is not shown as an image: most browsers cannot.
* **Progress and errors** in a banner of their own above the note, apart from the save and conflict messages: "Attaching "photo.jpg" (1 of 3)…", then what failed and why. A failed file inserts nothing. **Done waits** for the uploads, so their links are saved before view mode. Offline, attaching fails with the usual message: offline support (Requirements: 34) covers quick notes only.

## Attachment manager (2026-11-27)

* **Where:** `/settings/attachments`, "Attachments" at the top of the menu. Under the already reserved `settings` segment, so no note address changes (a top-level `attachments` segment would have taken `/attachments/…` from the notes folder's own `attachments/` folder). Mobile first: one row per file, a full-width touch target.
* **The list** (`GET /api/attachments`, from the index after a re-scan, so files added or removed by other tools are listed as they are): every file in the notes folder that is not a note, as Requirements 30 says, wherever it is, not only in `attachments/` folders. Each row shows a 48px tile (the image itself, loaded lazily, or the extension), the name, the folder, the size and the notes using it, or "Unused" in the danger colour. Above: a filter by name or folder (on the page, no request), All / Unused with their counts, and the sort (folder and name, largest first, latest first). A summary line gives the count and total size, and those of the unused files.
* **One file** opens a dialog: the image (or nothing), size and date, Open (the file itself, in a new tab), the notes using it (links), and the same Name and Folder fields as a note's Rename dialog (folders suggested: those holding files, and `attachments/` of every note folder), with the bin at the left. Rename, move and delete in one place, as for notes.
* **Renaming or moving** (`POST /api/attachment/rename`, `{path, to}`): the server moves the file, removes the folder left empty, and rewrites the links to it in every note using it (rename.ts, `rewriteFileLinks`: the same rules and code as a note renamed, refactored into `editLinkLines` and `rewriteMarkdownLinks`). The new name must already be safe (attachments.ts, `validAttachmentPath`): the dialog says so rather than changing it silently. A taken name is refused, never overwritten; a change of case only works. Not a `.md` name.
* **Deleting** (`DELETE /api/attachment?path=…`): asks first, Cancel focused, naming the notes that use it (their links will show as missing). Only that file, and the folders left empty. Never a note: that route refuses `.md`, and notes have their own, which checks the version.
* **Search results and query widgets** link a file to its dialog in the manager (`?file=`), no longer straight to the file: from there it can be opened, renamed or deleted, and its notes seen.
* **No version check** for files, unlike notes: they are not edited in Markling, and a file replaced on disk keeps its path, which is what rename and delete act on.

## Journal (2026-11-27)

* **Folder `Journal`, capitalised**, like the folders people make themselves, set by `journal.folder` in `config.yaml` (Requirements: 26). `config.yaml` is read again at every use (settings.ts): a tiny file, and a change applies without a restart. A missing or invalid file or value falls back to the default with a warning in the log, once; a folder must stay inside the notes folder (no `..`, no hidden segments). YAML is parsed with Bun's own parser, no new dependency.
* **An entry is a note directly in the journal folder named by a real date** (`2026-11-27`; not `2026-02-30`, not in a subfolder). Anything else in the folder is an ordinary note. One rule (shared/journal.ts) for the server and the client.
* **Not every day has an entry, and none is made for an empty day.** Today opens `Journal/<today>`; a missing entry opens in the editor with the template, as any missing note does, and the file is written only at the first save of something typed. Done without typing leaves no file. Today is the server's date (`GET /api/journal`, in its `TZ`, like `today` in searches), so a phone in another time zone gets the same entry as the searches.
* **Today opens the entry in the editor** (since 0.43.1), an existing one too: Today is for writing in the journal, so a tap less. Its Done leads to view mode as usual, and without Discard (it is not a new note). Unsaved changes from an earlier visit are offered first, as in view mode, rather than covered by the editor. A day opened from the calendar, a link or the address still opens in view mode.
* **Previous and next skip the gaps.** In view mode an entry shows, above the text, a link to the closest earlier entry and the closest later one that exist, with their dates, computed from the note list the view already loads. On phones they sit at the two ends of the row, under the thumbs; on wide screens (768px and up) side by side in the middle of the column, where they are easier to find on a long line (2026-12-02). A day without an entry (today before writing) has them too. Hidden while editing. No calendar view for now.
* **`Journal.md`, a magic template name**, like `Default.md`: used for every journal entry, however it is opened (Today, a wikilink, the address), because the server picks the template from the path (`GET /api/template?path=…`). Its `{{date}}` and `{{weekday}}` are the entry's day, not the day of writing: yesterday's entry, written this morning, says yesterday. `{{time}}` stays the time now. It is still listed in the New note dialog, as an ordinary template.
* **The built-in journal template:** `# {{weekday}} {{date}}`, `#journal` (searches and widgets can find entries by tag, wherever the folder is), a query widget with the open tasks due by that day (`is:open due<={{date}}`, so overdue ones too), and `## Notes`. *Changed on 2026-12-03 (0.46.12):* the widget is gone. A query runs when the entry is shown, so an old entry listed the tasks open now, not those due on its day, and once they were done it showed nothing; the menu's Due item already shows what is due. A `Journal.md` already written keeps it until edited by hand. Written as `Journal.md` on the first start, with `Default.md`, and used when it is missing. Weekday names are in English, like the rest of the interface.
* **Today in the bars**, a calendar page with today's day of the month on it (since 0.23.1; this device's date, drawn with the bar, in the page's font at 600), as phone calendar apps show today, so it reads as "today" and not as the calendar, which Journal in the menu keeps (a plain page): in the bottom bar between Home and Search, and in the top bar after New. It is highlighted on today's entry. A button, not a link: the address depends on the server's date and the folder, asked for at the tap. No `/today` address for now; the PWA's shortcuts may want one later.
* **Samples** moved from `journal/` to `Journal/`, and `samples/templates/Journal.md` is the built-in template.

## Broken links and missing files (2026-11-27)

* **Two query terms in the `is:` family**, so they work in the search box and in widgets alike (`is:broken` in a query widget on Home keeps an eye on it). Not `missing:files` or `has:missing`: those are attribute syntax, and `[missing: …]` or `has:missing` already mean an attribute called `missing`. They filter notes, like a tag, and combine with everything: words, tags, `-` (`-is:broken`), and tasks (`is:open is:unresolved`: the open tasks of those notes).
* **`is:broken`: real breakage.** An image or link to a file that is not in the notes folder (`files` table), or a relative Markdown link to a note that does not exist (`notes` table): usually a file moved or deleted outside Markling, or a typo. Plain SQL on the `links` table, through the unique paths' indexes.
* **`is:unresolved`: wikilinks to notes not written yet**, kept apart because they are usually on purpose (Requirements: 13: opening one creates the note). Resolved as the client resolves them (resolveWikilink), but without its cost per link: a name alone exists when a note has that `name_key` (indexed; any case, as the client falls back to); a link with a folder is checked in code against the few notes of that name. Wikilinks to files (Obsidian's `[[photo.png]]`) are not supported, so they count as unresolved.
* **One row per note, not per link**, like a tag search: the snippet is the line of the note's first such link, then `→` and where it points (marked), as an image's line may show no text at all; the result opens the note at that line. A note with several shows the first; fixing it shows the next.
* **Cost**, measured with `scripts/bench-index.ts` on 20,000 notes (no broken links in that set): `is:broken` 32 ms, `is:unresolved` 250 ms (every wikilink is checked), `is:open is:unresolved` 430 ms, in line with `is:open` (380 ms) there. Nothing is stored: no index change, no schema version.
* **The attachment manager's Missing filter**, beside All and Unused, with its count: every file linked to but not there (`GET /api/attachments` now also answers `missing`), by folder and name (no size or date, so the sort list is hidden), each with "Linked from" and the notes, each opening at the line of its first link to it, to fix it there or put the file back. Not clickable as a whole: there is nothing to rename or delete. A `?file=` address for a missing file opens this filter on it. On phones the three choices share the width, in a smaller size, so they fit in one line.

## Slate palette (2026-11-27)

* **Why:** the first greys had a clear blue cast, which made the interface cold and the saturated blue (`#4677b8`) and red (`#c0392b`) loud next to it. Two palettes were compared on the real app (a preview note in light and dark): "Paper", warm stone greys on an off-white page with an ink blue and a brick red, and "Slate". Slate was chosen: it keeps a white page and changes the look least, while every colour gets calmer.
* **Greys:** near-neutral, with only a trace of cool: text `#25272a` / `#e3e4e6`, page `#ffffff` / `#151617`, surfaces `#f4f5f6` / `#1d1f21`, borders `#d9dbde` / `#3a3d41`. Muted text keeps its contrast (5.2:1 light, 6.8:1 dark).
* **Steel blue** for the accent, links and tag pills (`#4a6d8c` / `#8aa9c6`): 5.4:1 on white, better than before. **Muted red** for danger and overdue dates (`#b04a3e` / `#dc8577`, 5.4:1 / 6.6:1). A softer yellow for highlights.
* **Code colours** softened to match (a dusty violet, a sage green, an ochre...), each at least 4.5:1 on the code background in both themes; two light ones (numbers, comments) were darkened to get there.
* **The app icon** follows: `#25272a` behind the M, the steel blue for the cursor line; its PNGs were made again. The browser toolbar's dark colour (`theme-color`, `BAR_COLOR` in theme.ts) is the new dark top bar, `#1c1d1f`.
* Only the variables at the top of styles.css changed: every colour still comes from them.

## Noticing changes made elsewhere (2026-11-27)

Requirements 6: a note open here and changed on another device, or by another tool, is noticed without waiting for a save, and nothing on screen is ever replaced without asking.

* **When:** when the app returns to the foreground, when the connection comes back, and once a minute while a note is on screen. Not while the app is hidden or offline, not while a save is on its way (its answer changes the version), and not for a note that does not exist yet and is not being edited.
* **How:** `GET /api/note/version?path=…` answers the note's version alone (the content hash, as saves use), or 404: cheap enough to ask every minute. Under `/api`, behind the session; the pinned lists are unchanged. An answer is dropped if a save, an edit or a reload happened here while it was on its way, so a slow answer never reports this device's own save as a change.
* **View mode:** a banner, "This note was changed somewhere else", with **Show the latest**; the rendered note stays until then. A note deleted elsewhere gets a notice without a button: what is shown is the last version this device saw.
* **Editing, nothing unsaved:** the same banner; Show the latest loads the other version into the editor. If something was typed in the meantime, it becomes the conflict below instead.
* **Editing, unsaved changes:** the conflict banner at once (Keep my version, Use the other version), as if a save had found it, instead of waiting for the next save. Saving pauses meanwhile (`NoteSaver.reportConflict`). A note deleted elsewhere while editing is that same conflict, whether or not anything was typed. Keeping my version without having typed anything saves what the editor shows (it used to save an empty note in that case, which no save could reach before).
* **Each other version is reported once**, not at every check; a further change is reported again.
* **Widgets** in view mode refresh when the app returns to the foreground: with the app left open on Home or a dashboard, their results stay current. Not every minute: results moving under the reader's finger would be worse. They refresh again when the connection comes back. **A refresh that fails keeps the results shown** and tries once more three seconds later (0.10.2): Firefox for Android fires the return to the foreground before its network is usable, so every widget showed "The server cannot be reached" for a moment. Only a widget that has never shown results shows the error.
* Shared later with the service worker's background sync (later.md, "Save unsaved edits in the background").

## Widget rows open notes at the top (2026-11-27)

* **Why:** widget rows first opened their note at the line the search found (`#L…`), like the search page. On Home or a dashboard, where a widget is a list of notes to go to, landing in the middle of a note, with a line highlighted, was not convenient.
* **Now:** a row opens its note at the top by default, notes and tasks alike. `open=line` on the block's opening line brings back the line, for a widget where it helps (a Todo list over long notes). Any other value is an error shown in the widget, like the other settings.
* The search page keeps opening at the line: there the line is why a note was found. "More in search" leads there too.
* **When notes last changed** (2026-12-04, 0.52.0): a note's row says it ("2 hours ago") by default only with `sort=modified`, where it explains the order. `changed=yes|no` overrides that either way: a list by name that still shows what is fresh, or a "latest" list that is only links. A setting with yes/no rather than a flag, like the others (`name=value`). Notes only: file rows have no date in the search results.

## Help dialog (2026-11-30)

* **Where:** "Help" at the bottom of the menu, with the version at the end of its row. A dialog, not a page: no address changes, so the page under it (a note being read, a search) stays as it was, and closing it (Close or Escape) returns there.
* **Mobile first:** one section per topic, closed except the first (Writing), so the list of topics fits a phone screen; the dialog scrolls inside the screen. Only one is open at a time (`<details name>`): opening one closes the other, so the dialog never grows into a long page. Rows wrap, the syntax over its meaning on phones.
* **Drawn like the search page's examples** (2026-12-03, 0.46.3): each row is the syntax in a pill (as tags and attributes are in notes) with what it does under it, small and muted, as the empty search page shows its searches to try; two columns where there is room. The dialog is 48rem wide on desktop (was 36rem, so one long column), still the screen's width less a margin on phones, where the rows stay one column.
* **Settings in use** *(dropped 2026-12-04: the Settings page shows and changes them)* came from what the client already asks for (`/api/journal`, `/api/templates`): no new API path. Today is the server's (its `TZ`); when it differs from the device's date, the dialog says so, since it decides `today` in searches and the journal.
* **Kept in sync by hand** with the README (search syntax, widget settings, placeholders): the README is the full reference, the dialog a short one (`src/client/help.ts`).
* The menu holds more than account settings now (Attachments, theme, Help), so "User menu" became "Menu", with a three-line icon.
* **Every dialog closes on a tap outside it** (the backdrop), as with Escape: a `cancel` event, then `close`, so no dialog loses anything Escape would not. One listener for all dialogs (`closeDialogsOnTapOutside` in dom.ts); a tap counts only when it starts and ends outside the dialog, so selecting text in a field and releasing outside does not close it. `closedby="any"` would do it natively, but not every browser has it yet.

## Journal off by default, and its calendar (2026-11-30)

* **Off unless configured:** the journal used to be always on, in `Journal`. Now it is on only when `journal.folder` in `config.yaml` names a valid folder; an invalid one turns it off, with a warning in the log, rather than silently using another folder. `/api/journal` answers `folder: null` while it is off (today is still there: the Help dialog shows it). The first start still writes `Journal.md` among the templates, so it is ready when the journal is turned on.
* **While off:** Today (top and bottom bar) and Journal (menu) are hidden, entries have no previous/next links, and a note named by a date starts from the default template like any other. The client learns the state from `/api/journal` at every navigation and toggles a class on the page's root (`journal-on`), so buttons already on screen follow; until the first answer, they stay hidden rather than appear and vanish.
* **Journal page:** `/calendar` (until 0.22 `/settings/journal`, which still leads there: see "Journal calendar out of settings"). A month at a time, Monday first, centred and no wider than 26rem: seven 44px columns fit a 375px phone. Days with an entry are filled with the accent colour, today is outlined. Every day is a link to its entry, so a missed day can be written afterwards; the file is created only once something is written, as with Today. The month is in the address (`?month=2026-11`, replaced, not pushed), so going back from an entry returns to the same month. Entries come from `/api/notes`, which the client already uses: no new API path.
* With the journal off, the page shows how to turn it on instead of a calendar.

## Discarding a new note (2026-11-30)

* **Why:** a note is saved as it is typed, and New note creates the file at once, so a note started by mistake (or a journal entry not wanted after all) could only be removed afterwards, from the Rename dialog. While editing, the top bar had only Done (and Attach).
* **What:** while editing a new note, a bin button beside Done discards it. "New" means the New note dialog just made it, or the note did not exist when editing began (a journal entry, a link to a missing note). Existing notes have no Discard: their edits are already saved, and undo covers mistakes.
* **How:** the saver stops (no more saves or retries) and drops the draft; a save already on its way is waited for, and if any save created the file, it is deleted with that version (refused if it changed elsewhere, as for Delete). Untouched, it goes at once; with something written, a confirmation first. Files attached meanwhile stay, listed as unused by the attachment manager.
* **Where to:** back to the page before. The app marks the history entries it pushes (`{ inApp: true }`), so going back never leaves Markling: a note opened directly (a link, a reload) returns to Home instead.

## Keyboard shortcuts (2026-11-30)

* **Rule:** nothing that the browser or the system keeps (Ctrl+N/T/W, Ctrl+Tab…), nothing people expect the browser to do (Ctrl+F, P, R, L, D, H, J, zoom, Alt+arrows), and no Alt or Option shortcuts (Firefox's menus on Windows and Linux; Option+letter types accents on a Mac). "Mod" is Ctrl, or ⌘ on a Mac, where Ctrl+letter moves the cursor in text fields.
* **Away from the editor** (`shortcuts.ts`): single keys, as on GitHub and Gmail: `/`, `?`, `n`, `e`, `t`, and `g` sequences (`g h`, `g j`, `g s`, the second key within 1.5 s). Only when not typing in a field, not editing, with no dialog open and no modifier held, so they never take a letter from the user. `t` and `g j` do nothing while the journal is off. Mod+K opens search from a field too, but not in the editor, where it inserts a link.
* **In the editor** (`editor.ts`, ahead of CodeMirror's defaults): Mod+Enter and Escape are Done (the tag suggestions' own keymap comes first, so Escape closes them before leaving); Mod+S saves at once and keeps the browser's "Save page" away, for the habit; Mod+B, Mod+I, Mod+E and Mod+Shift+X wrap or unwrap the selection in `**`, `*`, `` ` `` or `~~` (Mod+Shift+X as in Slack and Teams; Mod+Shift+S, Notion's, is Firefox's screenshot) (the stars around the selection are counted, so italic inside bold works); Mod+K makes a Markdown link (a selected address becomes its target). CodeMirror's Mod+I (select the enclosing syntax node) and Mod+Enter (insert a blank line) give way.
* **Phones:** nothing changes; the formatting toolbar is the way there.
* **Accessibility:** WCAG 2.1.4 asks that single-character shortcuts can be turned off. Markling is personal and the keys are inert while typing; a setting to turn them off can come if it is ever shared.

## Installable app (PWA) (2026-11-30)

Requirements 31. Tested on the staging container on the NAS, over HTTPS.

* **Two top-level routes**, `/manifest.webmanifest` and `/sw.js` (`src/server/pwa.ts`), added to the pinned route table in server.test.ts. A service worker controls only the pages under its own folder, so it must be served from `/`; `/api/sw.js` with a `Service-Worker-Allowed: /` header would have worked too, but is less usual and would have put app code among the API paths. The manifest is public because browsers fetch it without the cookie. Neither carries content: the script is fixed, and the manifest only names the icon routes. Both are `no-cache`. The manifest link is added by the inline script in index.html, like the icon links (Bun's HTML bundler).
* **Manifest:** standalone, starts at Home (`/`), the icon's slate as the splash colour (the same in both themes). Icons (App icon): with a custom `icon.png`, that one alone at its real size, read from its header (it is not resized); with only `icon.svg`, that one, which some phones cannot install (README says to add a PNG); with neither, the default SVG, a 512px PNG and a maskable 512px PNG. The custom PNG is not marked maskable: Android may show it on a white circle, but never cuts it.
* **Service worker source:** `src/client/sw.ts`, type-checked with the rest (`/// <reference lib="webworker" />`). It is one self-contained function; the server writes its source (`Function.toString()`) into the script and calls it with the worker's scope and the version. That needs no separate bundle in the build and works in the compiled executable (its minified source stays self-contained; checked on the built image). pwa.test.ts runs the script against stand-ins for the worker's globals, so it fails if the function ever uses anything from outside.
* **What it keeps:** only the app itself: the shell page, its scripts and styles, the fonts, and chunks such as the editor once used. Never `/api`: notes, attachments, the index and everything else from the data folder stay behind the session check and are never stored by the worker (Requirements: 37); the notes kept for reading offline are stored by the page (Reading recent notes offline). One cache per version (`markling-<version>`): the version is in the script, so each release installs a new worker, which deletes the old caches. On install it keeps the shell and the files it links to, the scripts those import, and the fonts, so the app opens offline even right after an update (see below).
* **Network first.** Online, every file comes from the server, so the app is never an old version and the development server is unaffected. The kept copy is used when the request fails or the server does not answer within 5 seconds (a sleeping NAS), and any page address opens the kept shell. What the shell then shows offline is the "Cannot connect" screen, with a quick note (below, "Quick notes offline").
* **Only with a session.** The worker is registered once the server says this device is logged in. Logging out, an ended session and the login screen wipe the device (wipe.ts, Clear-Site-Data), worker and caches included, so a device without a session keeps nothing. Browsers allow service workers over HTTPS and on localhost only, so the development server opened over the LAN has none.

## Tags widget: include and exclude (2026-11-30)

* **What:** the body of a ```` ```tags ```` block lists zero or more tags, separated by spaces, commas or lines. `#garden` includes that tag and the ones nested under it; several includes mean any of them. `-#garden/archive` excludes that tag and the ones under it, and wins over an include, so `#garden -#garden/archive` works. Only excludes: every other tag. Empty: every tag, as before. `#` is optional, as before (`garden`, `-garden`), and duplicates are dropped.
* **Same `-` as the search syntax** (`-#garden`), so the widget reads like a query, but it stays a list of tags, not a query: no words, attributes or `is:` (they are reported as errors in the widget).
* **Tree:** a tag whose parent is left out (included alone, or its parent excluded) moves to the top level instead of disappearing.
* **Numbers are not recomputed:** a parent's count is the index's (notes with the tag or any tag under it, once each), so it still counts the notes of an excluded child. Recounting would need the notes, not just the counts, for little gain.
* **Empty result:** "No notes tagged #a or #b." with includes; "No tags left." when excludes removed every tag.
* **Title link** (added the same day): the title opens the search for the notes with the widget's tags, as a query widget's title does. Search gained two terms for it, useful on their own too: `#garden,work` (any of these tags; `#garden,#work` works as well) and `is:tagged` (notes with at least one tag). The widget becomes `#garden,work -#garden/archive`, or `is:tagged -#journal` with only exclusions, or `is:tagged` (`tagsWidgetQuery` in widgets.ts). A general `OR` between any terms was considered and left out: alternatives inside one tag term cover the need without precedence rules to explain. *Reversed on 2026-12-10 (0.69.0):* see "OR and parentheses in search". The search is about notes and the widget about tags, so a note with an excluded tag is left out of the search even when it also has a shown one.

## Embedding files by name (2026-11-30)

* **Syntax: Obsidian's `![[file]]`**, so notes written there keep working (Requirements: 12). `![[file|alt text]]` sets the alternative text, or a link's text. A number after `|` (`|300`, `|300x200`) is a size in pixels, as Obsidian reads it, rather than alternative text "300". One line, no brackets inside, a target that is not empty; not in code, and `\![[…]]` is a `!` then a wikilink. Paths from the top of the notes folder (`/projects/…`) are not built (decisions: "Paths from the top of the notes folder: not built").
* **Resolution: the wikilinks' rules** (links.ts: `resolveWikilink` and `resolveEmbed` share `findByName`), among the files that are not notes, names with their extension: the only file with that name, or the path, or the only path ending with it; exact case first. When several files share a name, the note's folder wins, then its `attachments/` folder, then the one nearest the top. The second preference is Markling's own: attaching puts files in `attachments/` next to the note (decisions: Attaching files), so without it `![[seedlings.png]]` in `projects/Plan` would tie between `projects/attachments/` and `journal/attachments/` and pick by alphabet.
* **Only files, never notes.** Obsidian's `![[Note]]` (transclusion) is not built: it shows as a missing file and counts for `is:broken`, which is how such notes are found after an import. A wikilink to a file (`[[photo.png]]`) was still unresolved then; it links to the file since 0.20.0 (Linking files by name).
* **Rendering** (markdown.ts): an image is an `<img>` with `loading="lazy"`, its alternative text the given one or the name without extension, as attaching writes it; any other file is a plain link. Both through `/api/file`, behind the session; no new route. A missing file is its name, dimmed with a dashed underline and a title, never a request (so no broken image, and nothing like `../` reaches the server). To resolve, view mode needs the files: `GET /api/notes` now also answers `files`, their paths (the same walk of the folder, so nothing extra to read). A file attached while editing is added to that list, so `![[…]]` to it works at Done.
* **Editor:** `@lezer/markdown` reads `[[Note]]` as a link `[Note]` between two plain brackets, and `![[file]]` as an image. An `Embed` extension (markdown-syntax.ts) marks the embed as a link `[file]` after a plain `![`, so both get exactly the same colours.
* **Index:** an embed is a `file` link to the file it resolves to now, so the attachment manager's users, search by file name, `is:broken` and the missing files work unchanged. The new `embed` column keeps the target as written: when files come or go in a re-scan, every embed is resolved again (one query over the embeds, only when the set of files changed), since adding or removing a file can change what a name reaches. Not backlinks: those are links between notes. Schema version 11.
* **Renaming** (rename.ts): an attachment renamed or moved rewrites the embeds that reached it to the shortest target that reaches the new path (name, then as many folders as it takes), keeping `|text`; and, as for wikilinks, embeds of another file that the new name would take over keep their file (the candidates are the file's users plus the notes with an embed of the new name). A moved note's embeds are checked from its new folder, which the preferences depend on. Embeds of missing files are left alone.

## Linking files by name (2026-11-30)

* **Syntax: Obsidian's `[[file.ext]]`**, a wikilink to a file: a plain link, never shown in place, even for an image (`![[…]]` shows it). `|text` is the link's text. Relative Markdown links already did this; this is the by-name form, so a note can link to `report.pdf` without its folder.
* **When a wikilink is to a file** (links.ts, `resolveWikilinkFile`): its target has an extension (a dot, then no space or dot) and a file of that name exists, found as `![[…]]` finds it. The file wins over a note of the same name, as in Obsidian; a target ending in `.md` always means a note. A name with a dot that matches no file (`[[v1.2]]`, `[[Mr. Smith]]`) stays a note link, so notes with dots keep working. When the file is missing it is a link to a note again, as before, rather than a missing file: the link can't tell which was meant.
* **Index:** links get a `wiki` column. A wikilink reaching a file is stored as a `file` link with its written target in `embed`, like an embed, so the notes using a file, `is:broken`, the missing files and renaming take it in without new queries. When files come and go, links by name are resolved again, as embeds were, together with the wikilinks named like a file (found through `files.name_key`): a new file takes them over, a deleted one hands them back as wikilinks. Schema 12.
* **Renaming** (rename.ts): wikilinks to files are rewritten like embeds (`rewriteByName`) when their file moves or a moved note would reach another one. A note's rename leaves them alone, and the shortest link written for a note never names a file, or it would reach the file.

## Due dates coloured by how soon they are (2026-11-30)

* **Where:** the `[due: …]` pill in view mode (markdown.ts) and the due date under tasks in search and widgets (search-view.ts, `taskDetails`). Never in the editor, which shows the text as written. One function decides (values.ts, `dueState`), on the device's local date, by day only: past is overdue, then today, tomorrow, and within 7 days; anything later is not coloured. A ticked task's date is not coloured either, also when ticked in view mode (CSS on `:checked`).
* **Colours:** red (the palette's `--danger`), amber, ochre, green, from most to least pressing, muted to sit with the Slate palette. On pills a tint of the same hue behind the text; each text colour is at least 4.5:1 on its pill and on the page, in both themes. Under tasks the text says it too ("(overdue)", "(today)", "(tomorrow)"), so colour is never the only signal there.

## Journal calendar out of settings (2026-11-30)

* **Why:** the calendar shows notes, it is content; under `/settings/` it sat with the password and the sessions, and logging out sent it back to Home like a settings page.
* **A page, not a modal:** the month is in the address (`?month=`), Back from an entry returns to it (Android's main navigation), and it can be bookmarked or linked; on a phone a month fills the screen anyway.
* **`/calendar`, not `/journal`:** a reserved first segment sends a top-level folder of exactly that name to the explicit form (`/~/journal/2026-11-30`), and a lowercase `journal` folder is likely (the samples have one). A top-level `calendar` folder is much less likely. The menu still says Journal.
* **Old address:** `/settings/journal` (with its `?month=`) is replaced by `/calendar` in the client (main.ts, `MOVED`), for bookmarks and installed apps. The server needs nothing: every path that is not `/api` or a font gets the app shell.

## Link suggestions in the editor (2026-12-01)

* **The same autocompletion as tags** (link-completion.ts, beside tag-completion.ts in the editor's `override`).
* **When:** right after `[[` or `![[`, and while the cursor is in the target of one, up to its `|` or `#` (the text or heading after it is not suggested). Not after `\[[` or in code. The toolbar's wikilink button, which inserts `[[]]`, opens the list too.
* **What:** the notes (not the one being edited) and the files from `/api/notes`, fetched once when the editor opens, each written as its shortest link from this note, as renaming writes links (`shortestWikilink`, moved to shared/links.ts): its name, with folders only when it takes them to reach it. The folder is shown beside it. `![[` offers files only, since notes cannot be embedded. Offline, no suggestions.
* **Choosing:** replaces the whole target (also the part after the cursor, in a closed link), adds `]]` when the link is not closed yet, and puts the cursor after the link (or after the target, before `|text`).

## Widgets as part of the note (2026-12-01)

* **No card:** widgets had a border and padding, which made them read as something laid over the note. Now they have neither: their rows' text lines up with the note's (the rows reach 0.5rem past it with the rounded hover background, as before), task checkboxes start at the text's left edge as in notes, and a widget is spaced like a paragraph. The backlinks under a note kept their card until 0.36.3 (2026-12-02); now they have only a thin rule above, like the note's footer, so they are less prominent, and their rows' text lines up with the note's, as in widgets.
* **Title only when set:** without `title=`, a query widget no longer shows its query as a title, and a Tags widget no longer shows "Tags". Its messages say what they are about instead ("Query widget: …" for an error, "Nothing matches `query`."). "More in search" still opens the search when not everything is shown.
* **Title level, automatic:** a set title is a real heading, one level below the nearest heading of the note above the widget (other widgets' titles do not count); `h2` with none (the level after a note's `#` title), `h6` at most. Worked out in view mode from the headings on the page, so the note's text does not change. A `level=` setting was considered and left out: the automatic level fits a note's outline without anything to learn, and a widget without `title=` under a heading written above it gives any other level.


## Table of contents (2026-12-01)

* **A rail of dashes, not a sidebar** (toc.ts): one short dash per heading at the right, centred on the screen, as some editors and Notion do. It takes no width from the text column: on wide screens it sits in the margin just past the column, otherwise in the page's 1rem right padding (dashes at most 12px wide). Dash length shows the level (12, 8, 5px), the section being read is in the accent colour, so the rail doubles as a map of where you are. Dashes are 8px apart, closer when there are many, so the column stays within 60% of the screen's height.
* **With a mouse:** hovering the dashes opens the list of headings over them (no click needed, closing 250ms after the pointer leaves, so it does not flicker). A click or Enter on the dashes opens it too, with the focus on the current heading; arrow keys move, Escape closes. Current heading in the accent colour at 600. The list is as tall as the screen allows while staying clear of the top bar (it is centred, so the same gap below), so long outlines rarely scroll.
* **On touch screens:** no hover, and the top and bottom bars have no room for another button (see "Bottom bar on phones"). The dashes show only while the page scrolls and fade 1.5s after, like Android's fast-scroll handle; a tap on them opens the list as a sheet at the bottom (a modal dialog, so the backdrop, Escape and tap-outside closing work as for other dialogs), the current heading focused. Links are at least 44px tall there. The dashes are longer there (16, 11, 7px, 3px thick) and further apart (up to 11px), in a 44px wide target: at 24px they were hard to tap. The target reaches over the text only while the dashes are shown.
* **Which headings:** all of the note's, widget titles included (they are real headings, added when the widget fills: a MutationObserver rebuilds the list). Left out: the note's title, a first heading that is a `#` at the top of the note or its only `#`. Then the three highest levels left, indented by rank, so a note with `##` and `####` only indents once. Shown from three headings: shorter notes are seen whole.
* **Heading marked** (since 0.49.2, the user's request): the first heading on screen, its top below the top bar; with none on screen, the last one above it (the section being read); none above the first. At first it was the last heading that had passed a line just under the top bar, and at the end of the page the last one on screen: the mark then fell on a heading further down than the one the reader saw first.
* **Anchors:** every heading gets one from its text, as GitHub does (lowercase, spaces to `-`, only letters, digits, `-` and `_`, any script; `-1`, `-2` for repeats; "section" when nothing is left). Stored as `data-anchor`, not `id`: a heading could otherwise take the id of one of the app's elements (`backlinks-title`). So the browser's own fragment scrolling does not apply; the note view scrolls to `#anchor` itself, under the top bar, on opening a note and for in-page links. Choosing a heading puts its anchor in the address with `replaceState`: jumping around adds no history entries, and Back still leaves the note (and a fragment navigation would fire `popstate`, which re-renders the screen).
* **Links to sections:** `[[Note#Heading]]` now opens the note at that heading (the `#heading` was kept by renames but ignored), `[[#Heading]]` and `[](#anchor)` scroll in place.
* **View mode only, for now.** The editor could list the same headings from its syntax tree and jump to their lines; left for later (docs/later.md).

## Same spacing in the editor (2026-12-01)

* **The difference:** view mode sets blocks apart with margins (1rem under a paragraph, list, quote, code block, table or widget; 1.5rem above a heading and 0.75rem under it; 1.5rem around a rule), the editor with the blank lines typed between them, each a full line (1.5 × 16px = 24px). A paragraph gap was 8px taller while editing, a gap under a heading 12px taller; two blocks with no blank line between them (a heading then its text, two lists in a row) had no gap at all while editing. Heading lines had the text's line height (1.5) instead of the headings' (1.3).
* **The fix** (editor-spacing.ts): each gap in the editor is as tall as view mode's there, the larger of the bottom margin of the block above and the top margin of the block below (margins collapse). A blank line gets it as its line height (an empty line is only a line break, so that is its height); the first line of a block right after another gets it as padding above. A quote's line holding only `>` counts as a blank line, as it separates the quote's paragraphs. Blank lines inside code blocks stay code lines. Heading lines get the headings' line height. A rule is a 1px line in view mode but a line of text (`---`) in the editor, so the gaps next to it give back the difference, half on each side.
* **One set of sizes:** the margins are CSS variables (`--space-block`, `--space-heading-above`, `--space-heading-below`, `--space-rule`, `--heading-line-height`), used by view mode and by the editor's gap classes; the editor code only says which kinds of blocks a gap is between (heading, rule or any other). Measured on the Markdown showcase sample in a headless browser: every paragraph, heading, list item and quote starts at the same height in both modes.
* **Left as they are:** code blocks are 24px taller in the editor (two fence lines, 48px, where view mode has 24px of padding) and tables 16px shorter (the editor shows the `|---|` line, view mode pads each row). Both show their Markdown while editing, so they look different anyway; squeezing the fence lines would make them hard to tap.

## Hanging indent in the editor (2026-12-03)

* **The difference:** in view mode a list item's wrapped lines start under its text; in the editor they started at the left edge, under the marker, so long items and tasks were hard to scan while editing.
* **The fix** (editor-indent.ts): each line of a list item that has text gets a hanging indent as wide as its prefix: quote marks, indentation, the marker (`-`, `*`, `+`, `1.`, `1)`) and, for tasks, the box in any of its four states (`[ ]`, `[x]`, `[/]`, `[-]`). An item's indented continuation lines hang under their own indentation. Code blocks inside lists are left alone. The font is monospaced, so the indent is the prefix's length in `ch` (tabs to the next multiple of 4, CodeMirror's tab size), set on the line as `--hang` and applied as padding with a negative `text-indent` (styles.css: `.cm-hang`). No measuring of the rendered text is needed.

## Quick notes offline (2026-12-01)

Requirements 34. Tested headless (emulated Pixel 7) with the service worker installed: an offline reload, keeping notes, a closed app, reconnecting, the New note fallback and logging out.

* **Where they go:** each quick note becomes a note of its own at the top of the notes folder, named by when writing started, as New note names one ("2026-12-01 14.05"); "… 2", "… 3" when the name is taken. No template: the text as written, ending with a line break. Appending to the journal or an Inbox folder were considered; a note of its own needs no setting and is found under Recently changed.
* **Where they are written:** offline only. The "Cannot connect" screen (start-up or a navigation that cannot reach the server) gets a Quick note box when this device had a session (a `markling:signed-in` mark, cleared by the wipe), and New note, when creating fails offline, opens the same box in a dialog. Online, New note works as before. A plain `<textarea>`, not the editor: CodeMirror's chunk may not be kept by the service worker, and a quick note needs none of it. Phones first, but on wider screens (768px and up) the screen and the dialog are 80 characters wide and the box at least 45% of the window's height, rather than the narrow cards of login and setup.
* **Kept on the device** in localStorage (quick-notes.ts), like drafts, so the session wipe clears notes not sent yet (Requirements: 39). Every change in the box is kept at once as a draft; Keep adds it to the notes waiting and empties the box. Text left in the box is never dropped: when the box goes away (the server is back, the dialog closed) and at start-up (the app was closed or killed while typing), it joins the notes waiting.
* **Sent** whenever `start()` finds a session: at start, on navigation, back in the foreground, back online (or Try again). Oldest first, one at a time, each removed once saved; the first failure stops the run and the rest wait. One run at a time. A taken name whose content is exactly this note is taken as this note, saved by a try whose answer was lost (timed out after the server wrote it), as for saves. Done by the page, not by the service worker's background sync: the page sends them as soon as the app is opened, which covers the need without a second copy of the logic in the worker.
* **Told:** a banner above whatever screen is shown, with a link to each note saved, until OK or the next screen.

## Show the password at login (2026-12-01)

* **What:** an eye button at the end of the login password field shows the password as text, and hides it again (a crossed-out eye). Typing a long password on a phone is error-prone, and login is the one password typed often.
* **Every password field:** login, Change password (since 0.28.3; a dialog on the Account page since 0.35.0) and setup (since 0.28.4), each field with its own button.
* **Details** (views.ts, `revealablePasswordField`): the button never takes the focus (`pointerdown` is cancelled), so the caret and the phone's keyboard stay in the field. Its name and tooltip say what it does ("Show password", "Hide password"), with `aria-pressed`. The password is hidden again on submit, so password managers still see a password field to save. Chrome's tap highlight is turned off on it, as it covered the field's border.

## Opening offline: the whole app is kept at install (2026-12-01)

* **The bug:** the installed app did not open without a connection: a blank page. The production build splits the code into chunks, and the page's script imports two shared ones (`import … from "/chunk-….js"`) before it runs. The worker kept only the files the shell page names, so offline the script could not load. The imported chunks were kept only when loaded through the worker, and each version starts a new cache: right after an update (the open page still loaded them through the old worker) they were missing until the app was opened online once more. The development server does not split the code, so testing there could not show it.
* **The fix** (sw.ts): on install, each script kept is read for its static imports (`from "…"`, `import "…"`, same site), which are kept too, until none are left. `import("…")` is left out: the editor and the code grammars load when used, and are kept then. The fonts (loaded from code with `FontFace`, so named nowhere in the page) are passed to the worker by the server (`FONT_PATHS`), so the offline screen is in the app's font.
* **Tested** on the production image (arm64): logged in, offline, a new tab opens the "Cannot connect" screen with the quick note in Monaspace Argon; back online, the note is saved.

## Tags widget: the count beside the tag (2026-12-01)

* **The problem:** each row put the tag at its left and its number of notes at its right edge. On desktop, in two columns about 575px wide, the number sat over 500px from its tag, and the rows were mostly empty.
* **Now:** the number comes right after the tag (0.6rem apart, muted, as before), and on wider screens the tags fill as many columns as fit, at least 15rem each (four in the full text column, three on a tablet), instead of two. Phones keep one column. The row is still the 44px touch target, with its background across the whole cell.
* **Considered:** dotted leaders between tag and number (kept the numbers lined up, but added noise and kept the empty rows) and the number in a small box of its own (two boxes per row looked busy next to the tag's pill). The right-aligned column of numbers is lost; with counts mostly small, reading them in place is enough.

## Sharing to Markling (2026-12-01)

Requirements 35. Tested on the production image (arm64) in a headless phone browser, posting the form Android posts; not yet from a real Android share sheet.

* **Browsers:** only Chromium browsers on Android (Chrome, Edge, Samsung Internet) support share targets; an app installed from Firefox never appears in the share sheet (found on the user's phone). README says so.
* **Manifest:** `share_target` posts `title`, `text`, `url` and `files` (any type) as `multipart/form-data` to `/share`. Android lists the installed app in its share sheet once the manifest has it.
* **The service worker takes the post** (sw.ts), not the server: it keeps what was shared in a `share-inbox` cache (replacing an earlier share) and answers with a redirect to `/share`, so it works offline and needs nothing new on the server. Without a worker (logged out, wiped) the server answers the shell as for any address, and the page says nothing was shared. `/share` joins the reserved first segments (`RESERVED_SEGMENTS`): a top-level note called "share" is `/~/share`.
* **Always a new note** (the user's choice over a screen asking each time, or the journal): named by the date and time as New note names one (`createNumberedNote`, shared with quick notes: "… 2" when taken), at the top of the notes folder, opened in the editor. The page is replaced in the history by the note, so Back does not share again.
* **Content** (`sharedMarkdown`): a web page (an address alone in `text`, as Chrome sends it, or in `url`) becomes `[title](address)`, followed by any other text; text with a title of its own gets it as its heading; the files' links follow, as attaching writes them. Files are uploaded first (only the note's folder is needed), so the note is written once. A file that fails is listed, with a link to the note made from the rest.
* **Offline:** the text becomes a quick note at once, before the "Cannot connect" screen, which says so; files are not kept (the user's choice: keeping photos on the device would need IndexedDB and much storage). The inbox is a cache, so the session wipe clears it.

## Short names for nameless files (2026-12-01)

* A file without a name of its own gets `img-YYYYMMDD-HHMM.ext` (images) or `file-YYYYMMDD-HHMM.ext`: shorter than the Obsidian-style `Pasted image 20261127143015.png` it replaces, and without spaces, so its link needs no `%20`. To the minute: the server's number takes care of two in the same minute.
* **Nameless** means no name, or a generic word with at most an extension (`image.png`, `file`, `blob`, `photo.jpg`…). Real names are kept, camera names (`PXL_…`, `IMG_…`) too: the user chose not to rename those.
* Applied wherever files are attached: paste, drop, the picker and sharing (attachment-names.ts, used by `attachFiles` and share.ts).

## When a note changed, in widgets (2026-12-01)

* **The scale** (changed-when.ts), finer the more recent: under a minute (or a little in the future, when the device's clock is behind the server's) "just now"; 1–4 minutes "a few minutes ago"; 5–59 minutes in steps of 5 ("15 minutes ago"); 1–5 hours ("3 hours ago", also across midnight, so a note from 23:30 is "1 hour ago" at 01:00, not "yesterday"); earlier today "today 08:15"; the day before "yesterday 18:30"; 2–6 days "3 days ago"; then the date. It used to say only "today", "yesterday", "N days ago" and the date.
* **Why these steps:** rounding minutes to 5 keeps the labels from changing every minute (exact minutes are false precision in a list of notes). After 6 hours the time of day says more than a count of hours. Times follow the device's own format (24-hour or AM/PM).
* **Kept current:** each label carries its time (`data-changed`), and every label on the page is recomputed once a minute while the page is visible, and at once when it is shown again. No request: the time is already on the page. Widgets still fetch their rows only when view mode is shown.

## Last changed, under each note (2026-12-01)

* **What:** under the note in view mode, above the backlinks, "Last changed Tuesday 2026-12-01 18:31:50": the weekday in the device's language, then the local date and the time, 24-hour, with seconds (the format the user asked for: `DDDD YYYY-MM-DD HH:MM:SS`). A note that does not exist yet has none.
* **Source:** the file's modification time, so edits made outside Markling (another editor, git, sync) count too. `GET /api/note` and the answer to a save now include `modified` (ms); after editing, the footer shows the last save's time from the server, not the device's clock. Not a relative time ("3 hours ago"): the widgets have those; here the point is the exact moment.
* **Look:** small and muted, 3.5rem below the note (the backlinks' old distance) after a thin rule, so it reads as information about the note rather than part of it; the backlinks follow 1.5rem below it, as one footer.

## The due dot: tasks only (2026-12-02)

* **What:** open tasks overdue or due today, on the device's date, put a dot on the menu button (red with anything overdue, amber with only tasks due today), a **Due** item at the top of the menu with both counts (opening `is:open due<=` the device's date; since 0.36.2 only while something is due, instead of saying "none"), the number before the page title, and on the installed app's icon through the Badging API (due.ts, `GET /api/due`, which became `GET /api/counts` in 0.46.7). Chosen over a dot on Today, which disappears with the journal off and opens the journal rather than the tasks.
* **Tasks only, never notes:** what is due is a task, not a note (the user's decision). A note's own `[due: …]` is not counted: a note has no done state, so a past date would keep the dot red until the date is edited, and the search could not list such notes apart from those whose tasks have a date.
* **On the tab's icon too:** the dot is drawn over the app icon (the user's own or the default, `/api/icon`) on a canvas, cut out of the icon by a thin ring, and set as the page's icon (favicon.ts), so a pinned tab shows it. Fixed red and amber there, not the page's colours, since the tab strip follows the browser's theme. An SVG icon without a width and height is given one first: Firefox draws nothing on a canvas from an SVG without a size.
* **No badge on Android:** Chrome on Android and Firefox have no Badging API, so there the dot and the title are the signal. Only a real notification (Web Push, which goes through the browser maker's push servers) would mark the icon there; not done.

## Missing files on the menu's Attachments row (2026-12-03)

* **What:** while notes link to files that are not there, the menu's Attachments row ends with their number, "2 missing", in a red pill like Due's overdue count, and opens the attachment manager on its Missing list (`/settings/attachments?show=missing`). Each list has its address, `?show=all`, `?show=unused` or `?show=missing`, set when one is chosen, so a reload or a shared link keeps it; without it, All. Screen readers hear "Attachments, 2 missing". Without missing files the row is as before.
* **Not unused files** (the user's decision): a file no note uses may be kept on purpose.
* **Only in the menu**, never on the menu button's dot, the app badge, the tab title or the favicon: those stay for due tasks (see "The due dot: tasks only"). A missing file is not urgent and may stay missing for weeks; a dot that never goes away would teach to ignore it, overdue tasks included. Lighting the dot as well, in a neutral colour, was considered and left out.
* **`/api/due` became `/api/counts`**, rather than a new route: the count (`missingFileCount`, the files `missingFiles` lists) is asked at the same moments as the due counts (each page, after a change to notes or attachments, at midnight) and kept for the tab with them, so the row does not flicker between pages. With it, the route is no longer about due tasks only: it answers the numbers the menu shows, grouped by what each counts, `{ due: { overdue, today }, missingFiles, indexing }`, so another count (unresolved links, say) can join the same way. The old path is gone, not kept as an alias: only the app's own client asks it, and a page still open from before keeps its last counts until reloaded.

## The done date on ticked tasks (2026-12-02)

* **What:** ticking a task with a due date on its line, in view mode or in a widget, adds `[done: YYYY-MM-DD]` (the device's date, as for the due colours) at the end of that line; unticking removes it (tasks.ts `setTask`). The user's idea: it records when a deadline was met, and as an ordinary attribute it is searchable (`done:today`, `done>=today-7`) with nothing new in the index.
* **Only with a due date:** a task without one gets no date, so plain checklists stay as they were. A task that already has `[done: …]` keeps it; unticking removes any `[done: …]` on the line, with or without a due date. Attributes in inline code are text, not attributes, and are left alone.
* **Only the task's own line:** where the box is and where the date goes. A due date on a wrapped line under it, or on a sub-item, does not count.
* **Not in the editor:** typing `[x]` in the source, or ticking in another app, adds nothing; the date is written by Markling's own tick only, the one place where it knows the task was just done.

## Reading recent notes offline (2026-12-02)

Requirements 34. The user chose the recently opened notes over a copy of every note or notes marked by hand, with the condition that full offline reading must stay easy to add later.

* **What is kept:** each note loaded or saved online (opened, a task ticked, each save while editing, a reload), with its version, its modification time, when the copy was taken (`kept`) and when the note was last opened (`opened`); and the last `/api/notes` list of notes and files, so links in a kept note resolve as they did online. Renaming moves the copy; deleting, discarding or finding the note gone (404) forgets it. Notes whose links a rename rewrote keep their old copy until opened again.
* **How much:** the 50 notes opened last, 5 MB of text at most (`RECENT` in offline-notes.ts); the least recently opened go first, never the note just kept. A save keeps the note's place: only opening it moves it up.
* **Where:** IndexedDB (`markling-offline`), written by the page (offline-notes.ts), not by the service worker, which still keeps no `/api` answer (Installable app). So it also works without a service worker: on the development server over the LAN, a note opened before the server went away is shown. Every failure (no IndexedDB, private mode, storage full) counts as nothing kept; it is never in the way online.
* **Wiped** with the rest (wipe.ts, Requirements 39): the database is deleted by name too, since not every browser lists its databases, after closing the page's connection to it, which would otherwise block the deletion.
* **Shown offline:** when `start()` cannot reach the server and the address is a note this device keeps (Home at `/`), that note, read only (offline-note-view.ts): one small line, "Offline · today 14:05" (when the copy was kept; the tooltip says so), with Retry and Others (a dialog listing the kept notes) as plain text buttons; the missing Edit button says the rest (since 0.34.1: the first version, a full banner with a sentence on editing, took a third of a phone's screen). Tasks cannot be ticked, widgets say "Not available offline" (since 0.56.0: their last results, see "Widgets drawn at once"), code is coloured only if its grammar was loaded before. Any other address shows the "Cannot connect" screen, now with the kept notes under the quick note, the most recently opened first. A note whose own load fails after the session check passed (the server lost in between) shows its kept copy in place too. Online nothing changes: notes always come from the server. *Changed in 0.56.1:* online, a kept note is first drawn from its copy while the server is asked (see "Notes drawn at once from the kept copy").
* **Not kept:** attachments (images show as missing), backlinks, the search index. Keeping small images may come later.
* **Towards full offline reading:** the store and the policy are apart. The store holds whatever it is given; `RECENT` decides how much stays (`toDrop`, with `null` for no limit). Reading every note offline would keep them all through the same store with no limit, and add a sync that compares each kept `version` with the server's list (it would need versions in `/api/notes`) and fetches what changed. The offline screens already read from the store and need no change.

## Account page (2026-12-02)

* **One menu entry, Account**, instead of Sessions and Change password, in the last section of the menu with Log out (Due; Journal, Attachments; Theme; Account, Log out; Help): both are about being logged in, so they sit together, and the menu is one row shorter. A head-and-shoulders icon.
* **One page, `/settings/account`**: Devices (the sessions list, as before: each other device can be ended, "Log out all other devices" under it; this device has no Log out button since 0.51.3, as Log out is in the menu beside Account), then Password, whose **Change password…** opens a dialog (current, new, repeat). A dialog keeps the page short on a phone; afterwards the page says how many other devices were logged out and the list is shown again. The page says "devices" where it said "sessions": what the user sees ends is a device being logged out.
* **The last address** of each session (0.36.0): "Last used 5 minutes ago from 203.0.113.9", to spot a session used from somewhere unexpected. It is the client address as for login rate limiting (net.ts: the peer, or `X-Forwarded-For` from a trusted proxy, so behind an untrusted proxy it is the proxy's), stored in the sessions database (`last_ip`, schema version 2; sessions from before show none until their next request). Recorded at login, then at once whenever it changes (a phone moving from Wi-Fi to mobile data), not only with the once-a-minute renewal of the time. Only the latest is kept, no history; it never leaves the data volume.
* `/settings/sessions` and `/settings/password` are gone, without redirects (no bookmarks to keep). The `/api` paths are unchanged.

## No page scrolling under a dialog (2026-12-02)

* While a modal dialog is open, the page behind it is locked: `html:has(dialog:modal) { overflow: hidden }`, in CSS only, so every dialog (New note, Rename, Help, the outline sheet, …) gets it without code, and the page is back where it was once the dialog closes. Dialogs that scroll (Help) have `overscroll-behavior: contain`, so a swipe past their end does not move the page either.
* **Confirmations as bottom sheets on phones** (2026-12-03, 0.46.4): Delete (a note, a file), Discard and Can't save (class `confirm-dialog`) were small boxes in the middle of the screen, their buttons small and at the right. Under 768px they are a sheet along the bottom, the screen's width, as the outline is, so the question and its buttons are under the thumb. Only the confirmations: the dialogs with text fields (New note, Rename, Password) stay centred, where a phone's keyboard does not cover them. On phones the buttons of every dialog share their row in equal parts (the bin keeps its square), and every dialog is at most the screen's height and scrolls inside, as Help did alone (a Delete with attachments to take along could run past the screen, with the page locked behind it).
* The menu locks the page too (0.36.2, `html:has(.menu:popover-open)`): it is fixed to the screen, so the page would scroll away under it. A menu taller than the screen (a phone held sideways) scrolls inside itself.
* `scrollbar-gutter: stable` on the page keeps the scrollbar's room on desktop, so hiding the scrollbar does not shift the page sideways; phones draw scrollbars over the page, so nothing changes there.

## Pasting rich text (2026-12-02)

* **Turndown** (7.2.5, MIT, maintained), the usual HTML-to-Markdown converter, turns the HTML another app puts on the clipboard into Markdown (paste-html.ts); the editor inserts that instead of the plain text. In the browser it parses with the page's own DOM; in tests, with the DOM it brings (domino). The editor is loaded only for editing, and Turndown with it.
* **Our own rules instead of a GFM plugin:** the original `turndown-plugin-gfm` has not changed since 2022, so tables (first row as header, one line per cell, `|` escaped), strikethrough (`~~`) and task checkboxes (`[ ]`, `[x]`) are a few rules of ours. Also ours: Google Docs (its wrapping `<b style="font-weight:normal">` is not bold; bold, italic and strikethrough come as styles on spans), list items as the app writes them (`- `, `1. `, tight when each item is one paragraph), links only to `http(s):` and `mailto:` (a relative one keeps its text), images only by `http(s):` address (a `data:` image would be a huge line of text).
* **When the plain text is pasted instead:** with the cursor in code (fenced, indented or inline); when the HTML has no formatting worth keeping (no bold, link, heading, list…; a chat message, a plain line); and when it is preformatted (`white-space: pre`), as code editors such as VS Code copy it, with only coloured spans. Ctrl+Shift+V brings no HTML, so it pastes plain text, as in other editors. Files still win over text only when there is no text (see "Attaching files").
* **Escaping:** Turndown escapes Markdown characters in the text so the result reads as the original. Not `[` and `]` (attributes such as `[due: …]` are text in notes) nor `_` inside a word (`snake_case`), which Markdown does not read as emphasis anyway.
* **Safe:** the result is Markdown text, rendered without raw HTML (see "Raw HTML in notes is not rendered"); nothing from the pasted HTML runs.

## Struck-through text (2026-12-02)

* Dimmer than the text around it, in view mode and in the editor: `--strike`, a quarter of the way from `--muted` to the text colour (`#575c62` on white, 6.7:1; `#adb0b6` on the dark background, 8.3:1; halfway at first, which was too close to the text), the line in the same colour. Still easy to read, but it no longer looks current. Ticked tasks in search results and widgets stay fully muted, as before. Since 0.44.2 it is `--muted` itself, the colour of cancelled tasks, which read better: the same grey for everything struck through.

## Toasts for confirmations (2026-12-02)

* **Toasts** (toast.ts) for what just happened and needs nothing more: renamed or moved (with the links updated), note deleted, attachment renamed, moved or deleted, password changed, devices logged out, quick notes written offline saved (with Open, or Show for several in one folder), and "Attaching…" while a file uploads. Before, each was a banner at the top of the page, pushing the note down; the delete's banner had to be carried to Home (`noticeOnHome`, gone).
* **Banners stay** for what must be read or decided: unsaved edits to restore, conflicts, "Cannot save", and every error. A toast goes by itself, so an error in one could be missed.
* **Look and place:** bottom centre, at most 28rem wide, above the bottom bar on phones, under the top bar while the keyboard or the formatting toolbar takes the bottom (touch screens only: on a computer, which has neither, it stays at the bottom while editing too, since 0.46.16). Inverted colours (the text colour as background), so it never reads as part of the note; a × to dismiss, 44px targets. It slides up and fades in, and appears without motion with reduced motion.
* **Behaviour:** gone after 4 seconds (6 with a button), paused while the pointer or the focus is on it; swiped sideways on a touch screen to dismiss. One at a time: a new one replaces the one shown. It lives outside the page, so it stays while the app moves on (a rename opens the note at its new address, a delete opens Home). Announced by screen readers through a polite live region that is always in the page.
* **No Undo yet:** see later.md.


## Paths from the top of the notes folder: not built (2026-12-02)

* **What it was:** links and images with a path from the top of the notes folder, such as `![](/projects/attachments/seedlings.png)`, resolved against `notes/` instead of the note's folder. Kept in later.md since 2026-11-26.
* **Decided not to build it** (the user's decision). Every file can already be reached from any note in two ways: a relative path, which is what attaching inserts, and by name with `![[…]]` or `[[file]]`, wherever the file is. A path from the top would only help when typing links by hand, and most of its cost is keeping those links right when files are renamed or moved (Requirements: 15).
* **So:** a path starting with `/` is not a link into the notes folder (`resolveRelative` in links.ts returns null for it). An image shows as broken, and nothing like it reaches `/api/file`.

## Deleting or moving a note's attachments with it (2026-12-02)

* **What:** the Delete and Rename dialogs offer the attachments only that note uses (note-attachments.ts), listed by `GET /api/attachments?note=…` (the attachment manager's list, narrowed to the files that note uses; no new route). Deleting offers them **unticked**: "Also delete the 2 attachments only this note uses". Renaming offers them **ticked** (the user's decision), and only once the folder changes. Both show the files in a list that opens under the option, by name, with their folder when it is not the `attachments` folder next to the note, and say how many more other notes use, which stay.
* **Deleting:** `DELETE /api/note` takes `attachments`. In the queue, after the version check, only files the note uses are kept from it; the note is deleted, the index re-scanned, and each file deleted only if no note uses it any more, so one another note started using meanwhile stays (`kept`, said in the toast). The folders left empty go, as for notes: an `attachments` folder emptied this way too.
* **Moving:** `POST /api/note/rename` takes `attachments`, used only when the folder changes. After the note has moved (its links rewritten as before), each file it uses goes to the `attachments` folder of its new folder (`moveTarget`, keeping any subfolder it had under the old one's), through the attachment manager's move (rewriteFileLinks), so **the links to it are rewritten in every note**: one another note started using meanwhile is still moved, and that note's links follow (the user's "auto link fixing for other uses"). A name taken there gets a number (`seedlings 2.png`), as when attaching. The answer's `version` is the note's after its links to the files changed.
* **Only files the note uses:** both checks happen on the server, so a request can never delete or move a file the note does not link to (the attachment manager does that, deliberately). Offline, the list cannot be fetched and the option is not shown.

## Recurring due dates (2026-12-02)

* **What:** a `repeat` attribute beside `due` (shared/repeat.ts): `daily`, `weekly`, `monthly`, `yearly`; `every N days|weeks|months|years` (`every day`, `every 2 weeks`); `weekdays`; one or more days of the week (`monday, thursday`, `mon and thu`, `every sunday`; three letters at least). English only, case ignored, like `today` in searches. Anything else is a plain attribute. `has:repeat` and `repeat:monthly` work in searches as for any attribute.
* **A new line, not in place** (the user's decision): ticking keeps the task as a record, ticked with its `[done: …]`, and adds an open copy due on the next date. The history stays in the note.
* **The copy** (tasks.ts, `setTask`): the task's own line, open, without `[done: …]`, its due value replaced in the style it was written (`/`, a time, `T`), every other attribute and tag kept where it was. It goes after the item's continuation lines and sub-items (those indented more than its marker), at the item's indentation; sub-items are not copied. In a blockquote, on the next line. When that line already is the copy (ticked, unticked, ticked again), no second one; unticking never removes it, since it may have been edited since.
* **The next date** (`nextDue`): one step after the due date, not after the day it was ticked; when that is not after the tick's day, the first step that is, so a task ticked weeks late gets one next occurrence, not a trail of overdue ones. Month and year steps past a month's end land on its last day, each counted from the due date (Jan 31, ticked in March: March 31, not March 28). A time is kept. The tick's day is the device's, as for `[done: …]`.
* **In task lists** (search page and widgets, 0.40.1): an open task that repeats shows how, as written, after its due date: `Bills · due 2026-12-01 · monthly`, kept on one line; the value alone, without "repeats" (the user's choice, 0.40.2), since it follows the due date. The index finds the item's own `repeat` attribute when listing tasks (a subquery on `attributes`, no schema change); a sub-item does not take its parent's. Not on tasks done, nor for a value Markling does not read.
* **Where:** the same ticks as the done date, in view mode and in widgets. Not the editor's `[x]`, nor a tick made in another app: Markling never writes a file on its own while scanning. See later.md, "More for recurring due dates".


## Tasks in progress and cancelled (2026-12-03)

* **`[/]` in progress and `[-]` cancelled**, the markers of Obsidian and its Tasks plugin, so notes read the same there. `[-]` was first asked for as "partly done", which is what Emacs org-mode means by it; most Markdown tools that may open these notes read it as cancelled, so partly done is `[/]`. No other markers (`[>]`, `[<]`, `[?]`, `[!]`): elsewhere they only change the drawing, and a tag or an attribute says the same here.
* **In progress is open**: in `is:open`, the Todo widget, the Due counts and the due-date colours; `is:doing` finds those alone. **Cancelled is closed, not done**: out of `is:open`, the counts and `is:done`; `is:cancelled` finds them. Lists put open tasks first (in progress among them, by due date), then done, then cancelled. The index keeps a state column instead of a checked flag (schema version 14, rebuilt once).
* **The checkbox stays two-way**: checked means closed. Ticking an open or in-progress task makes it done (with its done date and next repeat, as before); unticking a done or cancelled one opens it. The other states are set in the editor, where typing `[` right after a list marker offers the four boxes (task-completion.ts); a tap cycling through four states would be easy to get wrong. Like typing `[x]`, typing `[-]` adds no next occurrence to a repeating task: change its due date instead.
* **Drawn**: in progress, a half-filled box in the accent colour; cancelled, a grey box with a dash and its text grey and struck through, in a note without its sub-items (a span around the item's first paragraph). Done tasks in notes stay unstruck, as before.

## Locations (2026-12-03)

* **What:** a `location` attribute, `[location: 45.46421, 9.19003]`, and a button in the phone toolbar that writes the device's position (Requirements: 21, 33). The user's request: GPS coordinates in a note, as an attribute, taken from the device while editing.
* **The value:** latitude, then longitude, in decimal degrees, `, ` between them, `.` for decimals, five decimals (about a metre, finer than a phone's GPS). This is what Google Maps, Apple Maps, OsmAnd and Organic Maps accept when pasted, so the note stays useful outside Markling. No accuracy in the value (the user's choice: it would make it unreadable elsewhere); the toast says it. Read back by `parseLocation` (shared/location.ts), range-checked; anything else is a plain attribute. It is indexed as text, like any attribute (`has:location`); no new columns until a search by distance is wanted.
* **Watching, not one reading:** a phone's first fix is often from Wi-Fi or the cell network, a hundred metres off or more. `watchPosition` with high accuracy, keeping the best fix, until one is within 20 m, or 15 seconds, then the best so far (geolocation.ts). Tapping the button again, or Cancel on the toast, stops it and writes nothing.
  *Changed in 0.45.1:* on the user's phone (Firefox on Android) it stopped at 107 m every time, a Wi-Fi fix: the GPS, when off, needs longer than 15 seconds to find itself, and the same tap right after Google Maps had found the position was precise at once. So it waits up to a minute, and as soon as there is a fix the toast's button takes it (`Use ±107 m`, in place of Cancel), so a rough position need not be waited for. A fix worse than 100 m is written all the same, the toast saying how far off it may be, so it can be deleted.
* **Where it goes:** where the cursor was at the tap, followed through the edits made meanwhile, as attachments' links are (the editor's `Insertion`); nothing is written before the position is known, so a save never holds a placeholder. When the cursor is still there, it moves after the attribute. Leaving the editor cancels it.
* **HTTPS only:** browsers give the position to secure contexts only, so the button is shown only there (`isSecureContext`): not on the development server over the LAN. Tested on the NAS staging container.
* **A map, not a search:** a location pill opens a map, not the search for its value, which would only find the same coordinates. In a new tab; the coordinates leave the server only when the pill is tapped.
* **Which map: `maps` in config.yaml** (0.46.1), an address with `{lat}` and `{lon}` in it, five decimals each, Google Maps without it (`google.com/maps/search/?api=1&query=…`: its app on a phone that has it, its website elsewhere). The `config.yaml` written at startup has it commented out, with OpenStreetMap and Apple Maps as further examples; a file from before is never rewritten, so the line is added by hand. Only `http:` and `https:` addresses with both placeholders are taken (no `javascript:`); anything else is Google Maps with a warning in the log, as for the other options. The client gets it with `GET /api/journal`, which the note view already waits for and which already reads config.yaml: no new route in the pinned table, and a change applies at the next page. Help's settings section shows it.
  *Replaced:* at first (0.45.0 to 0.46.0) a **Maps** choice in the menu, per device in a cookie, with Apple Maps, Google Maps and Android's `geo:` (the user has an iPhone and a Windows PC, each with its own apps). The user did not like a switch in the menu: one address for every device, set where the other settings are, is simpler.

## Searching by location (2026-12-03)

* **What:** `near:` in the query syntax (Requirements: 23), for the `location` attribute (see Locations): `near:45.4642,9.19` within a kilometre of a place, `near:45.4642,9.19,500m` (`2km`, or a number of metres) within that distance, `near:here` (`near:here,2km`) around the device. It combines like any term: `is:open near:here` (open tasks around here), `-near:…`, `#walk near:here,5km`. A value it cannot read (`near:the station`) is an attribute called `near`, as `is:later` is one called `is`.
* **Like an attribute term**, so it works where they do with nothing new: a note matches by a location anywhere in it, its own or a list item's; a task by its own location, or its note's when it has none; the snippet is the line of the location, marked.
* **Index:** `value_lat` and `value_lon` on `attributes`, set for `location` attributes the app can read (`parseLocation`), and an index on `(name, value_lat)`; schema version 15, rebuilt once. Only `location`: coordinates in another attribute are text. Location values are left out of the search page's example attribute, as dates and numbers are.
* **Distance:** a band of latitudes the index narrows to, then the distance on a flat map around the place, longitudes shrunk by the cosine of its latitude. Plain arithmetic: SQLite's math functions (`cos`, `asin`) are a compile option, not something to depend on. Within 0.5% up to a few hundred kilometres, which is what "near" means; a place across the 180th meridian is not found (the Pacific, not where notes are taken).
* **`near:here` is filled in by the client** (near-here.ts): the server does not know where the device is. Before asking the server, the search page and widgets replace `here` with the device's position (`near:45.46421,9.19003,2km`), so the address, the widget's text and its "more" link keep `here`. One reading within 100 m or the best in 10 seconds: enough for a radius of a kilometre, and quicker indoors than the 20 m the editor waits for. Kept for two minutes, so several widgets on a page, a search typed letter by letter or the app coming back to the foreground ask once. Without a position (plain HTTP, refused, not found) the search shows why, as an error, instead of finding nothing; a `near:here` that reaches the server unreplaced (the REST or MCP API) finds nothing.

## Agent access through MCP (2026-12-03)

*Agreed, not built yet (Requirements: 42).*

* **Why MCP, not the notes folder or a REST API.** The user wants an AI agent to work with the notes without pointing it at the notes folder: through Markling, the agent gets what only the server knows (the index's search with the full query syntax, tasks and due dates, renames that rewrite links, saves that never overwrite a newer version), and the server decides what it may do. MCP alone is enough for an agent. A REST API, for scripts and shortcuts, is a requirement too (43), built afterwards on the same layers ("REST API" below).
* **Opt-in, in `config.yaml`:** `mcp.enabled: true` turns it on; anything else, or no option, leaves it off. A config option rather than an environment variable, so it is read again at every use like the journal (no restart), and the Compose and `docker run` setups need no change. While off, `/api/mcp` answers 404 as an unknown path, so does everything that serves it (the OAuth routes, once built), and every token is refused; the tokens stay stored, so turning it on again restores them. The Account page then says agent access is off and how to turn it on, still lists the tokens so they can be revoked, and creates none. `DEFAULT_CONFIG` gets the option, commented out and explained, like the journal.
* **Layers**, so MCP is only the first front end on a core that knows nothing about HTTP or MCP:
  * **`src/server/note-store.ts`**: all note and file logic, moved out of the route handlers: read, create, save with the version check, append, rename with link rewriting, delete, the attachment operations, search, tags, backlinks. It returns plain results (`{ok: true, note}` or `{ok: false, error: "conflict", version}`), never HTTP responses; each front end turns them into its own form. **The write queue** (today `writing` in notes.ts, local to the app's routes) moves here, so the app, MCP and a later REST API cannot both pass the version check on one note. The app's own routes (notes.ts, search.ts) move onto it first, so its existing tests cover it before MCP uses it.
  * **`src/server/public-types.ts`**: the shapes outsiders see (`NoteSummary`, `Note`, `SearchResult` with plain-text snippets, `FileInfo`, `Tag`), mapped from the index's results in one place. The internal `/api` keeps changing with the frontend without breaking them; MCP returns them now and REST later.
  * **`/api/mcp`**: MCP's Streamable HTTP transport, stateless, with the official TypeScript SDK (a new dependency, to be checked under Bun and Hono first). Under the existing `/api/*` mount, so the pinned route table and `PUBLIC_PATHS` in server.test.ts are unchanged.
* **Tools**, few and high level (agents use those better), named after the REST resources they would become:

  | Tool | Scope | |
  |---|---|---|
  | `search` | read | the full query syntax; notes, tasks and files with paths and plain-text snippets |
  | `read_note` | read | content and version, optionally the backlinks |
  | `list_notes` | read | paths and modification times, optionally of one folder |
  | `list_tags` | read | tags with their number of notes |
  | `create_note` | write | refuses a note that exists |
  | `edit_note` | write | replace the whole note (with the version read: a stale one is refused) or append |
  | `append_to_journal` | write | adds to today's entry, creating it from the journal template |
  | `rename_note` | write | moves or renames, rewriting links, as in the app |

  **Left out on purpose:** deleting notes and changing attachments, so an agent that goes wrong leaves nothing an edit cannot repair. Reading attachments may come later. Paths are written as everywhere else: without `.md`, from the top of the notes folder. A note's version is the same value a REST API would send as its `ETag`.
* **Tokens**, the same for both ways of getting one: the client always sends `Authorization: Bearer …`, and `/api/mcp` checks the hash, the scope, the interfaces and the expiry, whatever issued it.
  * **One table** in `.auth/` (beside the sessions), only SHA-256 hashes, with: a name, the scope (`read` or `write`), the interfaces it works on (`["mcp"]` now; a REST API adds `"rest"`, no new table), an optional expiry, when and from which address it was last used (as for sessions, Account page), and how it was issued (`manual` or `oauth`). Prefixes tell them apart in logs and config files: `mk_` made by hand, `mko_` from OAuth. 256 random bits each.
  * **Made by hand** on the Account page: a name, read (the default) or read-write, an expiry or none; shown once. For Claude Code and scripts using the Claude API's MCP connector, which can send a fixed header.
  * **From OAuth** (a later phase): for connectors added on claude.ai or in Claude Desktop, which only offer OAuth or nothing. Markling becomes the authorization server for its one user: client registration, a consent page in the app reached once logged in with the password ("Allow Claude to read your notes?", the scope confirmed or narrowed there), and a token endpoint with PKCE. It issues short-lived access tokens (about an hour) and a refresh token; revoking the grant ends all of them. MCP's `401` carries `WWW-Authenticate` pointing to Markling's OAuth metadata, which clients with a fixed token never see. **It needs routes under `/.well-known/`**, a place fixed by the standard: the first new top-level routes, so server.test.ts changes, deliberately, in that phase. They serve public settings only, never data.
  * **Kept apart from sessions:** tokens work only on `/api/mcp`, and a session's cookie does not work there, so a token never reaches the app's own API and a web page cannot use the browser's login on the agent's endpoint (no CSRF; no CORS needed). Failed token attempts are rate-limited by client address, like logins.
  * **Revoked** one at a time on the Account page, and all at once by `markling reset-password` (a forgotten password may mean a lost device). Changing the password and "Log out all other devices" leave them: they are a separate list. The ZIP download of the data folder leaves them out, like the sessions: a restored copy needs new tokens.
* **On the internet.** The production instance is already reachable through a reverse proxy, so `/api/mcp` adds one route behind the same HTTPS and rate limiting. `MARKLING_TRUSTED_PROXIES` must name the proxy, or every request looks like the proxy's (one rate limit for all, and its address shown as the token's last). Whatever an agent in the cloud reads passes through its provider.
* **Prompt injection.** Notes hold text the user did not write (shared web pages, pastes) that can try to steer the agent. Read only by default, the version check on edits and no delete tool limit what that can do.
* **Tests:** every tool refuses a missing, revoked, expired or read-only token as it should; `/api/mcp` refuses a cookie and the app's API refuses a token; everything answers 404 while `mcp.enabled` is off; no path leaves the notes folder (`..`, encoded or not); an edit with an old version is refused; the server.test.ts marker check runs against `/api/mcp` without a token.
* **Phases:** 0.45.0 the core (the app's routes moved onto it), hand-made tokens, the config option, the read tools and `docs/mcp.md`; 0.46.0 the write tools; then OAuth, only if a cloud connector is wanted. Which client the user will connect first is still open: it decides whether OAuth is needed.

## REST API (2026-12-03)

*Agreed, not built yet (Requirements: 43). It comes after agent access through MCP (Requirements: 42; "Agent access through MCP" above), on what that builds.*

* **Why.** Scripts, phone shortcuts (quick capture) and devices that cannot speak MCP need the notes too. The app's own `/api` is not for them: it takes only the login cookie and changes with the frontend.
* **A thin front end** at `/api/v1` on what MCP is built on, so it adds routes and nothing else:
  * **The same core and types:** `note-store.ts` (with the shared write queue, so the app, MCP and REST never race on a note) and `public-types.ts` (the same JSON shapes the MCP tools return).
  * **The same tokens:** a token gets `"rest"` among its interfaces (a checkbox beside MCP on the Account page, when making it); no new table. `Authorization: Bearer …` only: a login cookie does not work on `/api/v1` (no CSRF, no CORS headers needed), and a token does not work on the internal `/api`. Scope `read` allows `GET` only; `write` allows everything, deleting included (unlike MCP, which has no delete tool). OAuth tokens get `"rest"` only if the consent page asked for it.
  * **Opt-in, like MCP:** `rest.enabled: true` in `config.yaml`, separate from `mcp.enabled`, read again at every use; off, every `/api/v1` path answers 404 and `DEFAULT_CONFIG` shows the option commented out.
  * **Under the existing `/api/*` mount:** the pinned route table and `PUBLIC_PATHS` in server.test.ts are unchanged.

**Paths.** A note's path, without `.md`, or a file's path, from the top of the notes folder, as URL-encoded segments: `/api/v1/notes/projects/Garden%20plan`, `/api/v1/files/projects/attachments/seedlings.png`. Each segment is decoded alone; a segment that holds `/` or `\` once decoded, or is `.`, `..`, empty, or a name starting with a dot or matching `ignore`, is refused (`400 invalid_path`), and the usual checks apply (no symbolic links out of the notes folder). Routes that are not the note or the file itself have their own top-level name (`/backlinks/{path}`, `/append/{path}`), since a suffix such as `…/backlinks` could be a note's name.

**Endpoints** (all under `/api/v1`):

| Method | Path | Scope | What it does |
|---|---|---|---|
| GET | `/notes?folder=` | read | Every note (or those in a folder and below): `path`, `name`, `folder`, `modified` |
| GET | `/notes/{path}` | read | One note: JSON `{path, name, folder, content, version, modified, tags}`, or the Markdown alone with `Accept: text/markdown`. `ETag` is the version |
| PUT | `/notes/{path}` | write | Creates (`If-None-Match: *`: `201`, `Location`) or replaces (`If-Match: <version>`: `200`). Body JSON `{content}` or raw `text/markdown`. Answers `{path, version, modified}` |
| POST | `/notes` | write | Quick capture: `{content?, folder?, name?, template?}`. Named by date and time as New note names one (a number added when taken), filled from the template (Default.md when none is given). `201` with `Location` |
| POST | `/append/{path}` | write | Appends the body (`text/markdown` or `{content}`) on a new line at the end, creating the note when missing. No `If-Match`: an append cannot lose anything, and it runs in the write queue |
| POST | `/journal/today` | write | Appends to today's journal entry (the server's date), creating it from the journal template. `409 journal_off` while the journal is off |
| PATCH | `/notes/{path}` | write | Renames or moves: `{path: "new/path", moveAttachments?: true}` with `If-Match`; links rewritten as in the app. Answers the new path and version, `Location`, and how many notes were rewritten |
| DELETE | `/notes/{path}` | write | With `If-Match`; `?attachments=delete-unused` also deletes the files only it used. `204` |
| GET | `/backlinks/{path}` | read | The notes linking to it, each with the line of its first link |
| GET | `/files?folder=&unused=1` | read | Attachments: `path`, `name`, `folder`, `size`, `modified`, `usedIn` |
| GET | `/files/{path}` | read | The bytes, with the same `nosniff` and sandboxing `Content-Security-Policy` as `/api/file` |
| PUT | `/files/{path}` | write | Uploads the raw body, streamed to disk, up to the attachment limit (100 MB). A taken name is refused (`409 exists`), never overwritten or renumbered; `.md` is refused (`400 note_file`). `201` |
| PATCH | `/files/{path}` | write | Renames or moves: `{path: "new/path"}`; links to it rewritten in every note |
| DELETE | `/files/{path}` | write | Deletes it and the folders left empty. `?ifUnused=1` refuses (`409 in_use`, with `usedIn`) when a note uses it. `204` |
| GET | `/search?q=&limit=&sort=&kind=` | read | The full query syntax (Requirements: 23). `sort` `relevance` (default), `name` or `modified`; `kind` any of `notes,tasks,files`; `limit` up to 1000 per kind. Plain-text snippets with the line, no markup. `indexing: true` while the index is being built |
| GET | `/tags` | read | Every tag with its number of notes |
| GET | `/journal` | read | The journal folder (null when off) and today's date |

**Versions and conflicts**, so the API never silently overwrites (Requirements: 6), with standard HTTP:

* A note's version (the same value as in the app and in MCP) is its `ETag`. `PUT` to replace, `PATCH` and `DELETE` need `If-Match`: without it `428 precondition_required`; with an old version `409 conflict` with the current `version` (and `content`, as the app's save does). Creating needs `If-None-Match: *`; a note already there answers `409 exists`.
* Home can be edited but not renamed, moved or deleted (`403 home`), as in the app.

**Errors and limits.**

* `{"error": "<code>", …}` as the app's API: `invalid_request`, `invalid_path`, `not_found`, `exists`, `conflict`, `precondition_required`, `too_large` (`413`: notes 5 MB, files 100 MB), `note_file`, `in_use`, `home`, `journal_off`, `forbidden_scope` (`403`, a read token writing), `unauthenticated` (`401`, with `WWW-Authenticate: Bearer`).
* Failed token attempts are rate-limited by client address, like logins (`429`).
* No pagination: a personal notes folder lists quickly in one answer, and search has `limit`.

**Stability.** `v1` only grows: new fields, routes and parameters may be added; anything that would break a client (removing or renaming a field, changing a meaning) waits for `/api/v2`, kept beside it for a while. `/api/health` already reports the app's version.

**Tests and docs.**

* Every `/api/v1` route refuses a missing, revoked, expired or MCP-only token, and a cookie; the internal `/api` refuses a token; a read token cannot write; everything answers 404 while `rest.enabled` is off; the server.test.ts marker check runs against `/api/v1` without a token.
* Paths: `..`, `%2e%2e`, `%2F` inside a segment, dot names and ignored names are refused; symbolic links out of the notes folder are not followed.
* Versions: `428` without `If-Match`, `409` with an old one, `If-None-Match: *` on an existing note; concurrent writes through the app and `/api/v1` on one note are serialised.
* `docs/api.md`: every route with curl examples (a quick capture, an append to the journal, a search, an upload). README: how to turn it on and make a token, for both Compose and `docker run` (only `config.yaml` changes, no environment variable).
* Its own minor version, after the MCP phases.

## Notifications of tasks due (2026-12-04)

* **What:** once a day, at `notifications.time` in `config.yaml` (08:00 without it, in `TZ`; `off` stops it), one Web Push notification to each device that turned them on, while open tasks are overdue or due today: "1 overdue, 3 due today" as the title, the first three tasks (cut at 80 characters) and "and N more" as the body. Tapping it opens `is:open due<=` today, as the menu's Due item: the service worker posts the path to an open window, which navigates as for an in-app link (an edit in progress is saved first), or opens a new one. It is shown under one tag, so a new one replaces the last, and sets the app's badge where the browser has one. Pushed with a 12-hour TTL and the topic `due`, so a phone that is off gets only the latest. The time is a `config.yaml` option, not a per-device choice, as the other settings (the user's preference).
* **Where it is turned on:** the Account page, a **Notifications** section between Devices and Password, not the menu. A browser asks for permission per device, and the Account page is already about devices; the menu keeps Due for opening the tasks. The section says when the daily one is sent, this device's state with Turn on or Turn off, or why it cannot get them (plain HTTP; an iPhone or iPad outside the Home Screen app, where Safari has no Web Push; a browser without it; blocked). Devices with notifications on say "Gets notifications" in the Devices list.
* **Fired by hand:** **Send now**, in the same section, sends today's notification at once to every device with them on, even with nothing due ("Nothing due today"), so it can always be tried; a toast says to how many devices. It does not count as the day's one. A `markling notify` command was considered and left out: a second process would open the search index beside the server's.
* **On the server's date:** the in-app counts use the device's date, but the server sends while no device is asking, so "today" is `TZ`'s, as in searches.
* **Once a day:** a timer checks every minute and at startup; once the time has passed and `.auth/notified` does not hold today, it writes today and sends if anything is due. A server down at the time sends it when it starts, later the same day; a restart never sends it twice.
* **Subscriptions are kept with the session** (a `push` column in the sessions database, schema version 3), not in a file of their own: ending a session (logout, the Devices list, expiry, `markling reset-password`) ends its notifications with nothing more to clean up, and the ZIP download leaves them out with the sessions. A subscription the push service answers 404 or 410 for is removed at once; other errors keep it and go to the log. The browser renewing a subscription (`pushsubscriptionchange`) tells the server from the service worker. Only https endpoints, with keys of the right sizes, are accepted.
* **VAPID keys** are made on first use and kept in `.auth/vapid.json` (written only if not there, so two server processes during a hot reload never disagree). The VAPID contact is a generic `mailto:markling@example.com`: Markling has no address of its user, and the push services need only a valid one. A device subscribed with other keys (a data folder restored elsewhere) is subscribed again when turned on.
* **Library:** `web-push` (the user's choice, for less code), for the VAPID signature and the payload encryption (RFC 8291). Routes: `GET`, `PUT` and `DELETE /api/push` and `POST /api/push/send`, behind the session like the rest of `/api`; the route table itself is unchanged.
* **Firefox for Android (known limitation, 2026-12-09):** tapping the notification brings Firefox's own window to the front, not the installed app's, which is left where it was, though it does go to the search (found on the user's phone). Firefox installs a web app as a shortcut that opens the site in a Firefox window without the address bar, not as an Android app of its own, so the notification is Firefox's and the service worker's `focus()` of the app's window does not switch to it. Opening the app shows the tasks. Chromium browsers on Android (Chrome, Edge, Samsung Internet) install a real Android app, whose notifications open it. Opening a new Firefox tab when the window cannot be brought forward was considered and left out: it adds a tab on every tap, and whether the failure can even be detected is uncertain. README says so, as for the share sheet.
* **Testing:** Web Push needs HTTPS, so it is tried on the NAS staging container; the tests check the message, the API, Send now and the daily timer with a stand-in for the push service, and the service worker's handlers.
* **Later:** a notification per task with a time (later.md).


## Shared notes between instances (2026-12-04)

**Decision, for now.** Several people run one container each, and share notes through one host folder mounted into every container under its notes (`/data/notes/Shared`). Setup and limits are in the README, "Several people, with shared notes". This is the supported setup for now, not the only one Markling may ever have: multiple users in one instance, or instances that talk to each other, stay open for later.

**Why this first.** It was weighed against a native design (users, each with private notes, plus one Shared folder for all of them) and against federation between instances. Native multi-user would put a user check on every route, index query, export and token, where one missed check shows someone's notes to another, and would change the single user, the single volume and the route table that the spec rests on. Federation needs a protocol, tokens between instances and searches across them, which is a lot for a few shared notes. A mounted folder needs almost no code and keeps every instance as it is, so it is the cheapest way to have it now. Either of the others can come later if the shared notes need more (who changed what, links that work for everyone, one login), and this entry is where to start from.

**What works by itself.** Changes made by another container are seen at once (inotify events come from the kernel, on the same host). A note's version is a hash of its bytes on disk, so a save based on an older version is refused across containers too. Saves write a temporary file in the note's own folder and rename it, so no container reads half a note. The save queue is per process: two saves from two containers within milliseconds could both pass the version check, accepted for a few people.

**What was changed (0.50.2).** A rename between two mounts fails with EXDEV:
* An upload is written to a hidden temporary file in its `Attachments` folder itself, not at the top of the notes folder, so the final rename stays on one file system. Folders created for it are removed again when it fails.
* Every move of a note or attachment goes through one function, `moveFile` (notes.ts), whatever the folders: a rename, through a temporary name for a change of case only, and on EXDEV a copy to a hidden temporary file in the target folder, given the source's modification time and permissions, renamed into place, and only then the source removed. Tested across two tmpfs mounts in the container (`/tmp` and `/dev/shm`).

**First start (0.50.3).** Docker creates the folders missing on the way to a mount point before the container starts, as root: with the shared folder at `/data/notes/Shared`, a new data folder got a `notes` folder Markling could not write to, and no `Home.md`, as `notes` was already there. The entrypoint, started as root, now gives to `PUID:PGID` every folder still owned by root between `/data` and each mount point inside it (read from `/proc/self/mountinfo`), never the mount point itself nor anything in it; still never recursively. Each change is logged (`Gave /data/notes to 1000:1000 (created by Docker as root for the volume at /data/notes/Shared)`), so it is never silent. A first start is now also told by a missing templates folder, which Docker never makes, so `Home.md` is written. A notes folder the server cannot write to stops it at startup with a message naming the folder (with `--user`, the entrypoint cannot change owners: the README says to create `notes` first).

**The mount point itself.** Markling cannot rename or move folders. The only folder removals (`removeEmptyFolders`, and an upload's cleanup) remove empty folders only and ignore errors, so an emptied `Shared` fails to go (EBUSY) silently and stays.

**Not handled.** Links in shared notes resolve per instance (link with the folder); renaming a shared note updates only the renaming person's own notes and the shared ones; nothing records who changed a shared note.

## No folders or notes differing only in case (2026-12-04)

**Decision (0.50.4, the user's request).** Markling never creates a folder whose name differs only in case from one already there: with `Shared` there, a note saved into `shared/Groceries` goes to `Shared/Groceries`. One function, `matchFolders` (folders.ts), spells each folder of a path as the one there in another case (the exact name wins, else the first in sorted order; from the first folder that does not exist, the rest is kept as typed; the note's or file's own name is never changed). It runs on every path a write can create folders for: saving a note, renaming or moving a note or an attachment, an attachment's note when uploading, and the attachments carried along with a moved note. The `Attachments` folder already worked that way (attachmentsDirName).

**Reading follows.** A path not found as written is looked for with its folders matched the same way (resolveNotePath), so a note opened at `/shared/Groceries` before its first save still opens after it. Saves answer the path used, and New note opens that one.

**Why.** On a case-sensitive file system (Linux, the NAS), `Shared` and `shared` would be two folders that look like one in every list, and a shared folder mounted as `Shared` would be missed by notes typed `shared/…`. Folders already there in two cases are left as they are.

**The journal folder too.** `journal.folder` in config.yaml is read the same way (`journal` finds `Journal`), so the journal page looks where its entries are saved.

**Notes too** (the user's request, in the same version). `matchPath` (folders.ts) also spells a path's last segment as a file there in another case, and `matchNote` (notes.ts) uses it for notes: a save of `Shared/plan` with `Shared/Plan.md` there is a save of that note, so a new note named that way is refused as taken (409 conflict) and an edit with its version saves it; a rename or move to `Shared/plan` is refused as `exists`. Both answers carry the path of the note there, and New note and the rename dialog name it as it is spelt ("There is already a note called "Plan" in Shared."). A rename whose target is the note itself in another case is a change of case, done as before. Reading a path not found as written looks for it the same way.

**Twins already there stay separate.** Folders or notes that differ only in case, made by other tools, are left as they are and stay separate: the exact name always wins, so each opens, saves and is renamed as itself, and neither can be renamed to the other's name. Only a third spelling (`IDEAS` beside `Ideas` and `ideas`) is matched to the first in sorted order.

**Not done.** Attachments keep their names as given: `photo.jpg` can be uploaded beside `Photo.jpg`.

## Settings page for config.yaml (2026-12-04)

* **What:** every option of `config.yaml` can be changed in the app, on `/settings/config` ("Settings" in the menu, above Account), while the file stays the one place they are kept. Not a database copy: the server reads the file at every use as before (settings.ts), so a save applies at once, like a hand edit. Environment variables (port, PUID/PGID, `TZ`, trusted proxies) are not editable: they belong to the container and need a restart; the page does not mention them. Agent access (`mcp.enabled`, `rest.enabled`) is not built yet; whether turning it on from the page should ask for the password again is left for when it is.
* **One list of options** (`src/shared/config-options.ts`): for each, its place in the YAML, its default, its check (the `valid*` functions, moved there from settings.ts), the warning for an invalid value, its label, and the explanation and examples written above it in the file. `readSettings`, the first `config.yaml` (`DEFAULT_CONFIG`, now built from it, unchanged but for one line in the header naming the Settings page), the API and the page all come from it. A new option is one entry, plus its control on the page.
* **Writing without losing comments:** Bun's YAML parser has no way to write a file back with its comments, so the `yaml` package (2.9.1, no dependencies of its own) was added. It is used only to find where each key and value is in the text (`parseDocument`'s ranges); the file is then changed by small edits to the text (config-file.ts): a value already there is replaced in place, keeping a comment after it on the same line; a missing option goes right after its commented-out example, under its explanation (without one, the explanation and examples are added at the end first); a list (`ignore`) is written again whole. Reading stays with Bun's parser, which then reads the result back: the options changed must read as asked and the others as before, or nothing is written. This reverses "YAML is parsed with Bun's own parser, no new dependency" for writing only.
* **Back to the default** takes the option's lines out when its commented-out example is still in the file, so the file looks as it did before it was set. Lines that are one of the option's own examples, uncommented by hand and no longer in the file, are commented out again instead, and so is an option with no example left (a file written by hand), so the value stays to see. A value equal to the default on the page is saved this way, so choosing Google Maps again, or turning the journal off, gives back the file as Markling wrote it.
* **API:** `GET /api/config` (each option: set in the file or not, the value in use, why the file's value is not used) and `PATCH /api/config` (`set`, `reset`, and the `etag` of the file it was made from, a hash of its text). A file changed since gets 409 with the file as it is now, so a hand edit is never overwritten; an invalid value gets 400 naming the option (the page is stricter than a hand edit, which falls back to the default); a file that is not valid YAML or not options gets 422 and is left alone. Saves are made one at a time and written to a temporary file renamed over `config.yaml`. A changed `ignore` re-scans the notes at once. Both routes are behind the session like every `/api` route; the pinned public list is unchanged.
* **The page:** one section per option, mobile first: Journal (a checkbox, then the folder with the folder suggestions), Skipped files and folders (a text box, one name per line), Maps (Google, OpenStreetMap, Apple, or another address), Notifications of tasks due (a time, or off). Under each, while it is not at its default (or the saved value is not valid, which is said in plain words), an ordinary "Use the default" button. No line saying whether an option is the default or set: it read as a stray label. One Save, with Discard, always kept in sight at the bottom (above the phone's bottom bar), disabled until something is changed. The row is a dialog's (`.dialog-actions`): Discard then Save, sharing the width on phones, as in every dialog. *0.51.1:* the bar slid up by the page's bottom padding in the last bit of scrolling; a negative bottom margin takes that padding back, so it stays where it is stuck, and on phones it reaches the screen's sides like the bottom bar. Leaving with unsaved changes asks whether to save them. Help, the journal page and Account's notifications now point to Settings rather than to the file.
* **The app never names config.yaml** (2026-12-04, on the user's request): the page, Help, the journal page and Account speak of settings, and a refused value gets a hint in the user's words (each option's `hint`), not the server's message with option keys. The file stays documented in the README for editing by hand; the page's address stays `/settings/config`.
* **Not done:** editing the raw file in the app (a text box checked before saving) was considered; it can come later, for comments and options the form does not show.

## Due-date suggestions in the editor (2026-12-09)

* **What:** in the value of `[due: …]`, a suggestion list like the tags' and links': Today, Tomorrow, the next two working days by name (weekends skipped: on a Wednesday, Friday and Monday), In a week, In a month (the same day, or the month's last when it is shorter), each with its date beside it in the device's language, then **Pick a date…** (due-completion.ts). A choice writes `YYYY-MM-DD`, keeps a time after the old date, puts a space after the colon when there is none (`[due:` typed without one; the same for repeat), closes the `]` when missing, and leaves the cursor after it. The `due` name is matched in any case, as in the index; not in code.
* **When:** typing `[due: ` (a word typed after it narrows the list, `tom` for Tomorrow; a date being typed is left alone), the toolbar's due date (which writes today's date, selected, and now asks for the list), and a tap or click in an existing due date (a pointer selection, not arrow keys). Only `due`: `done` is written by ticking.
* **The calendar is the device's:** Pick a date… opens an invisible `<input type="date">`'s picker (`showPicker()`, else focus and click) at the date, starting on the value's date or today. The pickers of Android and iOS are good, accessible and need no code of Markling's; a calendar of its own was not built.
* **Editor only** (the user's choice): rescheduling from view mode (a tap on the date pill), search results or widgets was proposed and left out for now.

## Repeat suggestions and dialog in the editor (2026-12-09)

* **What:** in the value of `[repeat: …]`, as for due dates: Daily, Weekly, Monthly, Yearly, Weekdays (each with what it means), then **Custom…**, which opens the Repeat dialog (repeat-completion.ts). When `[repeat: ` is typed and when an existing rule is tapped; no toolbar button (the toolbar is full, and a repeat needs a due date first).
* **The dialog builds only what the rule reads** (shared/repeat.ts): **Every** a number (1 to 999) and a unit (days, weeks, months, years; singular for 1), or **On days**, seven buttons Monday first, pressed or not. A line shows what will be written (`[repeat: every 2 weeks]`); Set writes it the shortest way (`repeatText`: `weekly`, `weekdays`, `monday, thursday`), Cancel writes nothing, and the editor gets its focus back either way. It opens on the rule already written, so a rule can be changed as well as made. Combinations the rule does not read (every 2 weeks on Monday, the last Friday of the month) are not offered.
* **Narrowing:** a word typed at the end of an unfinished value narrows the list (`we`: Weekly, Weekdays). A tap in the middle of a written rule, or on a whole one (`weekly`), shows all: found in the headless test, where tapping into `monday, thursday` left only Monthly.

## Widgets drawn at once (2026-12-09)

* **The problem:** each widget was a "Loading…" line until its own search answered, then its rows: a page with several widgets jumped once per widget, in the order the answers came. Measured on the sample Dashboard (5 widgets, emulated Pixel 7, searches slowed to 1.5 s): a cumulative layout shift of 0.69, on every visit (0.1 counts as good).
* **Last results kept on the device** (widget-cache.ts): each widget's last answer from the server (not its HTML: drawn by the same code, so tasks can be ticked), in IndexedDB beside the kept notes (offline-notes.ts, database version 2, a `widgets` store keyed by note), dropped with the note when it leaves the 50 kept, wiped with the session. A widget's key is its kind, settings and text, so an edited widget never shows another's results; widgets no longer in the note are forgotten. Read into memory with the note's own load (awaited with it), so the note and its widgets are drawn together, synchronously.
* **Then fetched again,** in the background, and drawn only if the answer differs from the one shown (compared as JSON): usually nothing is redrawn. No mark on results not yet refreshed: they are on screen for a moment.
* **First time on a device:** faint bars, as many as the widget's limit, about a row tall each (tags rows shorter), no animation, `aria-busy` on the widget. The page then moves only by the difference between the limit and the rows found. Measured: 0.06 the first time, 0 afterwards (and the scroll position restored by going back lands right, the page being full height at once).
* **Offline:** the offline view (offline-note-view.ts) shows the last results, read only, under "Results from 10 minutes ago." (its strip already says offline); a widget never shown on the device says "Not available offline." Online, when a note opens with kept results and the server stops answering, they stay with "Offline: results from …" and tasks cannot be ticked, until a refresh succeeds. Results fetched during this visit stay without a notice when a refresh fails, as before (Android brings the app back before its network).
* **Not done:** waiting for every widget to draw them together (one jump instead of several, but later); a cache on the server (the searches are fast; the round trip and the drawing were the delay).

## Notes drawn at once from the kept copy (2026-12-09)

* **The problem:** after widgets were drawn from their last results (0.56.0), opening a note, even the one on screen (Home tapped on Home), still blanked the page to "Loading…" until the server sent the note: the widgets waited for the note.
* **The choice (the user's):** draw the copy this device keeps for offline reading (offline-notes.ts) at once, online too, rather than leave the old page on screen until the new one is ready (which never shows anything stale, but makes every tap wait for the server). This reverses "online, notes always come from the server" for the first moments of a visit.
* **How:** the note view draws the kept copy with its widgets' last results (`keptOnly`: nothing fetched yet), read only: no Edit button, task boxes disabled, no backlinks yet. When the server answers with the same version and the same list of notes and files (links are drawn from it), the page stays as it is: Edit appears, the boxes are enabled, the widgets fetch, the backlinks are added under the note. Otherwise the note is drawn again where the reader is. Not for a note about to open in the editor (Today, a new note). A note deleted elsewhere is replaced by what a missing note shows, and forgotten.
* **Same frame:** the notes kept or read during this visit, and the last list, are also held in memory (`keptNoteNow`), so a note shown again is drawn before the page is painted; a note first opened after a reload waits for IndexedDB, a frame or two. The body starts empty, and says "Loading…" only after 400 ms (a note this device does not keep).
* **Measured** (emulated Pixel 7, the server slowed to 0.8 s): Home tapped three times, and back to Home from another note, never showed "Loading…" or an empty body, with no layout shift; a `#heading` address is scrolled to from the copy (after main.ts puts the page in place); a note changed on another device showed its kept copy, then the new text.


## Find and replace in the editor (2026-12-09)

* **The engine:** `@codemirror/search`, the editor's official package (matching, highlighting every match, moving between them, replacing), rather than code of our own. Only its panel is ours (editor-find.ts), through its `createPanel` option: CodeMirror's own has its own font, checkboxes and buttons, unlike the rest of the app.
* **Where the bar goes:** outside the note, in a place the toolbar gives it (`panels({ topContainer })`): on a phone just above the formatting toolbar, so above the keyboard, where the thumb is; on a computer a row of the top bar under the toolbar's buttons, so it stays in sight while the page scrolls. The container CodeMirror puts it in loses its own colours (styles.css).
* **Rules on top of CodeMirror's:** plain text is searched literally (`\n` stays a backslash and an n; CodeMirror would read it as a line break), escapes only in regular expressions; "In selection" is a filter on the query (`test`) against the text selected when Find opened, followed through the edits; typing goes to the first match from where the cursor was; Replace all counts the matches for its toast and stays one transaction, so one Undo.
* **Ctrl+F (⌘F) and Ctrl+G are Find's while editing** (the user's choice), an exception to requirement 41: the editor draws only the lines near the screen, so the browser's own find misses the rest of a long note. Outside the editor they stay the browser's.
* **The toolbar's Find button:** in the desktop's first group with Undo and Redo (editing, not formatting); on a phone right after Redo, the first button reached by scrolling, as the eight on screen are all in use.
* **Limits:** a regular expression runs on the page's thread, so a pattern that backtracks badly can hold the page for a while; notes are small enough that this has not been worth a worker. The count stops at 1000 (`1000+`).

## Column selection on a computer (2026-12-09)

* **What:** Alt-drag (Option on a Mac) selects a rectangle of text, one selection per line; typing, deleting, copying and pasting then work on every line. CodeMirror draws and edits the selections (several allowed, `crosshairCursor`); Ctrl+Alt+↑/↓, in its default keymap, then adds a cursor above or below too. The drag itself is ours (editor-columns.ts, since 0.58.1): CodeMirror's `rectangularSelection` counts lines and characters, so inside a paragraph wrapped over several rows (one line to it) it selected a single stretch of text. Ours walks the rows on screen with the editor's layout (`posAtCoords`, `coordsAtPos`) and selects each between the two sides of the drag, wrapped rows and headings alike.
* **On a computer only** (the user's choice), decided as the toolbar is, by `(pointer: coarse)`: a phone has no Alt key, and there nothing changes.
* **Drawn selection on a computer.** The browser shows one selection only, so several need CodeMirror's `drawSelection`, which draws the selections and the caret itself. Touch screens keep the native ones, chosen for the phone keyboards (Editing and saving above), because none of this is turned on there. The drawn selection is a see-through blue drawn over the text (since 0.61.1; before, the browser's light blue behind it, which every pill, inline code and highlight covered with its own background, so a selection looked broken across them), greyer when the editor is not focused. CodeMirror sets the layer's z-index inline, so the theme's needs `!important`, and the layer lets clicks and drags through to the text.
* **Details:** a line shorter than the column gets a cursor at its end (CodeMirror's choice; lines are not padded with spaces). Only rows drawn can be reached: a drag covers what is on screen, the page scrolling as it goes. Escape first goes back to one selection, then means Done. Rich text pasted into several selections is pasted as plain text, a line in each, as CodeMirror does, instead of being converted to Markdown once per selection. The editor's commands (bold, lists, tasks, Tab) already work on every selection; the code block uses the main one.

## Widget configurator (2026-12-09)

* **What:** help writing a `query` or `tags` block without remembering its settings (Requirements 27): suggestions on a widget's opening line, a Widget dialog with a live preview, and a Fix… link on a widget showing an error. Built in steps: the settings' one description first (0.59.0), then the suggestions, then the dialog.
* **One description of the settings** (`WIDGET_SETTINGS` in shared/widgets.ts: name, form label, type, values with labels, default, a few words of help). The parser, the Help dialog, the suggestions and the dialog read it, so a new setting is one entry, and none of them can offer what another refuses. `readSettings` keeps only what is written (unset is not the default: `changed` depends on `sort`), and `writeInfo` writes the opening line back in the usual order, without what the widget does anyway; a test checks that reading and writing back keeps a widget's meaning. A title is always quoted; a quoted value cannot hold `"`, so it is written as `”`.
* **No suggestion on a bare ```` ``` ````** (the user's concern): the suggestion list takes Enter, so ```` ``` ```` then Enter for a plain code block would turn into a widget. `query` and `tags` are offered only once a letter typed matches them, and the settings only on a line whose language is exactly one of them, as the renderer decides (`widgetKind`).
* **No shortcut of its own:** Ctrl+Shift+W, the first idea, closes the window in Chrome, and a page cannot take it. Ctrl+Space, already the editor's key for suggestions, offers Configure… on a widget's opening line.
* **When the suggestions open** (0.60.0): only where Enter cannot mean a new line: a letter typed after a fence, a space on a widget's first line, `name=` and a value typed partly. A value already whole at the line's end opens nothing (as for repeat rules), so `sort=name` then Enter goes to the next line. Picking a kind in a block not closed yet closes it and puts the cursor inside, indented under a list item, after the `>` in a quote. Mistakes are marked only once the cursor has left the line, not while a setting is half typed. The suggestions' long details (a setting's help) wrap onto a second line instead of running off a phone's screen.
* **A code block's text is plain** in the editor (0.61.1): @lezer/markdown tags it `monospace`, as inline code, so a block in no known language (a widget's search, a bare ```` ``` ````) had an inline-code pill on each line. `PlainCodeBlocks` (markdown-syntax.ts) tags it as plain content; blocks in a known language keep their colours, inline code its pill.
* **Fix…** (0.62.0): on a widget whose block cannot be read (a setting or value refused, no search), not on one whose results failed to load. It is the Edit button with a line to open at: the editor starts at the block (the placeholder's `data-line`, as for opening where the reader was) and opens the dialog there. Not offline, nor before the note itself is loaded, when Edit could not start either.
* **Language names after a fence** (0.63.0): the same suggestions as `query` and `tags` (widget-completion.ts), so the same rules: only after a letter, never on a bare fence, closing a block left open. The names are those that colour a block, in both modes: each language's aliases in @codemirror/language-data (code-languages.ts), without those with a space, which cannot follow a fence. File extensions are not offered, as they colour nothing (`py`). A word already whole still lists the longer ones (`js`: `json`, `jsx`), whole first; one nothing extends offers nothing, so Enter ends the line. Languages whose own name starts with the letters come before those matched by another name (`jade` for Pug).
* **A real preview** (the user's choice), not a count: the widget drawn by widget-view.ts itself, read only, so it cannot differ from the note. Its `preview` option reads and keeps nothing on the device (it would otherwise drop the note's kept widgets, which `retainWidgets` prunes to those on the page), and draws task boxes disabled; the dialog stops its links. A widget now redraws when its settings change over the same answer (the check that skips an unchanged answer compares the settings too), and an answer to a search changed meanwhile is ignored, as typing sends several.
* **The dialog's controls** (0.61.0): a choice is a row of buttons that wraps (four do not fit a phone's width in one segmented row), with All or Default first when leaving the setting out means something else, and the default value marked otherwise; numbers and the title are fields. Each says what it does in the settings' own words. Stacked on a phone, the preview under the form; side by side from 900px, the preview staying in view. Leaving a value as the default writes nothing, so the block keeps only what was chosen. Configure… finds the block from its line's end, and writes it back where it is when Update is pressed.
* **Not now** (the user's choice): suggestions of the search syntax while typing a search, which would serve the search box too; presets of one's own in config.yaml.

## Templates start with a level-2 heading (2026-12-09)

* **What** (0.63.2, the user's choice): the built-in templates, written as `Default.md` and `Journal.md` on the first start, start with `## {{title}}` and `## {{weekday}} {{date}}` instead of `#`; the journal's Notes section goes to `###`, still one level below. The blank template (Blank in the New note dialog, and a link to a missing note without `Default.md`) is the same `## {{title}}`.
* **Only for new data folders:** templates already written stay as they are, and so do notes; Markling never rewrites them. The examples in samples/templates keep `#`.

## Importing notes from a ZIP file (2026-12-09)

* **What** (0.66.0, the user's request): a ZIP file's content merged into the notes folder as notes and attachments, from the Account page's Storage group beside the download. A ZIP file holding one folder at its top is taken from inside it (one level only). For a file there with other content, the user chooses for each: keep the one there or use the imported one; nothing else is ever overwritten.
* **On the server, in two steps.** The browser sends the ZIP file once; the server keeps it in `.import/` (hidden, left out of the download), checks it and answers with the conflicts and an id; the choices come back with that id. Without conflicts it is imported at once. Unzipping in the browser would have meant a request per file and checking each against the server anyway. The plan is made again when the choices arrive, from the folder as it is then, so a file changed meanwhile is never overwritten without having been asked about: a conflict that appeared since is kept.
* **Our own ZIP reader** (unzip.ts), as the export has its own writer: stored and deflated entries, ZIP64, UTF-8 or CP437 names, the UTC time from the extended timestamp, about 250 lines with `node:zlib`, rather than a dependency. Each file is checked against its CRC and size while extracted (an entry inflating past its stated size stops at once), written to a hidden temporary file beside its target and renamed into place.
* **Times** (the user's request): every file gets its modification time from the ZIP file, also as its access time. ZIP files store a local MS-DOS time (two-second steps, no time zone), read in the server's `TZ`; the UTC times of Info-ZIP's extended timestamp (macOS, `zip`) and of the NTFS field (7-Zip, to the millisecond) win when present. Folders the import creates get the time of their entry, set last, once nothing more is written in them; folders already there keep theirs (the import did change them).
* **Ownership** (the user's request): the server never runs as root (the entrypoint drops to `PUID:PGID`), so what it creates belongs to the data folder's user, as for every save, and the umask gives the usual permissions. The owner and mode a ZIP file may record are ignored: they are those of the machine that made it, and a mode can be anything (0777, 0600). A replaced file is a new file renamed over the old one, so it would otherwise lose what the old one had: it takes the old file's owner, group and permissions first. An unprivileged server can give a file its own user only, and a group it is in: in a shared folder whose files belong to another user of the same group (README, shared notes), the group and permissions stay and the owner becomes the server's, which the group's permissions keep working for.
* **"The same" is size and CRC-32**, compared with the CRC the ZIP file holds: no need to extract anything to tell a file is unchanged. Unchanged files are not counted as conflicts.
* **Request size:** Bun refuses bodies over 128 MB by default; the server now accepts up to 256 MB (`MAX_IMPORT_BYTES`; for now, the user's choice: the download can reach 4 GB) for `POST /api/import` only, and a middleware holds every other request to 128 MB, before the session check, so the login cannot be sent a huge body. Every write to the notes folder now goes through one `WriteQueue` shared by the notes routes and the import.
* **A Markling download** (the user's request): told by a `notes` folder with `config.yaml` or `.auth` beside it, checked before the single-folder rule (`.auth` is hidden, so `notes` alone could look like the one folder to unwrap) and again inside a single folder (a download unzipped and zipped again). `notes` beside `templates` alone is not enough: other tools' vaults often have both. Its notes go into the notes folder and its templates into the templates folder, with the same conflict question; everything else (`config.yaml`, `.auth`, icons) is left out without a word, so importing never changes settings or logins. A conflict is named by an id with its area (`notes:Work/Ideas.md`, `templates:Meeting.md`), as a notes folder may hold a `templates` folder of its own. Templates follow the Templates page's rules: `.md` files directly in the folder, valid names, 256 KB at most, the fixed names Default and Journal and the names there matched in any case.
* **Not now:** restoring a Markling download in place (settings, password, the whole data folder). Progress while uploading: `fetch` cannot report it, and the row says what is happening.

## Markdown files dropped become notes (2026-12-09)

* **What** (0.67.0, the user's request and choices): a `.md` file dropped anywhere in the app, into the editor or picked as an attachment opens "New note from file" instead of being refused as an attachment. The name is the file's without `.md`; the folder the open note's; both can be changed. In the editor, Create is Create and link (the user's choice): the editor stays open and a wikilink to each new note (its shortest, as the link suggestions write it) goes where it was dropped, inline for one, a line each for several; Insert here puts the text there instead.
* **A name taken is numbered** (`Ideas 2`, the first free number, names counted in any case as Markling does), with a line saying so, rather than asking to keep or replace as the ZIP import does: a dropped file is a new note, and nothing here is ever replaced from this dialog. A name typed by hand is left as it is; the server still refuses one taken (no base version), and the next free number is then tried.
* **The file's date is kept**, as for the import: `PUT /api/note` takes an optional `modified` when it creates a note (a time from 1970 to a day ahead), ignored when saving over one. The text is the file's, without a byte order mark and with LF line endings, as the repository's.
* **Where drops are caught:** one handler on the window (main.ts) for every page while logged in; the editor's own drop handler runs first and takes what lands in it (CodeMirror), passing `.md` files to the dialog and attaching the rest as before. Other files dropped outside the editor are not attached (which note they would go to is not clear on a search page or Home): a toast says to drop them into a note being edited. The outline shown while dragging hides over the editor, whose drop cursor shows where the file goes.
* **ZIP files dropped** (the user's request): asked about in a dialog, Import (the Account page's import, through the same function: check, conflict dialog, result) or, while editing, Attach, which uploads it as any other attachment. Dropped together with Markdown files, the dialogs come one after the other (`inTurn`), the editor's place for links kept until the last is closed. Import from a drop shows its progress in a toast instead of the Account row.
* **Not now:** `.markdown` and `.txt` files (only `.md`, the user's choice); the files the dropped note links to (the ZIP import brings notes with their attachments); dropping a folder; opening a `.md` file shared from another app on a phone (the PWA's share target takes text and links only).

## Table editing (2026-12-09)

* **What** (0.68.0, the user's request and choices; Requirements: 33): GFM tables edited as their Markdown, with help from the toolbar on a computer and from Tab, Enter and Alt+↑/↓ everywhere. No table editor drawn over the text: the editor shows Markdown, and the bundled font is monospaced, so a tidied table reads as a grid as it is.
* **The table controls take the blocks group's place** (the user's choice), in a table only: row above, row below, delete row, column left, column right, delete column, align, tidy, and inline code, which works in a cell. Nine buttons, as many as the blocks group with its new Table button, so the toolbar keeps its width and nothing moves when the cursor goes in or out of a table. Headings, lists, tasks, indenting, quotes and code blocks do not work in a GFM cell, so nothing usable is lost; Heading, in the text group, is dimmed. Rejected: a row of table buttons under the toolbar, as Find's (the sticky top bar would grow and shrink, and the text jump, each time the cursor crossed a table's edge); a bar floating over the table (it covers the line above, and the top bar already has a place for buttons); the table group always shown, dimmed outside tables (nine more buttons, making the toolbar wrap in narrower windows).
* **Tidy only on its button** (the user's choice): padding cells while typing moves text under the cursor, and doing it on Tab or Enter rewrites lines the user did not touch. No other command changes the spaces in cells: a new row copies the cell widths of the row it was added from (so a tidy table stays lined up), a new column has empty cells, a new alignment keeps the delimiter cell as wide. Tidy pads each cell as its column is aligned, puts a pipe at both ends of every row and one space inside each cell, adds the missing cells of short rows, and keeps cells past the header's. Wide characters (CJK, most emoji) count as two columns, combining marks as none: the bundled font has no glyphs for them, and the fallback font's are close to that.
* **Align** turns the cursor's column to the next alignment, in the order none, left, centre, right; the button's icon and name show the column's (the editor reports the table and its column's alignment to the toolbar as the cursor moves, as it does Undo and Redo).
* **Keys in a table, on every device** (`editor-table.ts`): Tab and Shift+Tab go to the next and previous cell, selecting its text, past the delimiter row, Tab in the last cell adding a row, and Shift+Tab in the first doing nothing (taken, so it never indents the table); on a phone, which has no Tab key, the toolbar's Indent and Outdent do the same, as they stand for Tab elsewhere. Enter adds a row below, the cursor in the same column; on an empty last row it clears that row and leaves the cursor out of the table, as Enter on an empty list item ends the list. Alt+↑ and ↓ are CodeMirror's own line moves, not a new Alt shortcut (see "Keyboard shortcuts"): in a table they move body rows only, and do nothing where a move would put a row above the delimiter row or out of the table.
* **Cells** are split on the pipes that are not escaped (`\|`), as GFM and the parser do: a pipe in inline code splits a cell too. The table is found in the syntax tree (`Table`). Rows keep what comes before them (indent, `>` in a quote) and whether they have outer pipes; a table cut to one column gets the outer pipes, without which a single cell is no table. Commands rewrite only the lines that change, each one Undo step.
* **Insert table:** two empty columns and one row, the cursor in the first header cell, on an empty line (or after the cursor's line), with blank lines around it: a paragraph right before or after would otherwise join the table.
* **Phones: no table controls** (the user's agreement). The phone toolbar's fixed order would break with a group swapped in, and a ninth button would be reached only by scrolling. On a 40-character line almost any real table wraps, so the hard part on a phone is reading wrapped pipe rows and placing the cursor in a cell with a finger, which buttons do not help. Enter, Indent and Outdent give phones the useful part. Later, if wanted: an Edit row dialog, a field per column, for the row the cursor is in.

## The download leaves out the auth folder (2026-12-10)

* **The ZIP download of the data folder leaves out all of `.auth/`** (0.68.2, the user's request), not only the login sessions: the password hash, the agent tokens, the push keys and the day of the last notification go too. They belong to the installation, not to the notes, and a copy holding the password hash is one more thing to keep safe. A restored copy has no password: it asks for one with a setup code, as on a first run, and makes new push keys (devices turn notifications on again). Before, the password hash was kept so a restored copy kept the password.
* The import still recognises a Markling download by `.auth/` beside `notes/`, for downloads made before; `config.yaml` is in every download, so new ones are recognised by it.

## OR and parentheses in search (2026-12-10)

* **What** (0.69.0): `OR`, in capitals and on its own, between two terms means either (`#garden OR #work`, `status:waiting OR status:blocked`); `( … )` makes the terms inside, all of them, one term (`(#garden is:open) OR #work`, `-(#garden is:done)`), nesting freely. Same syntax in the search box, widgets and the APIs (they all go through `parseQuery`).
* **OR binds tighter than the space between terms**, as in Google and Gmail: `is:open #garden OR #work due<today` is `is:open (#garden OR #work) due<today`. The common need is "this or that, plus the shared filters", written once this way; it is also what `#garden,work` already meant (alternatives inside one slot, every slot must match), so it adds no new rule to explain, the reason a general `OR` was left out on 2026-11-30 ("Tags widget: include and exclude"). Obsidian binds AND tighter; that would need parentheses for the common case. Parentheses cover the rest ("(A and B) or (C and D)"), so they came in the same step instead of reworking the same code later.
* **Not OR:** lowercase `or` (a word, as before: "or" is common in prose) and `"OR"` in quotes. An `OR` without a term on both sides is dropped, as a stray `,` after a tag is. A `(` with no `)` to close it (quotes skipped, nesting counted) is part of a word, so `(draft` still searches as before. `-` applies to one term or one group; there is no `NOT` or `AND` keyword (`-` and the space already say it). `|` was not added as a second spelling.
* **Parsed** (`query.ts`) into two more term kinds: `any` (two or more alternatives; a chain `a OR b OR c` is one) and `all` (a group of two or more; a group of one is that term, negated when the group is). The index flattens a group not left out into its terms, so `(a b) c` is searched exactly as `a b c`, and drops words without letters or digits inside groups as it does outside.
* **Searched** (`search-index.ts`): each term has one SQL condition for notes, tasks and files (`noteCondition`, `taskCondition`, `fileCondition`), combined with `OR` and `AND`. Alternatives and groups of words only, none left out (`garden OR plants`), join the FTS5 match as an expression (`("garden"* OR "plants"*)`), so best-first order and snippets work as for words; a word mixed with other terms (`garden OR #work`) is a subquery on the full-text index. A note found by such an alternative shows the line of the first one it has (a tag, an attribute, a link, or the words). For tasks, whose words are checked on the task's own text, an `OR` or group with words is checked on each row, its other terms read as columns of the query.
* **Notes or tasks:** a task `is:` term inside an `OR` or group makes the search one of tasks (`#garden OR is:open`: the open tasks, and every task of the garden notes), as one outside does. `is:note` there with a task term is refused, 400 `notes_and_tasks`, with a message under the search box or in the widget, rather than silently dropping half the query; outside any `OR`, `is:note` is still ignored with tasks, as before.
* **Files** have only a name and a folder: inside an `OR` or group, words and `folder:` test them, a tag, attribute, link or `is:note` term is false for a file and its `-` true, as `-#garden` alone already finds every file. So `hills OR #garden` finds the files named "hills", `#garden OR #work` none.
* **Left out by a group, not by a missing value:** a task's due-date condition is never NULL, so `-(due<today OR #work)` keeps the tasks with no due date.
* **`near:here`** inside parentheses is filled in by the client too (`near-here.ts`).
* No index schema change: nothing extracted changed, so `user_version` stays.

## Renaming and deleting while editing (2026-12-10)

* **What** (0.70.0, the user's request): the note's name in the top bar opens the "Rename, move or delete" dialog while editing too (it ignored taps before, so that Done came first). Renaming no longer means leaving the editor and coming back.
* **Saved first:** renaming waits for the files still uploading and the edits not yet saved, as Done does (up to 5 s), and sends the version the editor saved last as the base. When they cannot be saved (offline, refused, a conflict), the dialog says so and nothing is renamed: the server only renames a version it has.
* **The editor opens again, at the new address,** with the note as the server has it now: moving it can rewrite its own relative links, so the editor's copy would be stale. The cursor goes back to the same line and column (kept within the text), scrolled into view; the editor's history (undo) starts again, as after Done and Edit. A new note keeps its Discard button. Implemented as for New note: an edit request for the new path (`editWhenOpened`, now with the cursor), then the view restarts there.
* **A new note not created yet** (nothing typed, so never saved) has nothing to rename on the server: it only changes address, refused when a note is already there, and opens in the editor with the template for its new name (its heading).
* **Deleting while editing** saves what is on its way first, then deletes the version the editor saved last; Home opens, as from view mode. A new note not created yet is dropped without asking the server, and Home opens too (not the page before, as Discard does), with the same notice.

