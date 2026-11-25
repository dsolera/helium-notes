# Markling

A personal, mobile-first note-taking app that stores notes as plain Markdown files. See [Requirements.md](Requirements.md).

## Run the image

Both setups below are supported and run the same container. Put a reverse proxy with HTTPS in front of it.

All application data (notes, journal, attachments, the search index, `config.yaml`, the password hash and login sessions) lives in the single `/data` volume. Back up that folder and nothing else; the container itself holds no state.

With Docker Compose, using [compose.image.yaml](compose.image.yaml) (copy it next to the data folder, or set the variables listed at its top):

```sh
docker compose -f compose.image.yaml up -d
```

With plain Docker:

```sh
docker run -d --name markling --restart unless-stopped \
  -p 3000:3000 \
  -v /path/to/notes:/data \
  -e PUID=1000 -e PGID=1000 \
  markling:latest
```

### First run and password

On first start Markling has no password and prints a one-time setup code to its log:

```sh
docker logs markling
# or
docker compose -f compose.image.yaml logs markling
```

Open Markling, enter the setup code and choose the password. Only a hash of the password is stored, in `/data/.auth/` together with the login sessions.

Forgotten password: remove it, then set a new one with the new setup code printed in the log. This ends every session.

```sh
docker exec markling /app/markling reset-password
# or
docker compose -f compose.image.yaml exec markling /app/markling reset-password
```

| Variable | Default | Meaning |
|---|---|---|
| `MARKLING_PORT` | `3000` | HTTP port inside the container |
| `MARKLING_DATA_DIR` | `/data` | Folder holding all application data |
| `PUID` / `PGID` | `1000` | User and group that own the files in the data folder |

## Development

Only Docker is required. The development VM is set up as described in [docs/dev-environment.md](docs/dev-environment.md). On the VM:

```sh
docker compose up
```

Or, with plain Docker, the same setup as [compose.yaml](compose.yaml):

```sh
docker run --rm -it --init --name markling-dev \
  -p 3000:3000 \
  -v "$PWD:/app" -w /app \
  -v "$PWD/data:/data" \
  --user "$(id -u):$(id -g)" \
  -e HOME=/tmp \
  -e BUN_INSTALL_CACHE_DIR=/app/.cache/bun \
  -e NODE_ENV=development \
  -e MARKLING_DATA_DIR=/data \
  -e MARKLING_PORT=3000 \
  oven/bun:1.3 sh -c "bun install && bun run dev"
```

Open `http://<vm-ip>:3000` from a computer or phone on the local network. Changes to the server reload automatically and the client uses hot module replacement. Development data is stored in `./data`, mounted at `/data` as in production, and is not committed.

On first start the setup code is printed in the `docker compose up` output. To reset the development password (the dev server must be running):

```sh
docker compose exec markling bun run reset-password
# or
docker exec markling-dev bun run reset-password
```

Type-check and test:

```sh
docker compose run --rm markling bun run typecheck
docker compose run --rm markling bun test
# or
docker run --rm -v "$PWD:/app" -w /app --user "$(id -u):$(id -g)" -e HOME=/tmp oven/bun:1.3 bun run typecheck
docker run --rm -v "$PWD:/app" -w /app --user "$(id -u):$(id -g)" -e HOME=/tmp oven/bun:1.3 bun test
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
compose.image.yaml  Runs the built image
```
