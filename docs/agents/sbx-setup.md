# Docker Sandbox (sbx) setup

The sbx-specific steps for running the [headless debug Chrome](headless-debug-chrome.md) and the [translation tools](#translation-tools-in-the-sandbox) (`/fix-translation-report`) inside a Docker Sandbox (the `personal` sandbox). Nothing in the code knows about sbx: these steps only make the environment look the way that doc expects. Requires sbx **v0.55** or later (custom secret header binding changed in v0.55).

## Why translation goes through an AI Gateway

Inside a sandbox that runs a Claude agent, the sbx proxy strips `x-api-key` and `Authorization` from every request to `api.anthropic.com` and puts in the host's Claude Code subscription credential (daemon log: `proxy: overriding client-supplied credential with host credential (security policy)`). There is no setting to turn that off, so a custom secret bound to `api.anthropic.com` never takes effect and translation would bill the subscription.

Every local Claude call goes to a Cloudflare AI Gateway on `gateway.ai.cloudflare.com` anyway, on every machine ([ADR 0019](../adr/0019-local-claude-calls-go-through-ai-gateway.md), [testing.md](testing.md#the-real-claude-key-and-the-ai-gateway-smoke-local-worker-debug-chrome)), and there the proxy does swap in the custom secrets. Claude Code itself keeps using the subscription. A new AI Gateway always requires authentication, hence the second secret for `cf-aig-authorization`.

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
   # shells sbx did not open (SSH) lack these; without them requests skip the proxy's secret swap
   export HTTPS_PROXY=http://gateway.docker.internal:3128 HTTP_PROXY=http://gateway.docker.internal:3128
   export https_proxy=$HTTPS_PROXY http_proxy=$HTTP_PROXY
   export NO_PROXY=localhost,127.0.0.1,::1,gateway.docker.internal no_proxy=$NO_PROXY
   export NODE_USE_ENV_PROXY=1
   ```

   The real values never enter the sandbox: `env | grep NARUHODO_` shows only placeholders. After the first successful translation, check the gateway's logs in Cloudflare for any stored plaintext key.

2. **Repo** on the sandbox's own disk, not in a mounted folder: `git clone` into `~/src/`.
3. **Node 24**, then `npm ci` and `npx playwright install --with-deps chromium`.
4. **Proxy CA**: the sbx proxy intercepts TLS for hosts with a custom secret, so Chromium must trust its CA. The CA is at `/usr/local/share/ca-certificates/proxy-ca.crt`; import it into `~/.pki/nssdb` as in [headless-debug-chrome.md](headless-debug-chrome.md#one-time-setup). Hosts the proxy only tunnels (Hugging Face, the manga sites) work without it, so a missing CA shows up only as failed translation.

Then follow [headless-debug-chrome.md](headless-debug-chrome.md#running-it).

## Translation tools in the sandbox

`/fix-translation-report` needs `npm run report:replay`, `npm run smoke:regressions` and sometimes `npm run smoke`. In the sandbox they need nothing beyond the setup above:

- All three variables (`NARUHODO_ANTHROPIC_KEY`, `NARUHODO_AIG_TOKEN`, `NARUHODO_ANTHROPIC_BASE_URL`) are already set, so `scripts/with-op.ts`, `report:replay` and `debug:chrome` run without `op run`: there is no `~/.config/naruhodo/op.env` here and none is needed. The approval the skill talks about happens on the host instead, when the sbx daemon refreshes the secret (about once an hour; see above).
- Node's `fetch` goes through the sbx proxy only because `NODE_USE_ENV_PROXY=1` is set in the sandbox. Without it Node connects directly, the proxy never swaps the placeholders, and every request gets a 401.
- The local Worker (`worker:dev`, and the Hosted Translation half of the browser smoke) does not get the real key in the sandbox, because workerd ignores `HTTPS_PROXY`/`HTTP_PROXY` and connects to the gateway directly. That goes through the transparent tunnel, so the gateway gets the placeholders and answers `2009` in about 30 ms, and the panel shows `Hosted Translation 502：Claude API 401`. Checked on 2026-12-08 with a minimal Worker under the repo's wrangler: pointing `HTTPS_PROXY` at a dead port changed nothing, and the request still reached the gateway. Whether workerd would trust the proxy CA never comes up, since it never talks to the proxy. Run that part on the host. A local Node forwarder would work around it: the Worker's `CLAUDE_API_BASE_URL` points at `http://127.0.0.1:<port>/<same path>`, and the forwarder sends each request on with Node's `fetch`, which does go through the proxy. A throwaway prototype got `200` this way. Nothing in the repo does this yet.

### Checking it works

Run these in the sandbox before a `/fix-translation-report` session. The placeholders are not secrets, so the command is safe to run and to show.

```bash
curl -sv -o /dev/null https://gateway.ai.cloudflare.com/ 2>&1 | grep issuer
```

The issuer must be `Docker Sandboxes Proxy CA`. A public CA (for example `Google Trust Services`) means the request went through the transparent tunnel, where the proxy does not swap headers: the gateway gets the placeholders and answers `401` with `AiGatewayError` code `2009` (`Unauthorized`) within a fraction of a second. Two causes, in the order to check them:

- **The shell has no proxy variables.** The proxy swaps secrets only on requests sent explicitly through `HTTPS_PROXY=http://gateway.docker.internal:3128`. `sbx exec` sets the variables, but a shell from somewhere else (SSH, for one) may not. `/etc/sandbox-persistent.sh` therefore exports `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` (both cases) and `NODE_USE_ENV_PROXY=1`. Check with `env | grep -i proxy` in a new shell. If they are missing, the shell does not source that file: add `source /etc/sandbox-persistent.sh` to `~/.bashrc`.
- **No custom secret is bound** to `gateway.ai.cloudflare.com` for this sandbox. Check on the host (step 1 above). Nothing in the sandbox can fix it.

A `429 rate_limit_error` instead means the request went to `api.anthropic.com`, where the proxy puts in the host's subscription credential: `NARUHODO_ANTHROPIC_BASE_URL` is missing, or a tool builds its `ClaudeDeps` without `nodeClaudeDeps`.

```bash
npm run report:replay -- <Discussion number> --times 1
```

One translation, under $0.001. `401` after about 10 s rather than at once usually means the host's `op read` waited for an approval nobody gave.
