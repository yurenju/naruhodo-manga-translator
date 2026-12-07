# Docker Sandbox (sbx) setup

The sbx-specific steps for running the [headless debug Chrome](headless-debug-chrome.md) inside a Docker Sandbox (the `personal` sandbox). Nothing in the code knows about sbx: these steps only make the environment look the way that doc expects. Requires sbx **v0.55** or later (custom secret header binding changed in v0.55).

## Why translation goes through an AI Gateway

Inside a sandbox that runs a Claude agent, the sbx proxy strips `x-api-key` and `Authorization` from every request to `api.anthropic.com` and puts in the host's Claude Code subscription credential (daemon log: `proxy: overriding client-supplied credential with host credential (security policy)`). There is no setting to turn that off, so a custom secret bound to `api.anthropic.com` never takes effect and translation would bill the subscription.

So the debug build sends translation requests to a Cloudflare AI Gateway on `gateway.ai.cloudflare.com` instead (`NARUHODO_ANTHROPIC_BASE_URL`), where the proxy does swap in the custom secrets. Claude Code itself keeps using the subscription. A new AI Gateway always requires authentication, hence the second secret for `cf-aig-authorization`.

## On the host

1. **Custom secrets**, scoped to the sandbox, bound to `gateway.ai.cloudflare.com`, values resolved from 1Password on the host with `--ref` and cached for an hour with `--refresh 1h`:

   | Sandbox variable | Header | Value |
   | --- | --- | --- |
   | `NARUHODO_ANTHROPIC_KEY` | `x-api-key` | The Anthropic API key |
   | `NARUHODO_AIG_TOKEN` | `cf-aig-authorization` | An AI Gateway token with only the Run permission |

   ```powershell
   sbx secret set-custom --sandbox personal --host gateway.ai.cloudflare.com --env NARUHODO_ANTHROPIC_KEY --header x-api-key --ref "op://<vault>/<item>/<field>" --refresh 1h
   sbx secret set-custom --sandbox personal --host gateway.ai.cloudflare.com --env NARUHODO_AIG_TOKEN --header cf-aig-authorization --ref "op://<vault>/<item>/<field>" --refresh 1h
   ```

   Never leave `--refresh` at its default, `on-demand`: that runs `op read` on the host for every request. With the 1Password desktop app integration one `op read` takes about 4 s even without an approval prompt, a request needs both secrets one after the other (about 8 s), concurrent requests queue behind each other, and after about 60 s the proxy gives up (daemon log: `secrets: failed to resolve custom secret` … `op read: context deadline exceeded`) and sends the placeholder, so the sandbox gets a 401. Measured on 2026-12-07 with `on-demand`: 9–50 s to the first byte while the gateway's log showed 1–2 s per request. With `--refresh 1h`: under 1.3 s, four concurrent requests included.

   The first request after the cache expires (every hour, and after the sbx daemon or the computer restarts) still waits about 10 s for `op read`, and 1Password may ask the host for approval. The app approves per process, and the daemon starts a new `op` process each time, so the prompt can come back. If nobody approves, the request goes out with the placeholder: a 401 in the sandbox usually means this. After rotating a key, run the command again so the new value takes effect at once.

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
