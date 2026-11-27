# syntax=docker/dockerfile:1

# Bun version used to build Markling. Keep in sync with compose.yaml.
ARG BUN_VERSION=1.4

# ---------------------------------------------------------------------------
# Build stage: install dependencies, type-check, compile a single executable
# that embeds the server and the bundled client.
# ---------------------------------------------------------------------------
FROM oven/bun:${BUN_VERSION} AS build
WORKDIR /src

COPY package.json bun.lock* ./
RUN if [ -f bun.lock ]; then bun install --frozen-lockfile; else bun install; fi

COPY tsconfig.json ./
COPY src ./src
RUN bun run typecheck && bun run build

# ---------------------------------------------------------------------------
# Runtime stage: only the executable and the entrypoint.
# ---------------------------------------------------------------------------
FROM debian:trixie-slim AS runtime

# The entrypoint needs setpriv (util-linux) to drop privileges: fail the build early if it is missing.
RUN command -v setpriv

# The version from package.json (scripts/build-image.sh); only labels the image.
ARG VERSION=dev
LABEL org.opencontainers.image.title="Markling" \
      org.opencontainers.image.description="Personal note-taking app using plain Markdown files" \
      org.opencontainers.image.source="https://github.com/dsolera/markling-notes" \
      org.opencontainers.image.version="${VERSION}"

ENV NODE_ENV=production \
    MARKLING_PORT=3000 \
    MARKLING_HOST=0.0.0.0 \
    MARKLING_DATA_DIR=/data \
    PUID=1000 \
    PGID=1000

COPY --from=build /src/dist/markling /app/markling
COPY --chmod=755 docker/entrypoint.sh /app/entrypoint.sh

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/app/markling", "healthcheck"]

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["/app/markling"]
