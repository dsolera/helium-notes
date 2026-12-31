---
name: release
description: Publishes a new release of Helium Notes - checks that the version is ready, has its announcement confirmed by the user, tags it `v<version>`, pushes main and the tag, and follows the GitHub workflow until the image and the GitHub release are out, redeploys the public demo with it, then reports in the chat, with a notification only if something failed. Use it when the user asks to release, publish, ship or tag a version, or to push a new image to the registry. Never on your own initiative - a finished feature or a commit is not a request to release - though a question such as "what would the next release contain?" can use its check.
---

# Release

Pushing a tag `v<version>` that matches `package.json` makes GitHub build the image for both platforms, push it as `<version>` and `latest`, make the GitHub release, announce it in Discussions and delete the retired images (`.github/workflows/image.yml`). Everybody who runs `latest` gets it at their next pull, so a tag is not taken back once pushed.

The user's request to release covers pushing `main` and the tag, and redeploying the demo, once the user has confirmed the announcement (step 3). It does not cover committing pending changes, raising the version, retiring images or moving a tag: ask about those.

The skill's scripts run on the host, with only bash, git and curl. They change nothing, apart from fetching from `origin`.

## 1. Check

```bash
.claude/skills/release/scripts/preflight.sh
```

It prints the version, the last release, the commits that would go out (their subjects become the release's notes, as written) and the images to be deleted, then `READY` or one `STOP` line per problem:

| `STOP` | What to do |
|---|---|
| Not on `main`, or behind `origin/main` | Tell the user; do not merge or rebase on your own |
| Uncommitted changes | Show them and ask: commit them first, or leave them out of the release |
| The version is already tagged | With no commits since, there is nothing to release: say so. With commits that change the app, the version should have been raised: propose the number (CLAUDE.md, Versioning) and ask. With docs-only commits, they go out with the next release |
| The version is lower than the last release's | A mistake in `package.json`: ask |

Read the commit subjects too: they are public, and must hold no details of anyone's machines or notes.

## 2. Verify

The workflow builds the image but runs no tests, so they run here, on the commit to be released. Skip them only if they passed in this session on the very same files.

```bash
docker compose run --rm helium-notes bun run typecheck
docker compose run --rm helium-notes bun run test
```

If the `Dockerfile` or the build changed since the last release, build the image as well, for the host's own platform (`uname -m`: `aarch64` is arm64, `x86_64` is amd64): `scripts/build-image.sh --platform <amd64|arm64>`.

Anything that fails stops the release: report it.

## 3. Write the announcement, and have it confirmed

Every release is announced, small ones too, in the repository's Discussions, under Announcements. The announcement is the release's notes: a summary you write, kept in the tag's message, then the image's name and the commits.

Write the summary to a file in the scratchpad, from the commits since the last release (read the diffs or `docs/requirements.md` where a subject is not enough):

```markdown
## What's new

* A banner says when the sign-in page in front of your server has expired, instead of taking it for being offline.
* Clearer Italian, French, Spanish and German translations.

**Upgrading:** just update the container.
```

* For people who use Helium Notes: what they will notice, in their words, the most useful first, at most about six points. Leave out refactoring, tests and work for developers; put small fixes together in one point. If nothing else changed, one line says so ("Small fixes and updated dependencies").
* **Upgrading:** what `docs/upgrading.md` has for the versions since the last release, with a link to it; the line above when it has nothing.
* Link with whole addresses (`https://github.com/dsolera/helium-notes/blob/main/docs/…`). No `@name`, which would notify somebody, and no details of anyone's machines or notes.

```bash
scripts/release-notes.sh "v<version>" <summary file>
```

prints the whole text as it will be published. **Show it to the user in full and ask them to confirm it: do not tag or push before they do, however the release was asked for.** After changes, show it again. An earlier release's confirmation does not count for this one.

## 4. Tag and push

```bash
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)
git tag -a "v$version" --cleanup=whitespace -F <summary file> && git push --atomic origin main "v$version"
```

An annotated tag, whose message is the confirmed summary; `--cleanup=whitespace` keeps its headings, which git takes for comments otherwise. `--atomic` pushes both or neither. Name the tag: never `--tags`, which would push any other local tag, nor `--force`.

If the push is refused, delete the local tag (`git tag -d "v$version"`), so that it does not pass for a release, and report why.

## 5. Wait for the build and update the demo

```bash
.claude/skills/release/scripts/watch.sh v<version> && scripts/deploy-demo.sh <version>
```

Always run it, in the background (`run_in_background`), as one command: the build takes two to three minutes, and the first script gives up after about 15, the second after about 10. Tell the user that the tag is pushed, that the image is being built and that the result will follow in the chat (with a notification only if something fails), then end the turn: the command's end resumes the session. The release is not finished until it has ended and its result is reported.

`watch.sh` waits for the workflow, then checks that the GitHub release exists and was announced, and that the registry has the image, with `latest` pointing at it. `Announcement: MISSING` does not fail the release: report it, with the workflow's link, whose warning says why. It ends with `RELEASED` or `FAILED`, naming the jobs that failed; `UNKNOWN` means that GitHub could not be read (without an account it answers 60 requests an hour) or took too long: say so, give the link, and do not report the release as out.

`deploy-demo.sh` runs only after `RELEASED`. It redeploys the public demo, which runs on Render, and waits until the demo answers with the new version: `DEPLOYED`, `STARTED` (its address is not set, so not checked), `FAILED`, or `NOT SET UP` (no `.env.demo` on this machine: say that the demo was left alone, it is no error). Whatever it says, the release stands. After `FAILED`, run the script again once by itself; if it fails again, point to the service's events on Render. Never print the deploy hook, and keep it out of committed files (the demo's address is public, in the README).

**A notification only for an error.** When all went well (`RELEASED`, and the demo `DEPLOYED`, `STARTED` or `NOT SET UP`), send none: the report in the chat (step 6) is enough. Otherwise send one with the `PushNotification` tool (load it with ToolSearch if it is deferred), then report: one line, under 200 characters, no Markdown, the result first.

* `FAILED`: `Helium Notes 0.138.1 failed: build job, nothing published` (the job, and what is out or missing)
* `UNKNOWN`: `Helium Notes 0.138.1: could not confirm the release, check GitHub Actions`
* The demo `FAILED` twice: `Helium Notes 0.138.1 is published, but the demo was NOT updated`

A missing announcement goes in the report only. The tool sends nothing when the user is at the terminal or has notifications off, and says so: that is no error, do not send it again. Without the tool, the report is enough.

When a job failed, its log needs a GitHub account: give the user the link. By job:

* **`build`:** nothing was published. A passing fault (network, registry): the user re-runs the failed jobs from the Actions tab. A fault in the code: fix it, raise the patch and release that version. Do not move or delete the pushed tag unless the user asks.
* **`release`:** the image is out, without its GitHub release. Re-running the job makes it.
* **`cleanup`:** the release is complete; only the old images are still there. The next release deletes them.

## 6. Report

Keep it short: the version, the links to the release and its announcement, the image's name, what it contains in a line or two, whether the demo runs it, and anything skipped or failed. Mention that other hosts running the image get it when they pull it: this skill updates only the demo.

## Retiring old images

Only when the user asks. Raise `RETIRE_BELOW` in `.github/workflows/cleanup.yml` and the value quoted in `docs/build-image.md` (Releases) in one commit before the tag: images before it are deleted for good at the next release, and nobody can go back to them. Git tags and GitHub releases stay.
