# Contributing to Helium Notes

Thank you for helping. Reports, ideas and corrections are as welcome as code.

## Where to go

* **Something does not work:** see [Troubleshooting](docs/manual/troubleshooting.md) first, then [report a bug](https://github.com/dsolera/helium-notes/issues/new/choose).
* **An idea, or something you miss:** [Ideas](https://github.com/dsolera/helium-notes/discussions/categories/ideas), in the discussions. Say what you are trying to do, not only the feature you have in mind.
* **A question:** [Help](https://github.com/dsolera/helium-notes/discussions/categories/help).
* **A security problem:** [report it privately](https://github.com/dsolera/helium-notes/security/advisories/new), never in an issue or a discussion.

Take private text, addresses, passwords and tokens out of what you post: everything but a private security report is public.

## How Helium Notes is developed

Development is entirely AI-based: AI agents write the code, the tests and the docs, directed by the maintainer. Two things follow:

* **Everything must be covered by tests.** They are what keeps the app working from one change to the next, whoever or whatever writes it. A change to the app without tests is not merged.
* **The conventions are written down,** in [CLAUDE.md](CLAUDE.md), and the reasons behind the design in the [design decisions](docs/decisions-distilled.md). Point your AI agent to them, or read them yourself: they apply to code written by hand too.

You do not have to use AI to contribute. If you do, read, understand and test what it writes before you send it: you answer for it as if you had written it.

## Sending a change

Small fixes (a bug, a typo, a clearer sentence, a better translation) can go straight to a pull request. For anything larger, ask in [Ideas](https://github.com/dsolera/helium-notes/discussions/categories/ideas) first, so that you do not spend time on something that does not fit.

What fits: Helium Notes is for one person, on the phone first, with its features built in. Plugins, scripting inside notes, custom themes and several users in one instance are out of scope ([requirements](docs/requirements-distilled.md#out-of-scope)).

1. Fork the repository and set up the [development environment](docs/dev-environment.md): only Docker and git are needed. `docker compose up` starts it at port 3000.
2. Make the change, with tests that cover it: a new feature's behavior, or, for a bug, a test that fails without the fix. If it is visible, also look at it on a phone's width and on a computer's, in the light and the dark theme.
3. Run the checks:

   ```sh
   docker compose run --rm helium-notes bun run typecheck
   docker compose run --rm helium-notes bun run test
   ```

4. Open a pull request that says what changes for the person using the app, and why. One change per pull request, with screenshots if it is visible. Leave the version in `package.json` as it is: it is raised when the change is merged.

## Conventions

[CLAUDE.md](CLAUDE.md) has them all. Those met most often:

* **Notes are the source of truth.** They stay plain Markdown files, and the search index can always be rebuilt from them.
* **Interface text** goes through the catalog (`src/shared/i18n`), never straight into the code.
* **Docs change with the app,** in the same pull request: how to use a feature goes in the [manual](docs/manual/README.md), setup and options in the [README](README.md).
* **Docker Compose and plain `docker run`** both have to work, and be documented.
* **No personal data:** no notes, hostnames or addresses of your own in what you commit.

By contributing, you agree that your work is published under the project's [MIT license](LICENSE).
