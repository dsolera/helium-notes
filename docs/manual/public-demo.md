# A public demo

[Manual](../../README.md) · [Setup and configuration](../../README.md)

Helium Notes can run as a demo anyone can try without an account. Give it an empty data folder of its own (or none, on a host with temporary storage) and `HELIUM_DEMO=true`:

```sh
docker run -d --name helium-notes-demo --restart unless-stopped \
  -p 3000:3000 \
  -v /path/to/demo:/data \
  -e HELIUM_DEMO=true \
  ghcr.io/dsolera/helium-notes:latest
```

With Docker Compose, `HELIUM_DEMO=true` in `.env` beside `compose.image.yaml`, then `docker compose -f compose.image.yaml up -d`.

At startup the variable writes `demo.enabled: true` into `config.yaml` (created if missing), with what the samples use where the file does not set it already: the journal (`journal.folder: Journal`), diagrams and math. The [map widget](search.md#map-widget) stays off, so visitors' browsers ask nothing of another site, and its sample lists the places; `map-widget.enabled: true` in `config.yaml` turns it on. Writing `demo.enabled: true` in `config.yaml` by hand works the same, without the variable; the other options are then yours to set.

At its first start the demo fills the folder with the sample notes and templates and marks it as a demo's (`/data/.demo`). The samples' dates are moved to the day they are written, in the server's time zone (`TZ`): a task due today or tomorrow in them is due today or tomorrow, and today's journal entry is there. From then on:

* **Visitors are logged in without a password**, each with a session of their own; there is no setup code, login, logout or password.
* **Off:** the Account and Storage pages (devices, tokens, download, import), importing a ZIP file, agent access and the REST API, shared folders, notifications and installing the app, whatever `config.yaml` says. Their addresses answer 403 `demo`.
* **Settings** that apply to every visitor are shown but cannot be changed; the theme, the text size, the content width and the editor toolbar, which are the device's own, still can.
* **Images of other sites** load only when tapped, whatever `config.yaml` says, so a visitor cannot make the others' browsers contact a site by adding one.
* **A storage limit** of 50 MB applies unless `storage.limit` sets another.
* **Reset every 30 minutes:** the notes, templates, history and bin go back to the samples, while it runs. Visitors stay logged in; settings stay as they are.
* **A banner** on every screen says it is a demo, that anyone can edit the notes, and that they are reset regularly (without saying how often).

`demo.enabled` is set in `config.yaml` (by hand or by the variable), never from the Settings page, and read at startup: restart after changing it. Since the variable writes it into the file, removing the variable does not end a demo: take `demo.enabled` out of `config.yaml` too. Neither ever takes a data folder holding notes the demo did not put there: the log then says the demo stays off, and nothing is changed (`config.yaml` included), so they cannot open your own notes to anyone by mistake.

The half-hour reset is fixed. To bring the samples back sooner, delete the notes folder (or the whole data folder, keeping `config.yaml`) and restart the container; with temporary storage, every restart does it.
