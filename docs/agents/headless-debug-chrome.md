# Headless debug Chrome

How to run the [real-site debugging](real-site-debugging.md) loop on a Linux machine with no display, with no one clicking anything: open the browser, load and set up the extension, open a manga page, activate, turn pages, take screenshots, read the trace. Everything here reads standard environment variables only; how a particular sandbox sets those up lives in its own setup doc ([sbx-setup.md](sbx-setup.md), [cloud-setup.md](cloud-setup.md)).

Out of scope: sites that need a login (the headless profile has none), and CI.

## One-time setup

1. **Node 24** and `npm ci` in the repo.
2. **Playwright Chromium** with its system libraries: `npx playwright install --with-deps chromium`. The installed revision should match the `@playwright/test` version in `node_modules`; run it again after that package is updated. When that revision is missing, `debug:chrome` uses the Chromium at `/opt/pw-browsers/chromium` if there is one (a cloud environment preinstalls it) and prints which browser it opened. Regular Chrome ignores `--load-extension`, so headless mode never uses it.

   Chromium refuses to start as root. `debug:chrome` then starts it through `/opt/pw-browsers/keep-sandbox-on`, which cloud environments ship and which keeps Chromium's sandbox on; as root without that tool it stops with an error. It never adds `--no-sandbox`, because it opens pages of real sites. `--chrome <path>` skips all of this and runs the given file as is (add `--load-extension`).
3. **Environment variables**:

   | Variable | Needed | What it does |
   | --- | --- | --- |
   | `NARUHODO_ANTHROPIC_BASE_URL` | yes | The AI Gateway's Anthropic prefix; `/v1/messages` is appended. Every local Claude call goes through the gateway ([ADR 0019](../adr/0019-local-claude-calls-go-through-ai-gateway.md)), which holds the Anthropic key ([ADR 0020](../adr/0020-local-anthropic-key-lives-in-ai-gateway.md)). |
   | `NARUHODO_AIG_TOKEN` | yes | Sent as `cf-aig-authorization: Bearer <token>` with every translation request. |

   When either is missing, `debug:chrome` re-runs itself under 1Password (`scripts/with-op.ts`, [testing.md](testing.md#claude-calls-through-the-ai-gateway-smoke-local-worker-debug-chrome)), and errors out if `op` is not installed either.

4. **Proxy**: if the network goes through `HTTPS_PROXY`, nothing more is needed for routing: Chromium on Linux with no desktop environment reads `HTTPS_PROXY` / `https_proxy` itself (checked: pointing it at a dead port makes every page fail). If the proxy intercepts TLS for some hosts (for example to inject credentials), Chromium must trust the proxy's CA, and it does not use the system store for that. Import the CA into the user's NSS database once:

   ```bash
   sudo apt-get install -y libnss3-tools
   certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n proxy-ca -i <path to the proxy CA .crt>
   ```

   Then restart the browser. The symptom of a missing CA is `net::ERR_CERT_AUTHORITY_INVALID` on just the intercepted hosts: model downloads work, but translation fails with `Failed to fetch` in `offscreen translate:error` / `seriesGuess:error`.

5. **CJK fonts for vertical text**: install `fonts-noto-cjk`, and make sure fontconfig prefers it for Japanese. The overlay's font stack (`--naru-font-sans` in `src/shared/tokens.css`) names only Windows and macOS fonts, so on Linux every glyph comes from fontconfig's fallback for the page's language, `ja` on a manga site. If that is WenQuanYi Zen Hei (installed by `playwright install --with-deps`; check with `fc-match "sans-serif:lang=ja"`), vertical translations render as an unreadable overlapping block, because that font has no vertical metrics; horizontal text looks fine. Fix it once in `~/.config/fontconfig/fonts.conf`, or in `/etc/fonts/local.conf` when running as root, then `fc-cache -f` and restart the browser. In a cloud environment only the second works: the preinstalled Chromium runs root's browser with a home folder of its own, so it never reads the first, and `fc-match` still looks right. To be sure, look at a screenshot of a translated Page.

   ```xml
   <?xml version="1.0"?>
   <!DOCTYPE fontconfig SYSTEM "fonts.dtd">
   <fontconfig>
     <alias><family>sans-serif</family><prefer><family>Noto Sans CJK TC</family><family>Noto Sans CJK JP</family></prefer></alias>
     <alias><family>system-ui</family><prefer><family>Noto Sans CJK TC</family><family>Noto Sans CJK JP</family></prefer></alias>
   </fontconfig>
   ```

6. **No GPU** (no `/dev/dri`): OCR falls back to wasm (`offscreen models` shows `executionProvider: "wasm"`). It works, around a second per Page instead of a few hundred ms. The first run of a fresh profile downloads ~128 MB of models.

Data lives in `$XDG_DATA_HOME/naruhodo`, or `~/.local/share/naruhodo` when that is unset: `extension/`, the profiles, `debug/<session>/` traces and `debug/screenshots/`.

## Running it

Start the recorder in a Terminal panel tab (it runs until the browser closes):

```bash
npm run debug:chrome -- --headless
```

It builds the debug extension, launches Chromium with `--headless=new`, its own `headless-profile` and `--load-extension`, reloads the extension (re-enabling it: headless Chromium disables an unpacked extension after a reload), then sends `test:provision`, which sets Own API Key mode, the current data consent, onboarding done and a placeholder key (the real one is in the gateway). It is ready when it prints `錄製中 →`. Add `--fresh` to start from an empty `fresh-profile` instead (it is wiped on every `--fresh` launch; the other profiles are never touched), and `--reader-permissions` for a build with the published extension's permissions ([when to use it](real-site-debugging.md#testing-with-the-readers-permissions)).

Setup always happens before activation, because activating while translation is not possible skips the series-name guess.

Then drive it from Bash:

```bash
npm run debug:drive -- goto <manga page url>
npm run debug:activate
npm run debug:drive -- screenshot
npm run debug:drive -- key ArrowLeft
npm run debug:summary
```

- `goto <url> [--new]`: navigate the manga tab (or open one).
- `screenshot [--out <file>]`: PNG of the manga tab, overlay included; prints the path. Read it to check the translation is drawn.
- `key <key>`: one key press (`ArrowLeft`, `ArrowRight`, `PageDown`, ...). In a right-to-left reader `ArrowLeft` goes forward.
- `wheel <dy> [--x <n> --y <n>]`, `click <x> <y>`: mouse input in CSS px.
- `--url <part>` picks the tab when several are open.

`debug:activate`, `debug:panel`, `debug:eval`, `debug:find` and `debug:summary` work as in [real-site-debugging.md](real-site-debugging.md): `debug:activate` clicks the real icon and opens the real side panel here too. After a code change: `npm run debug:reload`, then `goto` the page again and `debug:activate` (started with `--reader-permissions`? pass it to `debug:reload` too). The translation endpoint is baked into the debug build, so `debug:reload` needs the same `NARUHODO_ANTHROPIC_BASE_URL` / `NARUHODO_AIG_TOKEN` (or re-runs itself under 1Password to get them); it prints where translation goes after every build.

To stop the browser, close it over CDP or kill it: `pkill -f naruhodo/headless-profile` (or `fresh-profile`).
