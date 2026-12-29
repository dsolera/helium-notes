# The security log

[Manual](../../README.md) · [Setup and configuration](../../README.md)

Helium Notes' log (`docker logs helium-notes`) records what matters to follow a break-in, a lost device or lost notes, each line with the device (as the Account page names it) and the client address:

* **Logins:** `Login failed:` for a wrong password or setup code (with how long further attempts from that address are held back), and for a wrong password where it is asked again (changing it, making a token, allowing an app), or a wrong two-factor code (`right password, wrong two-factor code` at login means that someone knows your password: change it); `Two-factor login` for turning it on or off, recovery codes used and new ones made; `Login:` for logins, logouts and devices logged out from the Account page; `Password changed`.
* **Agent and API access:** `Token:` for tokens made and revoked; `Token refused on MCP:` (or `on the REST API:`) for a request whose token is unknown or revoked, expired, or made for the other interface; the MCP server or REST API turned on or off on the Settings page; `OAuth:` for each step of an app's sign-in, and an app disconnected.
* **`Deleted for good:`** a bin entry emptied, by hand or after `bin.keep-days` (with its notes and files), the history of a note removed outside Helium Notes, one version of a note, a new note discarded, a template. Deletes into the bin are not logged, as they can be undone.
* **`Export:`** each ZIP download of the data folder (saying when it includes the history and the bin); **`Import:`** each import, with what it added and replaced, and the versions and bin entries it added.

Passwords, setup codes typed, tokens and note text never appear. To see only these lines:

```sh
docker logs helium-notes 2>&1 | grep -E "^(Login|Password|Token|OAuth|Deleted for good|Export|Import|MCP server|REST API)"
```

The log also says when Helium Notes itself was slow, two seconds or more: `Slow: the server was held up for 6.2 s`, or `Slow: GET /api/note took 2.4 s` (add `-t` to `docker logs` for the time). A page slow to load with no such line was held up on the way: the network, or a proxy.

| Variable | Default | Meaning |
|---|---|---|
| `HELIUM_PORT` | `3000` | HTTP port inside the container |
| `HELIUM_DATA_DIR` | `/data` | Folder holding all application data |
| `PUID` / `PGID` | `1000` | User and group that own the files in the data folder |
| `HELIUM_DEMO` | `false` | `true` runs a [public demo](public-demo.md#a-public-demo), writing its settings into `config.yaml` at startup; only on an empty data folder or a demo's |
| `HELIUM_TRUSTED_PROXIES` | *(not set)* | Leave it out if there is no reverse proxy: `X-Forwarded-For` is then ignored. Otherwise, the reverse proxies allowed to set the client address with `X-Forwarded-For`, as addresses or CIDR ranges separated by commas, e.g. `172.16.0.0/12`, or `127.0.0.1,172.16.0.0/12` for a proxy on the host and one in Docker |
| `TZ` | `UTC` | Time zone, e.g. `Europe/Rome` ([list](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones)). Decides what `today`, `tomorrow` and `yesterday` mean in searches (`due<today`), templates and the journal. Without it, the day changes at midnight UTC. Due date colours, the due dot and `[done: …]` follow each device's own date instead. |
