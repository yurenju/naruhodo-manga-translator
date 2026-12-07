# Docker Sandbox (sbx) setup

The sbx-specific steps for running the [headless debug Chrome](headless-debug-chrome.md) inside a Docker Sandbox (the `personal` sandbox). Nothing in the code knows about sbx: these steps only make the environment look the way that doc expects. Requires sbx **v0.55** or later (custom secret header binding changed in v0.55).

## Why translation goes through an AI Gateway

Inside a sandbox that runs a Claude agent, the sbx proxy strips `x-api-key` and `Authorization` from every request to `api.anthropic.com` and puts in the host's Claude Code subscription credential (daemon log: `proxy: overriding client-supplied credential with host credential (security policy)`). There is no setting to turn that off, so a custom secret bound to `api.anthropic.com` never takes effect and translation would bill the subscription.

So the debug build sends translation requests to a Cloudflare AI Gateway on `gateway.ai.cloudflare.com` instead (`NARUHODO_ANTHROPIC_BASE_URL`), where the proxy does swap in the custom secrets. Claude Code itself keeps using the subscription. A new AI Gateway always requires authentication, hence the second secret for `cf-aig-authorization`.

## On the host

1. **Custom secrets**, scoped to the sandbox, bound to `gateway.ai.cloudflare.com`, values resolved from 1Password on the host with `--ref` (`sbx secret set-custom --help` for the exact flags):

   | Sandbox variable | Header | Value |
   | --- | --- | --- |
   | `NARUHODO_ANTHROPIC_KEY` | `x-api-key` | The Anthropic API key |
   | `NARUHODO_AIG_TOKEN` | `cf-aig-authorization` | An AI Gateway token with only the Run permission |

   `--ref` resolves on demand: the first request after the sbx daemon or the computer restarts makes 1Password ask the host for approval. If nobody approves, `op read` times out and the request goes out with the placeholder: a 401 in the sandbox usually means this.

   Measured in the sandbox (2026-12): the gateway's own log showed 1–6 s per Haiku request, while the sandbox waited 9–50 s for the first byte (TLS to the proxy took under 10 ms), and some requests failed with `401 invalid x-api-key`. So the proxy's secret resolution, not the model or the gateway, set the translation speed. When pages translate slowly or fail with 401 here, look at 1Password on the host first.

2. **GitHub**: `sbx secret set github`, scoped to the sandbox.
3. **Network policy** (`sbx policy allow network`, scoped to the sandbox): GitHub; `huggingface.co`, `**.hf.co` and `cdn-lfs.huggingface.co` (models, including the xethub CDN); `playwright.download.prss.microsoft.com` and `cdn.playwright.dev`; `archive.ubuntu.com` and `security.ubuntu.com` (for `--with-deps`); `nodejs.org`; `gateway.ai.cloudflare.com`; and the manga sites to test on with their image CDNs (keep their names on the host, [public-repo.md](public-repo.md)).

## In the sandbox

1. **Environment**: sbx does not carry `--env` into an existing sandbox's shells, so put the placeholders and the gateway URL in `/etc/sandbox-persistent.sh`:

   ```bash
   export NARUHODO_ANTHROPIC_KEY=<placeholder sbx gave the custom secret>
   export NARUHODO_AIG_TOKEN=<placeholder sbx gave the custom secret>
   export NARUHODO_ANTHROPIC_BASE_URL=https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic
   ```

   The real values never enter the sandbox: `env | grep NARUHODO_` shows only placeholders. After the first successful translation, check the gateway's logs in Cloudflare for any stored plaintext key.

2. **Repo** on the sandbox's own disk, not in a mounted folder: `git clone` into `~/src/`.
3. **Node 24**, then `npm ci` and `npx playwright install --with-deps chromium`.
4. **Proxy CA**: the sbx proxy intercepts TLS for hosts with a custom secret, so Chromium must trust its CA. The CA is at `/usr/local/share/ca-certificates/proxy-ca.crt`; import it into `~/.pki/nssdb` as in [headless-debug-chrome.md](headless-debug-chrome.md#one-time-setup). Hosts the proxy only tunnels (Hugging Face, the manga sites) work without it, so a missing CA shows up only as failed translation.

Then follow [headless-debug-chrome.md](headless-debug-chrome.md#running-it).
