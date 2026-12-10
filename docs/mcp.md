# Agent access (MCP)

Markling has an MCP server built in, at `/api/mcp`: an AI agent (Claude Code, a script on the Claude API, any MCP client) searches, reads and writes your notes through Markling, never by opening the notes folder. It uses MCP's Streamable HTTP transport, stateless, and answers both the current protocol and the 2025 one. It cannot delete notes or change attachments, so an agent that goes wrong leaves nothing an edit cannot repair (the design: [decisions.md](decisions.md), "Agent access through MCP").

## Turn it on

1. **Settings** → Agents and API access → **MCP server**, and enter your password. Or by hand, in `/data/config.yaml` (read again at every request, no restart; the same for Docker Compose and `docker run`):

   ```yaml
   mcp:
     enabled: true
   ```

   While it is off, `/api/mcp` answers 404 as if it did not exist, and no token works there.

2. **Account** → Agents and API access → **New…**: a name (what will use it), the access (read only to search and read; read and write to also create, edit and rename), an expiry, and your password, asked again. Copy the token (`mk_…`): it is shown once. Make one token per agent or device, so each can be revoked alone; the list shows when and from where each was last used.

The agent sends the token in every request: `Authorization: Bearer mk_…`. Logging in to the app does not open `/api/mcp`, and a token does not open the app.

## Connect an agent

The address is your Markling's, followed by `/api/mcp`: `https://notes.example.com/api/mcp` behind your reverse proxy, or `http://<host-ip>:3000/api/mcp` on the local network.

**Claude Code:**

```sh
claude mcp add --transport http markling https://notes.example.com/api/mcp \
  --header "Authorization: Bearer mk_…"
```

The New token dialog shows this command with the token and your Markling's address already in it, for an MCP token. Then ask it, for example, "What open tasks do I have in my garden notes?". `claude mcp list` shows whether it connects.

**A script on the Claude API** (the MCP connector: Anthropic's servers call your Markling, so it must be reachable from the internet over HTTPS):

```sh
curl https://api.anthropic.com/v1/messages \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "anthropic-beta: mcp-client-2025-11-20" \
  -H "content-type: application/json" \
  -d '{
    "model": "claude-opus-5-5",
    "max_tokens": 4096,
    "mcp_servers": [{"type": "url", "name": "markling", "url": "https://notes.example.com/api/mcp", "authorization_token": "mk_…"}],
    "tools": [{"type": "mcp_toolset", "mcp_server_name": "markling"}],
    "messages": [{"role": "user", "content": "Which tasks are overdue?"}]
  }'
```

Connectors added on claude.ai or in Claude Desktop sign in with OAuth, which Markling does not offer yet.

## Tools

Paths are from the top of the notes folder, with `/`; a note's without `.md` (`Projects/Garden plan`), a file's with its extension. A path in another case finds the note, and the answer gives it as it is spelt. Times are ISO 8601 (UTC), lines are counted from 1, and everything comes back as JSON text.

| Tool | Arguments | Answers |
|---|---|---|
| `search` | `query` (the full search syntax, as in the app), `limit` (1–1000, default 20 of each kind), `sort` (`relevance`, `name`, `modified`) | `notes` (path, name, folder, modified, a plain-text `snippet` and its `line`), `tasks` (note, line, text, `state`, `due`, `repeat`), `files` (path and the notes using them), `more` for each kind, and `indexing` while the index is still being built |
| `read_note` | `path`, `backlinks` (optional) | `content` (the Markdown), `version`, `modified`; with `backlinks`, the notes linking to it with the line of each link |
| `list_notes` | `folder` (optional) | every note, or those in the folder and below: path, name, folder, modified |
| `list_tags` | none | every tag (without `#`, lowercase) with its number of notes |

With a **read-and-write** token the agent also sees (a read-only token does not even list them):

| Tool | Arguments | Does |
|---|---|---|
| `create_note` | `path`, `content` | Creates the note, and its folders. Refused when a note is there (in any case), and for a hidden, skipped or `..` path |
| `edit_note` | `path` and either `content` with `version`, or `append` | Replaces the whole note, only from the version read: if it changed meanwhile, in the app or elsewhere, nothing is written and the agent is told to read it again. Or adds `append` at the end, on a line of its own, without a version (an append loses nothing) |
| `append_to_journal` | `text` | Adds to today's journal entry (the server's date), creating it from the journal template (`templates/Journal.md`) as the app does. Refused while the journal is off |
| `rename_note` | `path`, `to`, `version`, `move_attachments` | Renames or moves the note from the version read, rewriting the links to it as the app does; with `move_attachments`, the files only it uses go to its new folder's attachments folder. Home stays where it is |

Each answers the note's path and its new `version`. Every change goes through the same queue as the app's saves, so an agent and the app can never both change a note from the same version: one goes through, the other is refused.

A note's `version` changes with its content; `edit_note` and `rename_note` need it back, so they never overwrite a change made meanwhile. Refusals (no such note, an empty search, a search asking for notes and tasks at once) come back as tool errors with a sentence saying what to do.

The search syntax is the one in the README ("Search and widgets") and in the `search` tool's description, which agents read: words, `"phrases"`, `#tags`, `attribute:value`, comparisons (`due<today`), `is:open` and the other task states, `folder:`, `-` to leave out, `OR` and parentheses.

## Security

- Tokens are kept only as SHA-256 hashes, in `/data/.auth/sessions.db`. Revoke one on the Account page; `markling reset-password` revokes them all. Changing the password or logging out other devices does not.
- Wrong tokens are rate-limited by client address, like logins. Behind a reverse proxy, set `MARKLING_TRUSTED_PROXIES` to it, or every request looks like the proxy's (one limit for everyone, and its address shown as each token's last).
- Requests sent by a web page from another site are refused (`Origin` checked), and a session's cookie never works on `/api/mcp`.
- Notes can hold text you did not write (pasted pages, shared messages) that tries to steer the agent. The server tells agents to treat notes as data; read-only tokens, and the version check on edits to come, limit what such text could make an agent do. What a cloud agent reads passes through its provider.
