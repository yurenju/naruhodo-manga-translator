# CLAUDE.md

## Agent workflow

- **Workflow**: follow the `clarify-scope`, `write-issue`, `build-ticket` and `build-spec` skills, for a plain request too. The docs here add only what is specific to this repo.
- **Issues**: GitHub Issues; user reports come in through Discussions. See `docs/agents/issue-tracker.md`.
- **Labels**: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`; meanings in `docs/agents/issue-tracker.md`.
- **Terms and decisions**: use the words in `GLOSSARY.md`; decisions that are hard to reverse are in `docs/adr/`.
- **Checks**: `npm test` and `npm run lint` after every change, plus `npm run test:page` (under 15 s) when `src/content/`, `src/ui/` or `browser/page/` changed; before pushing, also `npm run typecheck` and `npm run site:build`. Browser tests and e2e: see Testing below.
- **Project limits**: never push to `main`; the user merges. Merging deploys the site and the Worker (ADR 0008), while the extension reaches users only with the next release, so the Worker must keep working with the released extension.
- **Language**: issues, PRs, commit messages, code comments and ADRs in Traditional Chinese; `CLAUDE.md`, `docs/agents/` and `GLOSSARY.md` in English.

## Testing

Unit tests and `npm run lint` (Oxlint, type-aware; ADR 0017) on every change. How the content script draws and reacts on a page is tested without the extension: `npm run test:page` (`browser/page/`, ADR 0021), locally and on CI. Browser tests run on CI: every push to a PR runs them, and done means its `browser` job is green. Before there is a PR, `npm run ci:browser` pushes the branch, runs only that job and prints any failure with its `error-context.md`. Run browser tests locally (`npm run test:browser -- browser/<feature>.spec.ts`) only while writing or changing that browser test, or to reproduce a CI failure; a test that passed only on the local retry goes in the PR description (ADR 0016). e2e (real OCR) only when `src/offscreen/` changes or before a spec's PR is marked ready for review, because CI does not run it: once for a small spec, once per layer for a stacked one. Where a new test goes and how FakeEngine replays the models: `docs/agents/testing.md`.

## Real-site debugging

A bug that shows on a real manga site but not on the e2e mock site: have the user reproduce it while `npm run debug:chrome` records a trace of the whole pipeline. Timing and performance: measure in that Chrome with `npm run debug:eval`. See `docs/agents/real-site-debugging.md`.

In a Claude Code cloud session (no Terminal panel, no 1Password), read `docs/agents/cloud-setup.md` first: how to run Node and the debug Chrome there, and what only works on the developer's machine.

When the user asks to open the debug Chrome on their machine, do it at once, no research first: run `npm run debug:chrome` in a new Terminal panel tab (`run_in_terminal`, never the Bash or PowerShell tool). If `node_modules` does not exist yet (a fresh worktree), run `npm ci; npm run debug:chrome` instead. Wait for the `錄製中 →` line. The profile keeps the extension, API key and site logins. Then `npm run debug:summary` reads what the user reproduced.

## Querying production

This machine is read-only on Cloudflare (ADR 0011): never `wrangler login` or deploy from here. To read the production D1 or Worker logs, open the proxy once with `npm run prod:connect` in a new Terminal panel tab (`run_in_terminal`; one 1Password prompt), then `npm run prod:sql`, `prod:logs`, `prod:tail` from Bash. See `docs/agents/prod-access.md`.

## Public repo: no real titles or sites

Never write a real manga title, character, author, publisher, manga site or e-book reader brand in anything that gets published: docs, GLOSSARY, ADRs, code, commits, branches, issues, PRs. Test strings and code comments never copy a title's dialogue: rewrite it so it keeps the shape that triggered the bug. Name sites by layout (Canvas Site, E-book Reader) and keep concrete observations on this machine (`%LOCALAPPDATA%\naruhodo\`, scratchpad) or, in a cloud session, in the Claude project's private files (`/mnt/project-files/`). One exception: an issue made from a user's Discussion may quote what that user wrote, names included. See `docs/agents/public-repo.md`.

## Coding standards

Reviewing a change: check it against `CODING_STANDARDS.md`.
