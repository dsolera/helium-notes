# syntax=docker/dockerfile:1

# Bun version used to build Helium Notes. Keep in sync with compose.yaml.
ARG BUN_VERSION=1.5

# ---------------------------------------------------------------------------
# Build stage: install dependencies, type-check, compile a single executable
# that embeds the server and the bundled client.
# It runs on the build machine's own platform ($BUILDPLATFORM), not emulated:
# `bun build --target` cross-compiles for the image's platform ($TARGETARCH,
# set by `docker build --platform`), so an arm64 host (such as a Raspberry Pi)
# builds the amd64 image natively, and the other way round.
#
# One RUN, kept fast on a Raspberry Pi's SD card, where writing layers is what
# takes the time (the install, type-check and compile take seconds):
# - the sources are bind-mounted, not copied into layers;
# - the work happens in a tmpfs (/work), so node_modules never becomes a layer;
# - the Bun package cache is a cache mount kept between builds (the
#   cross-compile runtime, bun-linux-*, is still downloaded each time: ~2 s);
# - the only things written to the layer are the executable and the
#   entrypoint, in /out, which the runtime stage copies as one layer.
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION} AS build
ARG TARGETARCH
RUN --mount=type=bind,source=package.json,target=/ctx/package.json \
    --mount=type=bind,source=bun.lock,target=/ctx/bun.lock \
    --mount=type=bind,source=tsconfig.json,target=/ctx/tsconfig.json \
    --mount=type=bind,source=src,target=/ctx/src \
    --mount=type=bind,source=samples,target=/ctx/samples \
    --mount=type=bind,source=docker/entrypoint.sh,target=/ctx/entrypoint.sh \
    --mount=type=cache,target=/root/.bun/install/cache \
    --mount=type=tmpfs,target=/work \
    case "$TARGETARCH" in \
      amd64) target=bun-linux-x64-baseline ;; \
      arm64) target=bun-linux-arm64 ;; \
      *) echo "Unsupported platform: $TARGETARCH" >&2; exit 1 ;; \
    esac \
    && cp -r /ctx/. /work/ && cd /work \
    && bun install --frozen-lockfile \
    && bun run typecheck \
    && bun run build --target="$target" \
    && mkdir -p /out && cp dist/helium-notes /out/helium-notes \
    && install -m 755 entrypoint.sh /out/entrypoint.sh

# ---------------------------------------------------------------------------
# Runtime stage: only the executable and the entrypoint, in one layer.
# ---------------------------------------------------------------------------
FROM debian:trixie-slim AS runtime-base
FROM runtime-base AS runtime

# The entrypoint needs setpriv (util-linux) to drop privileges: fail the build early if it is missing.
# Checked by copying it onto itself rather than with RUN: nothing runs in the target platform,
# so an arm64 host builds this amd64 stage without emulation.
COPY --from=runtime-base /usr/bin/setpriv /usr/bin/setpriv

# The version from package.json (scripts/build-image.sh); only labels the image.
ARG VERSION=dev
LABEL org.opencontainers.image.title="Helium Notes" \
      org.opencontainers.image.description="Personal note-taking app using plain Markdown files" \
      org.opencontainers.image.source="https://github.com/dsolera/helium-notes" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    HELIUM_PORT=3000 \
    HELIUM_HOST=0.0.0.0 \
    HELIUM_DATA_DIR=/data \
    PUID=1000 \
    PGID=1000

COPY --from=build /out/ /app/

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/app/helium-notes", "healthcheck"]

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["/app/helium-notes"]
