# The app, account and appearance

[Manual](../../README.md) · [Setup and configuration](../../README.md)

## Installing, offline and sharing

Over HTTPS, Helium Notes can be installed as an app once you are logged in: in Chrome on Android, menu ⋮ → **Add to home screen** → **Install**; in Safari on iPhone, Share → **Add to Home Screen**; in Chrome or Edge on a computer, the install icon in the address bar. The installed app opens in its own window, without the browser's bars.

It keeps a copy of the app itself on the device, so it starts even when the server cannot be reached. It always uses the server's latest version when it can. Browsers allow installing only over HTTPS: the development server, opened over plain HTTP, cannot be installed.

When the server cannot be reached (installed or not):

* **Every note:** the device keeps a copy of every note, brought up to date whenever the app is used online (every couple of minutes, and as soon as the connection is back), so any note can be read, without its images; widgets show their last results. They can be edited too: the pencil opens the editor, and the changes are saved once the server is back, merged with any made elsewhere meanwhile (even if you left the note). The editor is kept on the device once the installed app has been used online. Their lists work as well (see [Lists](tasks-and-lists.md#lists)).
* **Navigation:** Home, Search, `+` and Today stay where they are (the bottom bar on a phone, the top bar on a computer); the menu comes back with the connection. Today opens today's entry by this device's date: the copy kept on the device, or a new entry from the journal template, saved once the server is back. An entry made elsewhere since the app was last online cannot be opened offline.
* **New notes:** `+` works as usual, with the folders and templates this device last saw, and so does a link to a note that does not exist yet. The note is created once the server is back. If a note with its name was created elsewhere meanwhile, yours is saved as "Plan 2" instead, and Helium Notes says so. Templates changed elsewhere are picked up as soon as the app is back online.
* **Search:** searching needs the server, so the magnifier lists every note on this device by name instead; typing keeps those whose name contains what you typed (`plan` finds "Garden plan"). Notes created offline and not saved yet come first. Any other page shows "Cannot connect", with how many notes this device has and a link to Search.
* **Not offline:** renaming and deleting notes, and attaching files (the paperclip is faint, and tapping it says why). While writing, link suggestions offer the notes this device last saw, and tags are not suggested.

**Behind a sign-in page of your proxy** (Cloudflare Access, for example), a message says when that sign-in may have expired, with **Reload** to sign in again. Until then Helium Notes works as offline, and what you wrote is saved afterwards.

Logging out removes everything Helium Notes kept on the device: the app's copy, the notes kept, notes created, edits and list changes not sent yet.

Installed on Android from Chrome (or another Chromium browser: Edge, Samsung Internet), Helium Notes appears in the share sheet of other apps; Firefox does not support this, so install it from Chrome to share into it. Whatever you share (text, a web page, photos or other files) becomes a new note named by the date and time, with the files attached, and opens for editing. In a browser tab rather than the installed app, Helium Notes shows what it received and asks before saving it, as any website could have sent it. Without a connection, shared text becomes a new note on the device, opened for editing and saved once the server is back; files need a connection.

## Account and devices

### Finding a setting

On the Settings and Account pages, the button at the title's right (or Ctrl+F) opens a field. Type a word, such as "dark", "backup" or "2fa": only the settings that match stay, ready to change, and those on the other page are listed under them, a tap away. ×, Escape or Back brings the whole page back. The magnifier in the toolbar still searches your notes.

### Devices and password

**Account**, in the menu, lists the devices logged in: each phone, computer and installed app has its own session.

* Each shows when it logged in, when it was last used and from which address. Those that get notifications of tasks due say so (they are turned on in Settings).
* End any one of them, or all but this one, for example after losing a phone.
* The password is changed here too, which logs out the other devices.
* Failed logins are rate-limited.

### Storage

**Storage**, at the bottom of the Account page (with the space used in all), opens a page of its own. It is not in the menu, as it is rarely needed; Settings links to it too, under History and bin.

* **Space used** in the data folder: notes, attachments, history, bin, everything else (index, templates, settings, sessions) and the total.
* **Download** of the whole folder as a ZIP file. Tick **Include history** and **Include the bin** to add those two; both are unticked whenever the page opens. What the file holds, and how to restore it: [Data and backups](../../README.md#data-and-backups). A very large one (over 65 535 files or 4 GB) is a ZIP64 file, which current unzip tools, Windows, macOS and 7-Zip open.

**A storage limit** can be set in `config.yaml` only, not in Settings:

```yaml
storage:
  limit: 20 GB    # KB, MB, GB or TB; off (the default) for none
```

* It counts the whole data folder, as the total on this page.
* Past it, files are no longer attached (in the editor, shared to the app or through the REST API). Notes are still created, edited, versioned and imported, so nothing written is lost.
* Emptying the bin or deleting files frees space.
* The page shows the limit below the total, with the share used, and an alert at the top once it is reached.

### Importing notes

**Import notes**, on the Storage page, merges a ZIP file of notes and attachments (an Obsidian vault, a zipped folder of notes; 1 GB at most) into the notes folder. A ZIP file holding a single folder is unpacked from inside it.

**A file already there with other content:** it asks, for each, whether to keep that one or use the imported one. For a note kept, the imported text goes to the bin (from `import`), unless the note's history already has it.

**A Helium Notes download** is recognised:

* Its notes go into the notes folder and its templates into the templates folder. Its settings and password are left out.
* Its history and bin, if it has them, are added to those here: two ticked boxes in the dialog, to untick to leave them out. Versions join each note's history without replacing any, bin entries are added whole, and entries older than `bin.keep-days` are left out.

### Two-factor login

Optional: logging in then asks for a code from an authenticator app (any that does TOTP) after the password. To turn it on:

1. **Account** → Login → **Two-factor login** → **Turn on…**, and enter your password.
2. Scan the QR code with the app. On the phone itself, tap the link under it, or copy the key.
3. Enter the code the app shows.
4. Keep the ten **recovery codes** somewhere else than on that phone: each replaces a code once, and they are not shown again.

The page says how many recovery codes are left, and **New codes…** replaces them all.

* **Where your password is asked again** (making a token, allowing an app, sharing a folder), a code is asked instead. Changing the password asks for both.
* **Each code works once,** so two in a row can mean waiting up to 30 seconds for the next.
* **Codes depend on the time:** the server's clock must be right.
* **With a lost phone,** log in with a recovery code, end the phone's session, turn two-factor login off with another, and on again with the new phone. With the recovery codes lost too, see [Password and search index](../../README.md#password-and-search-index).

### Agents and API access

Two ways in for programs, both off until you turn them on:

| | MCP server, `/api/mcp` | REST API, `/api/v1` |
|---|---|---|
| For | AI agents, such as Claude Code, the Claude API or a custom connector on claude.ai (shared by Claude Desktop and the phone app) | Scripts and phone shortcuts |
| Reads | Searches and reads your notes | The same, and files |
| Writes, with a read-and-write token | Creates, edits, renames and adds to notes, adds to today's journal entry, and moves notes to the bin; never changes an attachment | The same, and writes, renames and deletes files |
| Signs in with | A token, or OAuth on Helium Notes' Connect an app page | A token |
| Full guide | [MCP server](../mcp.md) | [REST API](../api.md), with `curl` examples |

Neither overwrites a change made meanwhile: each change is made from the version read.

**Turning them on:** **Settings** → Agents and API access, or in `/data/config.yaml` (no restart, the same for Docker Compose and `docker run`):

```yaml
mcp:
  enabled: true
rest:
  enabled: true
```

While off they do not exist, and no token works. Turning one off on the Settings page asks first and revokes its tokens (and, for MCP, the apps signed in with OAuth); turning it off in `config.yaml` only suspends them.

**Making a token:** **Account** → Agents and API access → **New…** asks for a name, read only or read and write, where it works (the MCP server, the REST API), an expiry (30 days, 90 days, a year, or never) and your password again. The token is shown once, to copy; it is sent as `Authorization: Bearer hn_…`.

**Keeping an eye on them:**

* The list shows when and from where each token was last used, and **Revoke** ends one at once.
* `reset-password` revokes every token. Changing the password or logging out the other devices does not.
* Tokens never open the app itself, and logging in to the app never opens `/api/mcp` or `/api/v1`.
* Wrong tokens are rate-limited by address, like logins.

## Appearance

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

## Keyboard shortcuts

With a keyboard: `/` search, `n` new note, `e` edit, `t` today's journal entry, `g h`, `g j`, `g s` go to Home, the journal and search, `?` Help. On the Settings and Account pages, Ctrl+F finds a setting, and in Help it goes to its search field. While editing: Ctrl+Enter or Escape for Done, Ctrl+S to save now, Ctrl+B, Ctrl+I, Ctrl+E and Ctrl+Shift+X for bold, italic, code and strikethrough, Ctrl+K for a link, Ctrl+click to open a web link, Ctrl+F to find and replace (⌘ on a Mac). The **Help** dialog, at the bottom of the menu, lists them with a summary of the syntax.
