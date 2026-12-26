# Development environment

What developing Helium Notes needs. The commands (dev server, typecheck, tests, image builds) are in the [README](../README.md#development).

## The host

* Any 64-bit machine, amd64 or arm64, that runs Docker with Buildx and the Compose plugin, and git. Nothing else is installed on it: Bun and every other tool run in containers.
* Clone the repository onto the host's own disk. On a folder shared from another machine, file-change notifications (which hot reload needs), permissions and speed suffer.
* The dev server listens on port 3000, for the local network: open it from a computer and a phone there. **The development environment should not be open to the internet.**
* Settings of one machine (time zone, hostnames, hot reload, the host images are copied to, the public demo's address and deploy hook) go in `.env`, `.env.copy` and `.env.demo`, which are not committed. Notes about it go in a `*.local.md` file, not committed either.

## Features that need HTTPS

Installing the app, the service worker, offline and notifications work only on a secure origin: `localhost`, or HTTPS. Try them on a staging container of the image behind an HTTPS proxy, with test data of its own, or in a headless browser through `localhost` (below).

## Checks in a headless browser

Changes to the interface are looked at in the Playwright image, `mcr.microsoft.com/playwright`, with the `playwright` npm package of the same version installed inside it into a scratch folder.

* Run it against a throwaway Helium Notes, never your own notes: the `oven/bun` image of `compose.yaml` running `bun src/server/index.ts`, the repository mounted read-only, a copy of `samples/` as its `/data`, both containers on a Docker network of their own. The setup code is in that container's log; set the password with `POST /api/auth/setup`. With `HELIUM_DEMO=true` and an empty `/data` it fills itself with the samples and needs no login.
* Address it by the container's IP: under a hostname Bun's dev server refuses, unless `HELIUM_DEV_HOSTS` names it.
* For what needs a secure origin, forward `localhost:3000` inside the Playwright container to it (a few lines of `node:net`), then `context.setOffline(true)` tries offline.
* Emulate phones with Playwright's devices (`Pixel 7`), and look at both themes and a desktop width. No page may be wider than the screen.
* Keys sent by a script can outrun the editor's suggestions: pause briefly between them.
* Remove the containers and the network afterwards.

**Text missing from the catalog:** `appearance.language: qps-ploc` in `config.yaml` sets a pseudo-language, English made longer and accented between ⟦ ⟧. Interface text without ⟦ does not come from the catalog, and layouts that break with longer words show.
