# Build the image

The image that runs in production is built on GitHub for each release ([Releases](#releases), below); [Run Helium Notes](../README.md#run-helium-notes) pulls it. Building it locally is for trying a change in the image before a release, such as on a staging host.

## Releases

Pushing a tag named after the version in `package.json` builds the image on GitHub ([.github/workflows/image.yml](../.github/workflows/image.yml)), for both linux/amd64 and linux/arm64 under the same tags, and pushes it to the GitHub Container Registry as `ghcr.io/dsolera/helium-notes:<version>` and `:latest`. Each platform's part is tagged too, `<version>-amd64` and `<version>-arm64`, which mostly keeps the package's page readable: the plain version is the one to pull. The build attestations Docker adds by default are off (`provenance: false`), as they show there as untagged versions of an unknown platform. A tag that does not match the version fails the build. It can also be started by hand from the repository's Actions tab.

Once the image is pushed, the workflow makes a GitHub release for the tag, titled with it, and announces it in the repository's Discussions, under Announcements, with the same text (`scripts/release-notes.sh`): the summary in the tag's message, the image's name, then one line per commit since the previous tag. A tag without a message (a lightweight one) gets no summary. If the announcement cannot be made, the release is made without it, and the workflow shows a warning. Started by hand on a tag (**Use workflow from** set to the tag), it makes the release for a tag pushed before; a tag that already has a release is left alone. Started on a branch, it builds the image only.

Old images are deleted at each release: those before `RETIRE_BELOW` (now 0.158.1) in [.github/workflows/cleanup.yml](../.github/workflows/cleanup.yml), by `scripts/prune-images.sh`. Their git tags and GitHub releases stay, but the images can no longer be pulled. Raise it to retire more. Untagged versions that no remaining image uses go too, once a day old. Never delete untagged ones by hand from the package's page: those of images released before the tags per platform are parts of them, and pulling the image fails without them.

The cleanup can also be run by hand, from the Actions tab (**Clean Up Images**): it only lists what it would delete, unless **Dry run** is unticked.

```sh
scripts/release-notes.sh v0.153.0 summary.md     # preview the notes, with the summary in that file
git tag -a v0.153.0 --cleanup=whitespace -F summary.md && git push origin v0.153.0
```

`--cleanup=whitespace` keeps the summary's lines that start with `#`, which git takes for comments otherwise.

With Claude Code, the `release` skill ([.claude/skills/release/SKILL.md](../.claude/skills/release/SKILL.md)) does it when asked for a release: it checks that the version is ready, runs the tests, writes the summary and asks to confirm it, pushes `main` and the tag, waits until the image and the GitHub release are out, redeploys the public demo, which runs on Render (`scripts/deploy-demo.sh`, its settings in `.env.demo`, not committed), and sends a notification when all is done, or if the build fails.

The demo's service on Render must reference the image as `ghcr.io/dsolera/helium-notes:latest`, not a version: once that version's image is deleted from the registry (`RETIRE_BELOW`), Render refuses every deploy (HTTP 400), those of newer versions too. To repair it, set the image to `latest` in the service's settings and deploy again.

The package is public, so pulling it needs no login. Were it made private (in its settings on GitHub), each host would log in once with a personal access token that has the `read:packages` scope: `docker login ghcr.io -u dsolera`.

## Local builds

```sh
scripts/build-image.sh                        # helium-notes:<git version> and helium-notes:latest
VERSION=0.1.0 scripts/build-image.sh          # explicit version
scripts/build-image.sh --save helium-notes.tar    # also export to a file
scripts/build-image.sh --platform arm64       # for an ARM host (default: amd64)
scripts/build-image.sh --no-prune             # keep old images and the whole build cache
```

After each build the script prunes, so builds do not fill the disk (on a Raspberry Pi's SD card each one leaves about 100 MB of image and more of cache): it keeps the 3 newest versions of the image (`KEEP_IMAGES`, the one just built included) and `latest`, removes dangling images, and trims the build cache to 2 GB (`CACHE_SIZE`), least recently used first, so the next build still finds the Bun packages. An image a container uses stays. `--no-prune` skips all of it; `scripts/copy-image.sh` passes it on.

The image is linux/amd64 unless `--platform arm64` (or `PLATFORM=arm64`) asks for ARM. Either one builds on an amd64 or an arm64 machine, such as a Raspberry Pi, with no emulation: Bun cross-compiles the executable. Both use the same tags, so building one replaces the other.

Build and copy the image over SSH to the host that runs it, without a registry, as `helium-notes-<version>.tar.gz`, and point the symlink `helium-notes-latest.tar.gz` there at it: scripts on that host can always load the same name, and earlier versions stay for a rollback (delete them by hand). Set the destination in `.env.copy` at the top of the repository (not committed), or in the environment:

```sh
COPY_HOST=192.168.1.10:2222         # host, optionally user@ and :port, or a ~/.ssh/config alias
COPY_DIR=/srv/helium-notes/images       # folder on that host, created if missing
PLATFORM=amd64                      # that host's CPU: amd64 (default) or arm64
```

The script connects first: without a user in `COPY_HOST` (or `COPY_USER`) it asks for one, and SSH asks for the password unless the host accepts an SSH key. Both are asked once, before the build.

```sh
scripts/copy-image.sh               # build, then copy
scripts/copy-image.sh --no-build    # copy the image already built
scripts/copy-image.sh --platform arm64   # build and copy for an ARM host
```

The host needs SSH and Docker, nothing else. There, load the archive (it carries both `helium-notes:<version>` and `helium-notes:latest`) and recreate the container as in [Run Helium Notes](../README.md#run-helium-notes), with the local image instead of the published one: `helium-notes:latest` at the end of the `docker run` command, or `HELIUM_IMAGE=helium-notes:latest` for `compose.image.yaml`.

```sh
docker load -i /srv/helium-notes/images/helium-notes-latest.tar.gz
docker rm -f helium-notes
docker run -d --name helium-notes ... helium-notes:latest    # as in Run Helium Notes
```
