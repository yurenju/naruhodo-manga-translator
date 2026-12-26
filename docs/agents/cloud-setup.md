# Claude Code cloud environment setup

How to set up a Claude Code cloud environment (claude.ai/code) in which an agent can run `/fix-translation-report`, the [headless debug Chrome](headless-debug-chrome.md) and `/check-site` on sites without a login, with nobody there to approve anything. The developer does the first section once; the rest is for the agent.

## Environment settings (developer)

Create an environment for this repo and set:

1. **Network access**: Limited, with "Allow package managers" on, and these domains:
   - `huggingface.co`, `*.hf.co`, `cdn-lfs.huggingface.co` (OCR models)
   - `gateway.ai.cloudflare.com` (translation)
   - the manga sites to test on and their image domains. Add those yourself and keep their names out of the repo ([public-repo.md](public-repo.md)).
2. **Network secret**: domain `gateway.ai.cloudflare.com`, header `cf-aig-authorization`, prefix `Bearer`, value the AI Gateway token (Run permission only). A proxy outside the container adds it to each request; nothing inside can read it. The Anthropic key is not here: it is stored in the gateway, with a spend limit ([Setting up the gateway](testing.md#setting-up-the-gateway)).
3. **Environment variables**:

   | Variable | Value |
   | --- | --- |
   | `NARUHODO_ANTHROPIC_BASE_URL` | `https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic` |
   | `NARUHODO_AIG_TOKEN` | `dummy` (the proxy replaces it; the tools only check that it is set) |
   | `NODE_USE_ENV_PROXY` | `1` (without it Node's `fetch` skips the proxy, the secret is never added, and every Claude call gets a `401`) |

   The gateway URL holds the Cloudflare account id: never write it in the repo, an issue or a PR.
4. **Setup script**: the one below.

Settings apply to sessions started after the change.

```bash
#!/bin/bash
set -e
# Fonts for vertical translations
(apt-get update -qq || true) && apt-get install -y -qq fonts-noto-cjk
# In /etc: as root, the preinstalled Chromium gets its own home folder and never reads ~/.config
cat > /etc/fonts/local.conf <<'X'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <alias><family>sans-serif</family><prefer><family>Noto Sans CJK TC</family><family>Noto Sans CJK JP</family></prefer></alias>
  <alias><family>system-ui</family><prefer><family>Noto Sans CJK TC</family><family>Noto Sans CJK JP</family></prefer></alias>
</fontconfig>
X
fc-cache -f
if [ -d naruhodo-manga-translator ]; then (cd naruhodo-manga-translator && /opt/node24/bin/npm ci); fi
```

## In a session (agent)

- **Node 24 first in `PATH`**: the default `node` is 22. Shell state does not carry over between commands, so start each command that uses Node with:

  ```bash
  export PATH=/opt/node24/bin:$PATH NODE_USE_ENV_PROXY=1
  ```

- **Check the setup** with one translation (under $0.001): `npm run report:replay -- <Discussion number> --times 1`, using a Translation Report that has the Line's text. It prints a translation, with no approval.
- **No Terminal panel**: run `npm run debug:chrome -- --headless` as a background command and wait for `錄製中 →` in its output. It needs no other flags; it finds the preinstalled Chromium and starts it with its sandbox on.
- **GitHub**: only `gh api` with REST works; GraphQL, `gh issue` and `gh pr` are refused ([issue-tracker.md](issue-tracker.md)).
- **Playwright**: `npm run e2e` (about 3 minutes), `npm run smoke` and single browser tests run here. The Chromium of the repo's Playwright version is not installed and cannot be downloaded, so they use the preinstalled one (`scripts/installed-chromium.ts`). It is a different version from CI's: `/opt/pw-browsers/chromium --version` tells which (the revision in its folder name does not). When a test passes here and fails on CI, or the other way round, compare the versions first.
- **All browser tests**: still CI's job ([testing.md](testing.md#running-browser-tests-ci-first)). `npm run ci:browser` uses `gh` commands that are refused here, so push and read the `browser` job of the PR's CI instead.
- **Files**: the machine is reclaimed, so push commits. In a thread of a Claude project, `/mnt/project-files/` outlives the thread; `/check-site` keeps its list and reports there.

When something fails:

- `401 … 經 AI Gateway`: check `NODE_USE_ENV_PROXY=1` first. If it is set, stop and tell the developer: the network secret or the key stored in the gateway needs fixing.
- `429 … 經 AI Gateway`: probably the spend limit. Stop and tell the developer; do not look for another way to call Claude.
- A page or an image does not load, and the proxy reports the host as not allowed: ask the developer to add that domain to the environment.
- Vertical translations are a black overlapping block: the font setup did not run ([headless-debug-chrome.md](headless-debug-chrome.md#one-time-setup), step 5).

## What stays on the developer's machine

- Sites that need a login, `activeTab` behaviour, Chrome's real side panel, and performance measurements ([real-site-debugging.md](real-site-debugging.md)).
- Querying production ([prod-access.md](prod-access.md)): the read-only token can read every D1 database in the Cloudflare account, and in a cloud environment it would bypass the proxy of [ADR 0011](../adr/0011-local-cloudflare-access-is-read-only-through-a-proxy.md).
- Closing Discussions. Commenting works from the cloud through a workflow ([issue-tracker.md](issue-tracker.md#replying-from-the-cloud)).
