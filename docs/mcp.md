# Agent access (MCP)

Helium Notes has an MCP server built in, at `/api/mcp`: an AI agent (Claude Code, a script on the Claude API, any MCP client) searches, reads and writes your notes through Helium Notes, never by opening the notes folder. It uses MCP's Streamable HTTP transport, stateless, and answers both the current protocol and the 2025 one. It cannot change attachments, and deleting a note moves it to the bin, where it can be restored with its history, so an agent that goes wrong leaves nothing that cannot be repaired; every change it makes is a version of its own in the note's history, named by its token (the design: [decisions.md](decisions.md), "Agent access through MCP").

## Turn it on

1. **Settings** → Agents and API access → **MCP server**. Or by hand, in `/data/config.yaml` (read again at every request, no restart; the same for Docker Compose and `docker run`):

   ```yaml
   mcp:
     enabled: true
   ```

   While it is off, `/api/mcp` answers 404 as if it did not exist, and no token works there. Turning it off on the Settings page asks first, then revokes its tokens (a token made for the REST API too keeps working there) and disconnects the apps signed in with OAuth; turning it off in the file only suspends them.

2. **Account** → Agents and API access → **New…**: a name (what will use it), the access (read only to search and read; read and write to also create, edit and rename), an expiry, and your password, asked again (a code instead, with two-factor login on). Copy the token (`hn_…`): it is shown once. Make one token per agent or device, so each can be revoked alone; the list shows when and from where each was last used.

The agent sends the token in every request: `Authorization: Bearer hn_…`. Logging in to the app does not open `/api/mcp`, and a token does not open the app.

## Connect an agent

The address is your Helium Notes', followed by `/api/mcp`: `https://notes.example.com/api/mcp` behind your reverse proxy, or `http://<host-ip>:3000/api/mcp` on the local network.

**Claude Code:**

```sh
claude mcp add --transport http helium-notes https://notes.example.com/api/mcp \
  --header "Authorization: Bearer hn_…"
```

Then ask it, for example, "What open tasks do I have in my garden notes?". `claude mcp list` shows whether it connects.

**A script on the Claude API** (the MCP connector: Anthropic's servers call your Helium Notes, so it must be reachable from the internet over HTTPS):

```sh
curl https://api.anthropic.com/v1/messages \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "anthropic-beta: mcp-client-2025-11-20" \
  -H "content-type: application/json" \
  -d '{
    "model": "claude-opus-5-5",
    "max_tokens": 4096,
    "mcp_servers": [{"type": "url", "name": "helium-notes", "url": "https://notes.example.com/api/mcp", "authorization_token": "hn_…"}],
    "tools": [{"type": "mcp_toolset", "mcp_server_name": "helium-notes"}],
    "messages": [{"role": "user", "content": "Which tasks are overdue?"}]
  }'
```

**claude.ai, Claude Desktop and the Claude phone app** (a custom connector: Customize → Connectors → Add → Custom → Web):

1. A name, and the address `https://notes.example.com/api/mcp`.
2. Authentication, either:
   * **Sign in now** (OAuth, the simplest: no token to copy). Claude registers itself with Helium Notes and opens Helium Notes' **Connect an app** page: log in if asked, choose read only or read and write, enter your password (or a code, with two-factor login on) and **Allow**. The connection then appears on the Account page, under Agents and API access, where Revoke ends it.
   * **No sign in**, with a token made by hand under **Request headers** (or **API key**, sent as **Authorization: Bearer**). Where the value is sent as typed, write it whole, `Bearer hn_…`, with the space. Request headers is in beta in claude.ai, so it may not show yet on every account.

The connector is the same in all three apps once added. It connects from Anthropic's cloud, not from your device, so Helium Notes must be reachable from the internet over HTTPS (a LAN address does not work); a settings change needs the connector removed and added again.

**Claude Desktop on your LAN only**, without exposing Helium Notes: a local bridge such as the community package `mcp-remote` (Node.js on that computer), in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "helium-notes": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://notes.lan/api/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer hn_…" }
    }
  }
}
```

The token goes in `env` to avoid quoting the space on Windows. With a certificate from your own authority, point `NODE_EXTRA_CA_CERTS` (in the same `env`) at its `.pem` file.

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
| `edit_list` | `path`, `list` (optional, from 0), `action` (`add`, `check`, `uncheck`, `remove`, `clear`, `reset`), `items` (their text, for the first four) | Changes a checklist (a list marked `[list: checklist]`) as the app does ([Lists](manual/tasks-and-lists.md#lists)), without a version: each change is made on the note as it is. `add` puts each item at the end, or unticks it when it is there already; the others find items by their text (the first line, without its box). Answers the checklist's items after it, and `notFound` for the items it could not find |
| `rename_note` | `path`, `to`, `version`, `move_attachments` | Renames or moves the note from the version read, rewriting the links to it as the app does; with `move_attachments`, the files only it uses go to its new folder's attachments folder. Home stays where it is, as do journal entries while the journal is on |
| `delete_note` | `path`, `version` | Moves the note, from the version read, to the bin (the app's Bin page restores it, with its history); its attachments stay. Home cannot be deleted |

Each answers the note's path and its new `version`. Every change goes through the same queue as the app's saves, so an agent and the app can never both change a note from the same version: one goes through, the other is refused.

A note's `version` changes with its content; `edit_note`, `rename_note` and `delete_note` need it back, so they never overwrite a change made meanwhile. Refusals (no such note, an empty search, a search asking for notes and tasks at once) come back as tool errors with a sentence saying what to do.

### Icons

Whatever else is on, an agent can put **Font Awesome Free icons** in a note's text ([Icons](manual/icons-diagrams-math.md#icons)): `icon:car` (a solid icon, or the brand of that name: `icon:github`), `icon:bell/outline` (the outline style, where the icon has one), by Font Awesome's own names ([the free icons](https://fontawesome.com/search?ic=free)). The server's instructions say so, as do the descriptions of `create_note`, `edit_note` and `append_to_journal`. Each icon written in the text is looked up, and a name that does not exist comes back in `warnings`, once, with its line; the note is saved anyway:

```json
{ "path": "Plan", "version": "…", "modified": "…",
  "warnings": ["Icon at line 3: no icon icon:cart-shoping in Font Awesome Free 7."] }
```

### QR codes

An agent can put a **QR code** in a note with a ```` ```qr ```` block holding its text ([QR codes](manual/icons-diagrams-math.md#qr-codes)). The server's instructions and the descriptions of the same three tools say how. A block that cannot be drawn (no text, more than 2331 bytes, a setting other than `caption` and `text`) comes back in `warnings`, with the line of its opening fence; the note is saved anyway:

```json
{ "path": "Guests", "version": "…", "modified": "…",
  "warnings": ["QR code at line 3: the block has no text to put in the code."] }
```

### Diagrams

While diagrams are on (Settings → Notes → Diagrams, or `mermaid.enabled` in `config.yaml`; [Diagrams](manual/icons-diagrams-math.md#diagrams)), an agent can draw **Mermaid diagrams** in the notes it writes, with the same icons. The server's instructions say how (the diagram types, which tags labels keep, how to write icons, that Helium Notes sets the theme and font), and so do the descriptions of `create_note`, `edit_note` and `append_to_journal`, as some clients do not show the instructions to the model. While diagrams are off, nothing is said about them.

Icons are written as in the text, and Mermaid's own syntax works too:

| Write | Draws |
|---|---|
| `icon:car`, `fa:fa-car`, `fas:fa-car` | a solid icon, in a label (`icon:` and `fa` also find brands: `fa:fa-github`) |
| `icon:bell/outline`, `far:fa-bell` | a regular (outlined) icon |
| `icon:github`, `fab:fa-github` | a brand's icon |
| `A@{ icon: "icon:tree", label: "Tree" }`, `A@{ icon: "fa:tree" }` | a node that is the icon, with its label under it |

````markdown
```mermaid
flowchart LR
  Me[icon:user Me] -->|pushes| Repo[icon:github Repository]
  Repo --> CI@{ icon: "icon:gears", label: "Build" }
  CI --> Bell[icon:bell/outline Notification]
```
````

The Pro sets (`fal:`, `fak:`) and other icon sets (`logos:`) are not available.

`create_note`, `edit_note` and `append_to_journal` check each diagram in what they write, and when Mermaid cannot read one, or an icon does not exist (a misspelt name, a Pro or other set), the answer adds `warnings`: one sentence per problem, with the line of its opening fence (in the note, or in the text added for an append) and what is wrong; Mermaid's message quotes the place.

```json
{ "path": "Plan", "version": "…", "modified": "…",
  "warnings": ["Diagram at line 5: Parse error on line 3: | ...rt LR A --> B B -> C | ---------------------^ | Expecting 'SEMI', 'NEWLINE', … got 'MINUS'"] }
```

The note is saved anyway, so the agent fixes the diagram with `edit_note` from the version answered. Only the syntax and the icon names are checked: a few mistakes (a gantt task's date) show only when the note is drawn. While diagrams are off, nothing is checked.

While math is on (Settings → Notes → Math, or `math.enabled` in `config.yaml`; [Math and calculations](manual/icons-diagrams-math.md#math-and-calculations)), the instructions and the same three tools' descriptions also say how to write **LaTeX formulas** (`$…$`, `$$ … $$`, ```` ```math ````) and **calculations** (```` ```calc ```` blocks, `` `=expression` ``, and between a table's cells, `` `=B1*C1` ``), and that results are not written into the note: Helium Notes shows them. Each formula an agent writes is read with Temml and each calculation line parsed with mathjs; what cannot be read comes back in `warnings`, with its line:

```json
{ "path": "Sums", "version": "…", "modified": "…",
  "warnings": ["Formula at line 3: Unexpected end of input in a macro argument, expected '}' at end of input: \\frac{a", "Calculation at line 6: Parenthesis ) expected (char 7)"] }
```

Calculation lines are only parsed, not evaluated, since a variable can come from another block or an attribute of the note. The note is saved anyway. While math is off, nothing is said or checked.

### Search syntax

The search syntax is the one in the manual ([Search and widgets](manual/search.md)) and in the `search` tool's description, which agents read: words, `"phrases"`, `#tags`, `attribute:value`, comparisons (`due<today`), `is:open` and the other task states, `folder:`, `-` to leave out, `OR` and parentheses.

## Behind Cloudflare

*Through a Cloudflare Tunnel, Claude's MCP calls went through with Cloudflare's default settings (tested 2026-12-10). Signing in with OAuth worked too (tested the same day) once the discovery documents were let through: a WAF rule skipping everything for `/.well-known/` (and `/api/`), as below; Helium Notes then names the public address from the tunnel's `X-Forwarded-Host` (0.76.4). Other clients (a script, `curl`, an agent with an unusual user agent) may still get a 403 while the browser works; then a WAF custom rule skipping everything for `/api/mcp` was enough in an earlier test. The rest of this section is not tested, Cloudflare Access included.*

A browser passes Cloudflare's checks; an agent or a script (no cookies, no JavaScript, an unusual user agent) is often refused before the request reaches Helium Notes. To tell which refused, send a request from outside your LAN:

```sh
curl -si -X POST https://notes.example.com/api/mcp \
  -H "Authorization: Bearer hn_…" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -30
```

| The answer | Refused by |
|---|---|
| A JSON body, `{"error": …}` | Helium Notes: the error says why (a 401 is a missing or wrong token, a 404 the MCP server turned off) |
| An HTML page with `server: cloudflare`, maybe `cf-mitigated: challenge`, "Sorry, you have been blocked", error 1010 or 1020 | Cloudflare's bot and security checks |
| A redirect to `….cloudflareaccess.com`, or a page from Cloudflare Access | Cloudflare Access (Zero Trust) protecting the hostname |

### Bot and security checks

Let the token routes skip them; Helium Notes itself requires a token there and rate-limits wrong ones:

* *Security → WAF → Custom rules* (**enough when a client was refused**): a rule matching `http.request.uri.path eq "/api/mcp"`, action **Skip**, with everything it offers to skip ticked (the remaining custom rules, rate limiting, managed rules, Super Bot Fight Mode where the plan has it, and the other components listed). For the REST API, add `or starts_with(http.request.uri.path, "/api/v1/")`; for signing in with OAuth, `or starts_with(http.request.uri.path, "/.well-known/") or starts_with(http.request.uri.path, "/api/oauth/")` (Cloudflare refused the discovery documents by default).
* *Rules → Configuration Rules* (only if the rule above is not enough): for the same expression, **Browser Integrity Check** off.
* *Security → Bots*: **Bot Fight Mode** (the free plan's) cannot be skipped by a rule; if it is on, it has to be turned off for the whole site. Look also at **Block AI bots** and at rules that challenge by country or user agent.

### Cloudflare Access in front of Helium Notes

*From Cloudflare's and Anthropic's documentation (read 2026-12-29), not tested with Helium Notes.*

The whole host name can be put behind a [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) application (*Zero Trust → Access → Applications*, self-hosted), with a policy that says who gets in: an **Allow** policy for your email address, say. Cloudflare then asks a browser to sign in before anything reaches Helium Notes. Helium Notes' own login stays, as a second lock.

That works for people with a browser. Agents and scripts cannot go through Access' sign-in page: they get it, or a redirect to it, instead of an answer. Cloud agents (claude.ai's connectors, the Claude API) also call from their provider's servers, not from your device, so a policy that lets in your own addresses does not let them in. The token routes therefore need a way through, one of these:

| Who calls | What to do |
|---|---|
| Claude Code, your own scripts: anything that can send headers of your choice | A service token (custom headers) |
| claude.ai, Claude Desktop, the phone app, the Claude API's MCP connector, and other cloud agents that only send Helium Notes' token | An exception for the routes they use |

**A service token** keeps Access in front of everything. Create one (*Zero Trust → Access → Service credentials*, or *Service Auth*), and add to the Helium Notes application a policy with the action **Service Auth** that includes it (with Allow, Access would still ask to sign in). The agent sends two more headers, besides Helium Notes' token:

```sh
claude mcp add --transport http helium-notes https://notes.example.com/api/mcp \
  --header "Authorization: Bearer hn_…" \
  --header "CF-Access-Client-Id: …" --header "CF-Access-Client-Secret: …"
```

The same two headers go with every request to the [REST API](api.md). Access can also read the service token from a single header, but do not choose `Authorization` for it: Helium Notes' token is there. A script on the Claude API cannot send these headers (its MCP connector sends only the `authorization_token`), nor can a claude.ai connector unless Anthropic approves those header names.

**An exception for the token routes**: a second Access application, for these paths only, with a **Bypass** policy. The more specific path wins over the application for the whole host.

| Path | Needed for |
|---|---|
| `notes.example.com/api/mcp` | MCP |
| `notes.example.com/api/v1/*` | The REST API |
| `notes.example.com/.well-known/*`, `notes.example.com/api/oauth/register`, `notes.example.com/api/oauth/token` | Signing in with OAuth (claude.ai's **Sign in now**), besides `/api/mcp`. The **Connect an app** page (`/oauth/authorize`) opens in your browser, so it can stay behind Access |
| `notes.example.com/api/share/v1/*` | [Shared folders](manual/sharing.md#shared-folders-between-instances), when the other Helium Notes calls this one |

Add only those you use. In a path, `*` stands for what comes after the slash, not for the path without it.

* **Who the exception is for:** *Everyone*, or only the provider's addresses (*IP ranges*) when it publishes them: [Anthropic's](https://platform.claude.com/docs/en/api/ip-addresses) are under "Outbound IP addresses", and can change, with notice. All its customers share them, so they narrow who can knock and do not say who is calling. Agents whose provider publishes no addresses, or that call from anywhere, need *Everyone*.
* **What still protects those routes:** Helium Notes itself. MCP and the REST API want a token, wrong ones are rate-limited, and both are off until turned on in Settings; the OAuth documents and registration are public by design, and allowing an app asks for your password. Bypass turns Access off for those paths and its requests are not logged by Cloudflare: Helium Notes' log and each token's last use (Account page) are what you have. Never bypass `/api/*` or the whole host.

**When the Access session ends** while Helium Notes is open. *Tried with a stand-in for Access that redirects every request to a sign-in page on another address, or answers 401 (0.152.0, Chromium, emulated phone), not with Access itself.* Access has its own session, 24 hours by default, up to a month, apart from Helium Notes'. It can only ask you to sign in when a page is opened, not in the requests an open page makes by itself (saving, ticking a task, following a link inside the app):

* **Helium Notes says that your sign-in may have expired,** in a banner on every screen. **Reload** brings up Access' sign-in page. (Before 0.152.0 it only said Offline, or "Could not save": reload the page by hand.)
* **Until then it works as offline:** it shows the notes kept on the device and keeps what you type. You are not logged out of Helium Notes and nothing on the device is wiped.
* **Once signed in,** what was kept is saved. Signing in from another tab of the same browser is enough too: the open page then saves by itself and the banner goes away.
* Longer sessions make it rarer: raise the application's session duration, and the global one, which decides how often you really sign in.

Paths with a Bypass policy, and requests with a service token, have no such session, so agents, scripts and shared folders are not cut off this way. Notifications do not pass through Access: the server sends them to the browser's push service.

Access is not the only thing that may refuse an agent: the bot and security checks above apply to the bypassed paths too.

### The client's address

Every request reaches Helium Notes from the `cloudflared` connector, which puts the client's address in `X-Forwarded-For`. List the connector in `HELIUM_TRUSTED_PROXIES` (its address, or `172.16.0.0/12` when it runs in a container on the same Docker network; [Behind a reverse proxy](../README.md#behind-a-reverse-proxy)). Without it, every agent and device shares one rate limit, so a few wrong tokens from anyone block everyone for a while, and the Account page shows the connector's address as each token's and device's last.

## Signing in with OAuth

Helium Notes is its own OAuth authorization server, for its one user, while the MCP server is on (off, all of it answers 404):

* **Discovery**: an MCP request without a token is answered 401 with `WWW-Authenticate: Bearer resource_metadata="https://notes.example.com/.well-known/oauth-protected-resource/api/mcp"`; that document names Helium Notes as the authorization server, whose metadata is at `/.well-known/oauth-authorization-server`. Both are built on the address the client used (behind a reverse proxy, the host from `X-Forwarded-Host` and the scheme from `X-Forwarded-Proto`, or Cloudflare's `CF-Visitor`), so they work at a LAN address and a public one alike. Every address must be the one the client used, `https://<your-host>`: the log line of each discovery request says which address Helium Notes answered as. If it shows Helium Notes' own address (`https://192.168.1.10:3000`), the proxy forwards to that address without saying the public one: in a Cloudflare Tunnel's settings for the public host name, set **HTTP Host Header** to that name.
* **Registration**: clients register themselves (Dynamic Client Registration) at `/api/oauth/register`, as public clients with PKCE (one asking for a secret is registered as public all the same, and told so), at most 10 an hour from one address and 50 in all; a registration never allowed is forgotten after a day. Redirect addresses are https, or http on a loopback address (`127.0.0.1`, `localhost`) for local clients such as Claude Code, whose port may change.
* **Consent**: the app's `/oauth/authorize` page, logged in, with the password asked again, or a two-factor code instead when that is on. It names the app as it registered and the host it will return to; read only or read and write is chosen there, whatever the app asked. Deny sends the user back with `access_denied`. A request from an app or to an address not registered is shown as an error and never sent back.
* **Tokens**: `/api/oauth/token` exchanges the code (once, within 5 minutes, with the PKCE verifier) for an access token (`hno_…`, one hour, MCP only) and a refresh token (`hnr_…`). Each refresh replaces both: the old ones stop working (an old refresh token sent again more than a minute later disconnects the app, as someone may have copied it), and the connection lasts 90 days from its last use. Revoking it on the Account page, or `helium-notes reset-password`, ends it at once.
* Clients that publish a Client ID Metadata Document instead of registering are not supported yet: Claude falls back to registering.
* **When sign-in fails**, the server's log says where: every OAuth request as it arrives (the MCP request without a token that starts it, the discovery documents, registration, token), with the address Helium Notes answered as, and every step after it, is a line starting with `OAuth:` (registered, consent page shown or refused and why, allowed or denied, tokens issued or refused and why), never a secret. With Docker Compose `docker compose logs helium-notes | grep OAuth:`, with `docker run` `docker logs <container> | grep OAuth:`. No `OAuth:` line at all means the request never reached Helium Notes' OAuth code (a proxy or firewall in between, or, before 0.76.2, a browser's cross-site request refused).
* **Called from other sites**: registration and the token endpoint answer any site (CORS, preflight included), as claude.ai registers from the user's browser; they take no cookie or session, so this opens nothing. The rest of `/api` still refuses requests sent by another site.

## Security

* Tokens, refresh tokens included, are kept only as SHA-256 hashes, in `/data/.auth/sessions.db`. Revoke one on the Account page; `helium-notes reset-password` revokes them all. Changing the password or logging out other devices does not.
* Wrong tokens are rate-limited by client address, like logins. Behind a reverse proxy (a Cloudflare Tunnel's connector too: see Behind Cloudflare), set `HELIUM_TRUSTED_PROXIES` to it, or every request looks like the proxy's (one limit for everyone, and its address shown as each token's last).
* Requests sent by a web page from another site are refused (`Origin` checked), and a session's cookie never works on `/api/mcp`.
* Notes can hold text you did not write (pasted pages, shared messages) that tries to steer the agent. The server tells agents to treat notes as data; read-only tokens, and the version check on edits to come, limit what such text could make an agent do. What a cloud agent reads passes through its provider.
