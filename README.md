# Markling

A personal, mobile-first note-taking app that stores notes as plain Markdown files. See [Requirements.md](Requirements.md).

## Run the image

```sh
docker run -d --name markling \
  -p 3000:3000 \
  -v /path/to/notes:/data \
  -e PUID=1000 -e PGID=1000 \
  markling:latest
```

Put a reverse proxy with HTTPS in front of it.

| Variable | Default | Meaning |
|---|---|---|
| `MARKLING_PORT` | `3000` | HTTP port inside the container |
| `MARKLING_DATA_DIR` | `/data` | Folder holding notes and attachments |
| `PUID` / `PGID` | `1000` | User and group that own the files in the data folder |

## Development

Only Docker is required. The development VM is set up as described in [docs/dev-environment.md](docs/dev-environment.md). On the VM:

```sh
docker compose up
```

Open `http://<vm-ip>:3000` from a computer or phone on the local network. Changes to the server reload automatically and the client uses hot module replacement. Development notes are stored in `./data`, which is not committed.

Type-check:

```sh
docker compose run --rm markling bun run typecheck
```

## Build the image

```sh
scripts/build-image.sh                        # markling:<git version> and markling:latest
VERSION=0.1.0 scripts/build-image.sh          # explicit version
scripts/build-image.sh --save markling.tar    # also export to a file
```

Copy an image to the NAS without a registry:

```sh
docker save markling:latest | ssh <nas> docker load
```

## Project layout

```
src/server/     Bun + Hono server: API, files, index
src/client/     Frontend, bundled by Bun
docker/         Container entrypoint
scripts/        Build scripts
Dockerfile      Production image (single executable on Debian slim)
compose.yaml    Development environment
```
