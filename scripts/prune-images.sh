#!/usr/bin/env bash
# Deletes from the GitHub Container Registry the images nobody can want any more:
#   * those of versions older than RETIRE_BELOW, their per-platform tags included
#     (0.139.0, 0.139.0-amd64), never one that is also tagged otherwise (latest);
#   * untagged ones that no remaining image uses: what a deleted or replaced image
#     leaves behind.
# Most untagged ones may well be in use: an image for two platforms is an index
# pointing at a manifest for each, and deleting one breaks pulling the image. So
# the index of every image that stays is read first, and if any cannot be read,
# nothing is deleted. Untagged ones less than a day old stay too: a build may be
# pushing them right now, before their index.
#
# Run by .github/workflows/cleanup.yml; needs bash, curl, jq and gh.
#
# Usage: scripts/prune-images.sh [--dry-run]
#
# Environment:
#   OWNER         the account that has the package
#   RETIRE_BELOW  delete the versions before this one, such as 0.139.0
#   GH_TOKEN      a token that may delete packages (packages: write)
set -euo pipefail

: "${OWNER:?}" "${RETIRE_BELOW:?}" "${GH_TOKEN:?}"
PACKAGE=helium-notes
DRY_RUN=0
case "${1:-}" in
  "") ;;
  --dry-run) DRY_RUN=1 ;;
  *) echo "Usage: scripts/prune-images.sh [--dry-run]" >&2; exit 2 ;;
esac
if [[ ! "$RETIRE_BELOW" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "RETIRE_BELOW must be a version like 1.2.3: $RETIRE_BELOW" >&2
  exit 2
fi

versions_api="/users/$OWNER/packages/container/$PACKAGE/versions"
repository="${OWNER,,}/$PACKAGE"

# Every version of the package, one per line, all pages of them: {id, digest, created, tags, retired}.
versions="$(gh api --paginate "$versions_api?per_page=100" --jq '.[]' | jq -c --arg below "$RETIRE_BELOW" '
  def parts: split("-")[0] | split(".") | map(tonumber);
  def old: test("^[0-9]+\\.[0-9]+\\.[0-9]+(-(amd64|arm64))?$") and parts < ($below | parts);
  .metadata.container.tags as $tags
  | {id, digest: .name, created: .created_at, tags: $tags, retired: (($tags | length) > 0 and all($tags[]; old))}')"

kept="$(jq -r 'select((.tags | length) > 0 and (.retired | not)) | .digest' <<<"$versions")"
if [ -z "$kept" ]; then
  echo "No image would remain: nothing deleted" >&2
  exit 1
fi

# What the images that stay are made of.
registry_token="$(curl -fsS --retry 3 -u "$OWNER:$GH_TOKEN" "https://ghcr.io/token?service=ghcr.io&scope=repository:$repository:pull" | jq -er .token)"
used="$kept"
for digest in $kept; do
  manifest="$(curl -fsS --retry 3 -H "Authorization: Bearer $registry_token" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
    "https://ghcr.io/v2/$repository/manifests/$digest")"
  parts="$(jq -r 'if .manifests then .manifests[].digest elif .layers then empty else error("not a manifest") end' <<<"$manifest")"
  used+=$'\n'"$parts"
done

doomed="$(jq -r --arg used "$used" '
  ($used | split("\n")) as $used
  | select(.digest as $digest | $used | index($digest) | not)
  | select(.retired or ((.tags | length) == 0 and (.created | fromdateiso8601) < now - 86400))
  | "\(.id) \(.digest) \(if .retired then .tags | join(", ") else "untagged" end)"' <<<"$versions")"

count() { grep -c . || true; }
echo "$(count <<<"$versions") versions, $(count <<<"$kept") tagged ones to keep, $(count <<<"$doomed") to delete"

failed=0
while read -r id digest name; do
  [ -n "$id" ] || continue
  if [ "$DRY_RUN" = 1 ]; then
    echo "Would delete $digest ($name)"
  elif gh api --silent --method DELETE "$versions_api/$id"; then
    echo "Deleted $digest ($name)"
  else
    echo "Could not delete $digest ($name)" >&2
    failed=1
  fi
done <<<"$doomed"
exit "$failed"
