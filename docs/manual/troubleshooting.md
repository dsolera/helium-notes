# Troubleshooting

[Manual](README.md) · [Setup and configuration](../../README.md)

What to look at when something does not work. The log says most of it: `docker logs helium-notes`, or `docker compose -f compose.image.yaml logs helium-notes`.

## Starting

**The container stops at once, and the log says "Cannot write to the data folder".** The data folder, or one on the way to a volume mounted inside it, belongs to another user, often root, as Docker creates missing folders as root. The log names the folder. Either start the container with `PUID` and `PGID` rather than `--user` (`user:` in Compose), and it takes over the data folder by itself, or give the folder to the right user on the host:

```sh
sudo chown "$(id -u):$(id -g)" /path/to/notes
```

**"Refusing to run Helium Notes as root".** Set `PUID` and `PGID` to an ordinary user and group, not `0`: `id -u` and `id -g` on the host give yours.

**Some notes cannot be saved, or their files belong to the wrong user.** Helium Notes gives itself only the data folder, never the files already in it. For notes copied there by root or another user, give the whole folder to the user in `PUID` and `PGID`:

```sh
sudo chown -R 1000:1000 /path/to/notes
```

**An option in `config.yaml` does nothing.** An invalid value falls back to the default, and the log has a line starting with `config.yaml:` that says why. If the whole file is not valid YAML, every option does: look at the indentation, and quote values that start with `#`, `@` or `*`. The options and their values are in the [README](../../README.md#options-in-configyaml).

## Logging in

**Where is the setup code?** In the log, at each start, until a password is set. The one from the latest start is the one that works.

**"Too many attempts".** Failed logins are held back: after a few, each one makes the wait longer, up to 15 minutes. If it happens on a device that never got the password wrong, all devices seem to come from your proxy's address: list the proxy in `HELIUM_TRUSTED_PROXIES` ([Behind a reverse proxy](../../README.md#behind-a-reverse-proxy)). The Account page shows it too: every device then has the same address.

**Logging in fails through the proxy, but works without it.** The proxy probably changes the `Host` header: see [what it must send](../reverse-proxy.md#any-other-proxy).

**The password is forgotten, or the two-factor app and recovery codes are lost.** See [Password and search index](../../README.md#password-and-search-index).

**A two-factor code is refused.** Codes depend on the time, so check the clocks of the server and of the phone. Each code works once: wait for the next one.

## Installing the app, and offline

**The browser does not offer to install the app, or nothing works offline.** Both need HTTPS with a certificate the browser trusts: at an `http://` address, other than `localhost`, browsers do not allow them. [Behind a reverse proxy](../reverse-proxy.md) has complete examples. With HTTPS in place:

* log in first;
* on an iPhone, it is in Safari's Share menu, **Add to Home Screen**: Safari does not offer it by itself;
* with an icon of your own, add an `icon.png` too, not only `icon.svg` ([Custom icon](../../README.md#custom-icon)).

**Helium Notes is missing from Android's share sheet.** Install it from Chrome, Edge or Samsung Internet: apps installed from Firefox never appear there.

**It says Offline, but the server is running.** The device cannot reach it: open its address in another browser tab to see what answers. If a sign-in page of your proxy does (Cloudflare Access, for example), its session has ended: **Reload** and sign in again. What you wrote is kept on the device meanwhile.

**The home screen still shows the old icon.** Remove the app and add it again.

## Notifications

**They cannot be turned on.** Settings → Notifications → This device says why:

| It says | What to do |
|---|---|
| Needs HTTPS | Open Helium Notes at its `https://` address |
| On an iPhone or iPad, add Helium Notes to the Home Screen | Add it, open it from there, and turn them on there |
| Blocked | Allow notifications for the site in the browser's settings, then reload |
| The app's service worker is not running | Reload, and try again |

**They are on, but none arrives.** Try **Send now**, in the same group:

* **It arrives:** the daily one is sent only when a task is overdue or due today, at `notifications.time` in the container's time zone (`TZ`, UTC when not set). Reminders are only for tasks with a time.
* **"Could not be reached":** the log has a line starting with `Notification not sent to a device:`. The container must be able to reach the internet, as notifications go through the browser's push service (Google, Apple or Mozilla).
* **It is sent, but does not show:** look at the phone's own notification and battery settings for the app or the browser.

More about them: [Tasks and due dates](tasks-and-lists.md#tasks-and-due-dates).

## Notes and search

**"Today" is the wrong day, or tasks are due a day early or late.** Set `TZ` to your time zone and recreate the container. Without it, the day changes at midnight UTC.

**A note changed with another program does not show up in search.** It does at once on a local disk, and within 5 minutes on a network share (SMB, NFS). A file is never listed if its name, or a folder's it is in, starts with a dot or is on the `ignore` list ([Ignored files](../../README.md#ignored-files)). If search is still wrong, rebuild the index ([Password and search index](../../README.md#password-and-search-index)).

**A file cannot be attached, or a ZIP file imported.** An attachment can be 100 MB at most, an import 1 GB. Past `storage.limit`, if you set one, no file is attached until space is freed ([Storage](app-and-account.md#storage)). When smaller files fail too, the proxy in front is probably refusing them (answering 413): nginx takes 1 MB unless told otherwise, with `client_max_body_size 1g;` ([nginx](../reverse-proxy.md#nginx)).

## Agents, scripts and shared folders

**An AI agent or script cannot connect, while the browser works.** Check that the MCP server or the REST API is on, in Settings, and that the token was made for that one: the log's `Token refused` lines say what was wrong with it. With no such line, the request probably never arrived: a proxy or firewall refused it. [MCP server](../mcp.md) has the settings to try with Cloudflare, and the `OAuth:` lines to look for when signing in fails.

**A shared folder does not sync.** Its row on the Shared folders page says what it needs: many deletions at once, for example, wait for **Allow deletions**. The side that accepted the invitation must be able to reach the address of the side that made it ([Shared folders between instances](sharing.md#shared-folders-between-instances)).

## Slow pages

A line starting with `Slow:` in the log means Helium Notes itself was held up. With no such line, look at the network or the proxy ([The security log](security-log.md)).
