# Markling

Personal note-taking app. The spec is [Requirements.md](Requirements.md): read it before adding features, and keep it in sync when scope changes.

## Environment

- Development happens in a Linux VM (Ubuntu). Only Docker, git and SSH are installed there. Do not install Bun, Node or other tools on the host: run everything through containers.
- Dev server: `docker compose up` (hot reload, port 3000, LAN only). Type-check: `docker compose run --rm markling bun run typecheck`.
- Production image: `scripts/build-image.sh`. AMD64 only for now; do not add anything that prevents ARM64 later.
- Never expose the development environment to the internet. HTTPS features (PWA, service worker, offline) are tested on a staging container on the NAS.

## Conventions

- Markdown files in the data folder are the source of truth. The SQLite index must always be rebuildable from them.
- Mobile first: design and test layouts for phones, then widen for desktop.
- No plugin system or scripting inside notes; features are built in.
- Never commit notes or other user data (`data/` is ignored).
- Line endings are LF (`.gitattributes`); shell scripts must stay LF.
