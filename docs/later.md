# Later

Ideas agreed on but deliberately not built yet, with enough context to pick them up.

## Save unsaved edits in the background (2026-11-26)

**Today.** When a note cannot be saved (offline), Done opens a dialog: keep editing, or leave with the changes kept on the device as a draft. The draft is only saved once the note is opened again and "Restore them" is chosen (decisions.md, Editing and saving).

**Idea.** Done always leaves the editor, and saving carries on in the background:

* View mode shows the user's version, not the server's, with a "Not saved yet" mark in the top bar.
* Markling keeps retrying while the app is open, also after moving to other notes, and at start-up and when the connection returns it saves the drafts of every note, without opening them.
* A note changed elsewhere meanwhile is never overwritten: the draft stays on the device and the conflict choice is offered the next time the note is opened.

**Why later.** It needs a small sync queue over all drafts rather than one saver per open editor, and overlaps with the offline and PWA work (Requirements: Mobile, PWA and offline): the service worker, background sync and quick notes written offline (requirement 34) should share it. "Full offline editing and sync of existing notes" stays out of scope; this only finishes saving edits already made.

## Test the phone toolbar in the installed PWA (2026-11-26)

**When.** As soon as Markling can be installed (Requirements: 31), on the NAS staging container, since installing needs HTTPS.

**Test.** On the Android phone, in the installed app: open a note for editing, open the keyboard, then collapse it. The formatting toolbar must stay 53px tall and sit directly on the navigation bar, with nothing below it and nothing covered by the bar. Repeat with the keyboard open: the toolbar sits directly on the keyboard.

**Why.** In Chrome the toolbar was too tall after the keyboard closed, because Chrome reported the navigation bar's height as `env(safe-area-inset-bottom)` although the page already ended above that bar. Editing now ignores the bottom inset entirely (decisions.md, "No bottom safe-area inset while editing"). Confirmed in a Chrome tab, not yet in the installed app, where there is no address bar. If the installed app draws the page behind the navigation bar (Android 15+ draws apps edge to edge), the bar would cover the bottom of the toolbar, and the column would need to stop above it.
