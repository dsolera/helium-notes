# REST API

Helium Notes has a REST API at `/api/v1`, for scripts, phone shortcuts and anything that cannot speak MCP (AI agents: [mcp.md](mcp.md)). It reads, creates, changes, renames and deletes notes and attachments, searches with the full query syntax, and adds to a note or to today's journal entry. Every change goes through the same queue as the app's saves, and a change never overwrites a newer version.

`v1` only grows: fields, routes and parameters may be added; anything that would break a client (a field removed or renamed, a meaning changed) waits for `/api/v2`. `/api/health` reports Helium Notes' version.

## Turn it on

1. **Settings** → Agents and API access → **REST API**. Or in `/data/config.yaml` (read again at every request, no restart; the same for Docker Compose and `docker run`):

   ```yaml
   rest:
     enabled: true
   ```

   While it is off, every `/api/v1` path answers 404, as if it did not exist. Turning it off on the Settings page asks first, then revokes its tokens (a token made for the MCP server too keeps working there); turning it off in the file only suspends them.

2. **Account** → Agents and API access → **New…**: a name, the access (read only allows `GET` only; read and write allows everything, deleting included), **Works with: REST API** (shown when the MCP server is on too), an expiry, and your password (a code instead, with two-factor login on). Copy the token (`hn_…`): it is shown once.

Every request sends it: `Authorization: Bearer hn_…`. Logging in to the app does not open `/api/v1`, and a token does not open the app. Behind Cloudflare, see [mcp.md](mcp.md), "Behind Cloudflare" (add `/api/v1/` to the rule there if scripts are refused; with Cloudflare Access in front, scripts send a service token's two headers as well, or `/api/v1/*` gets an exception).

The examples below use:

```sh
M=https://notes.example.com/api/v1
T="Authorization: Bearer hn_…"
```

## Conventions

* **Paths** are a note's path without `.md`, or a file's path with its extension, from the top of the notes folder, as URL segments each encoded alone: `Projects/Garden plan` is `$M/notes/Projects/Garden%20plan`. A segment holding `/` or `\` once decoded (`%2F`), `.`, `..`, empty, starting with a dot or skipped by `ignore` (config.yaml) is refused (`400 invalid_path`), and so is a new note, a new name or a new folder with any of `# [ ] | < > : " ? *` in the name. A path in another case finds the note, and answers give it as it is spelt.
* **Versions.** A note's `version` (also its `ETag`) changes with its content. Replacing, renaming and deleting a note need `If-Match: <version>`: without it `428 precondition_required`, with an old one `409 conflict` and the note as it is now (`version`, `content`). Creating one needs `If-None-Match: *`: a note already there answers `409 exists`.
* **Bodies**: a note's Markdown as `text/markdown` (or `text/plain`), or JSON `{"content": "…"}`; other requests take JSON.
* **Answers** are JSON. Times are ISO 8601 (UTC), lines are counted from 1.
* **Errors**: `{"error": "<code>", …}`: `invalid_request` (400, with a `message`), `invalid_path` (400), `note_file` (400: a `.md` file is a note, not an attachment), `unauthenticated` (401, with `WWW-Authenticate: Bearer`), `forbidden_scope` (403: a read-only token writing), `home` (403: Home cannot be renamed, moved or deleted), `journal_entry` (403: a journal entry, a note named by its day in the journal folder, cannot be renamed or moved while the journal is on), `not_found` (404), `exists`, `conflict`, `in_use`, `journal_off` (409), `too_large` (413: notes 5 MB, files 100 MB), `storage_full` (507: a file past the storage limit set in config.yaml, with `used` and `limit` in bytes; notes are never refused), `precondition_required` (428), `too_many_attempts` (429: wrong tokens, by client address).
* No pagination: a personal notes folder lists quickly in one answer, and search has `limit`.

## Endpoints

| Method | Path | Token | Does |
|---|---|---|---|
| GET | `/notes?folder=` | read | Every note, or those in a folder and below: `{notes: [{path, name, folder, modified}]}` |
| GET | `/notes/{path}` | read | One note: `{path, name, folder, content, version, modified, tags}`, `ETag`; with `Accept: text/markdown`, the Markdown alone |
| PUT | `/notes/{path}` | write | Creates it (`If-None-Match: *`; `201`, `Location`) or replaces it (`If-Match`); answers `{path, version, modified}` |
| POST | `/notes` | write | Quick capture: `{content?, folder?, name?, template?}`, or the Markdown as the body. Named by the date and time ("2026-12-10 14.05") unless `name` is given, `2`, `3`… added when taken; from the template (Default when none is given), `content` after it. Without `folder`, in the folder the template names (`{{folder: …}}`), if any; `""` is the top folder. `201`, `Location` |
| PATCH | `/notes/{path}` | write | Renames or moves it: `{path: "new/path", moveAttachments?}` with `If-Match`; links to it rewritten as in the app; `moveAttachments` moves the files only it uses. Answers `{path, version, linksUpdatedIn, attachmentsMoved}`, `Location` |
| DELETE | `/notes/{path}` | write | Deletes it, with `If-Match`, into the bin with its history (the app's Bin page restores it); `?attachments=delete-unused` also deletes the files only it used, into the same bin entry. `204` |
| POST | `/append/{path}` | write | Adds the body at the end, on a line of its own, creating the note when missing (`201`, else `200`). No `If-Match`: an append loses nothing |
| POST | `/journal/today` | write | Adds the body to today's journal entry (the server's date), creating it from the journal template. `409 journal_off` while the journal is off |
| GET | `/journal` | read | `{folder, today}`: the journal folder (null while off) and the server's date |
| GET | `/backlinks/{path}` | read | `{path, backlinks: [{path, name, folder, line, text}]}`: the notes linking to it |
| GET | `/files?folder=&unused=1` | read | Attachments: `{files: [{path, name, folder, size, modified, usedIn}]}`; `unused=1` only those no note uses |
| GET | `/files/{path}` | read | The file's bytes, with `nosniff` and a sandboxing `Content-Security-Policy` |
| PUT | `/files/{path}` | write | Uploads the raw body (streamed, 100 MB at most) under exactly that name: a taken name is `409 exists`, never overwritten or renumbered; `.md` is `400 note_file`. `201`, `Location` |
| PATCH | `/files/{path}` | write | Renames or moves it: `{path: "new/path.ext"}`; links to it rewritten in every note. Answers `{path, linksUpdatedIn}` |
| DELETE | `/files/{path}` | write | Deletes it, into the bin, and the folders left empty; `?ifUnused=1` refuses one a note uses (`409 in_use`, with `usedIn`). `204` |
| GET | `/search?q=&limit=&sort=&kind=` | read | The full query syntax ([Search and widgets](manual/search.md)); `limit` per kind (default 30, up to 1000), `sort` `relevance`, `name` or `modified`, `kind` any of `notes,tasks,files`. Answers `notes`, `tasks`, `files` (plain-text snippets with their line), `more` per kind, and `indexing` while the index is being built |
| GET | `/tags` | read | `{tags: [{tag, notes}]}` |

## Examples

Quick capture, from a script or a phone shortcut:

```sh
curl -s -H "$T" -H "Content-Type: text/markdown" --data-binary "Call the plumber about the leak." $M/notes
curl -s -H "$T" -H "Content-Type: application/json" \
  -d '{"folder": "Inbox", "name": "Plumber", "content": "Call about the leak."}' $M/notes
```

Add a line to today's journal entry, or a task to a note:

```sh
curl -s -H "$T" -H "Content-Type: text/markdown" --data-binary "Planted garlic." $M/journal/today
curl -s -H "$T" -H "Content-Type: text/markdown" --data-binary "* [ ] Buy compost" "$M/append/Lists/Shopping"
```

Search:

```sh
curl -s -H "$T" "$M/search?q=is:open%20due<today&kind=tasks"
curl -s -H "$T" -G --data-urlencode "q=#garden OR #work" --data-urlencode "sort=modified" $M/search
```

Read a note, change it from the version read, and see a stale change refused:

```sh
curl -si -H "$T" "$M/notes/Projects/Garden%20plan" -H "Accept: text/markdown"   # note the ETag
curl -s -X PUT -H "$T" -H 'If-Match: "3f2a…"' -H "Content-Type: text/markdown" \
  --data-binary @garden-plan.md "$M/notes/Projects/Garden%20plan"
# → 409 {"error":"conflict","version":"…","content":"…"} if it changed meanwhile
```

Create a note, rename it, delete it:

```sh
curl -s -X PUT -H "$T" -H "If-None-Match: *" -H "Content-Type: text/markdown" \
  --data-binary "# Compost bins" "$M/notes/Ideas/Compost%20bins"
curl -s -X PATCH -H "$T" -H 'If-Match: "…"' -H "Content-Type: application/json" \
  -d '{"path": "Archive/Compost bins"}' "$M/notes/Ideas/Compost%20bins"
curl -s -X DELETE -H "$T" -H 'If-Match: "…"' "$M/notes/Archive/Compost%20bins"
```

Upload a file, then link it from a note:

```sh
curl -s -X PUT -H "$T" --data-binary @receipt.pdf "$M/files/Inbox/attachments/receipt.pdf"
curl -s -H "$T" -H "Content-Type: text/markdown" --data-binary "![[receipt.pdf]]" "$M/append/Inbox/Receipts"
```

A phone shortcut (iOS Shortcuts, Android HTTP Shortcuts or Tasker) is the quick capture above: a `POST` to `$M/notes` or `$M/journal/today` with the `Authorization` header and the text as the body (`Content-Type: text/markdown`).
