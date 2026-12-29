# Testing

**Push it down.** Every layer up adds a browser, models, time and flakiness, so a test goes up a layer only when the layer below cannot catch what it checks. Why the browser layers are split this way: [ADR 0007](../adr/0007-browser-tests-fake-the-ocr-engine.md) and, for the page test, [ADR 0021](../adr/0021-tests-without-the-extension-cover-the-content-script-only.md).

| Layer | Answers | Command | Browser + extension | OCR | LLM | Budget | When |
| --- | --- | --- | --- | --- | --- | --- | --- |
| unit | Is the rule computed right? | `npm test` | no | — | — | < 15 s | every change |
| Worker | Does the Worker's HTTP API answer right? | `npm test` (vitest project `worker`) | no | — | Anthropic faked with `vi.spyOn(fetch)` | shares unit's 15 s | every change |
| page test | Does the content script draw and react right on a real page? | `npm run test:page` | real browser, no extension: the real `content.js` on the mock site with a fake `chrome` | — | — (the test sends the messages the background would send) | < 15 s | after a change to `src/content/`, `src/ui/` or a test in `browser/page/`; CI on every PR push |
| browser test | Do the pieces connect? | `npm run test:browser` | real (mock site) | FakeEngine (replayed) | FakeTranslator (in the extension, or in the local Worker) | none: much of the extension can only be checked in a browser | CI: `npm run ci:browser` and every PR push; locally only to write a browser test or reproduce a CI failure (below) |
| e2e | Still right with the real models? | `npm run e2e` | real (mock site) | real models (wasm) | FakeTranslator | none; run only when needed | see below |
| smoke | Does the real Claude API still work? | `npm run smoke` | real (mock site) | real models | real Claude API through the AI Gateway (from the extension, and through the local Worker) | — | only when the Claude integration changes; costs money; the gateway token comes from 1Password (below) |
| smoke:release | Does the build we publish work: permissions, packaged files, the real icon click and side panel? | `npm run build`, then `npm run smoke:release` | real (mock site), `dist/prod` loaded as is | real models (wasm) | none: no API key, transcript only | < 1 min | the release workflow runs it on the build it is about to package, and a failure stops the release; by hand after changing the manifest, permissions or `scripts/build.ts` |
| smoke:paddle | Do a real Paddle sandbox checkout (quarterly and yearly) and a refund reach the Worker? | `npm run smoke:paddle` | real (mock site + local product site) | FakeEngine | — (Paddle sandbox: real checkout overlay, test card, webhook through a cloudflared tunnel) | — | cannot run since #411 (the Worker starts no new Subscriptions; the smoke goes away with the Paddle code). Before that: only when the Paddle integration changes; needs `~/.config/naruhodo/paddle-sandbox.env`; takes about 15 minutes (the sandbox approves the refund after ~8); a CAPTCHA on the payment screen means stop and ask the developer |

A layer over its budget is a signal that tests have drifted up: find the ones that belong lower.

## Running browser tests: CI first

Browser tests run on CI ([ADR 0016](../adr/0016-browser-tests-run-on-ci-local-only-for-debugging.md)). After a change, run unit tests locally, then push. Every push to a PR, a draft included, runs them: read the `browser` job of the PR's CI. When the branch has no PR yet:

```
npm run ci:browser
```

With a PR open, don't use it: the same tests would run twice. It pushes the current branch (setting the upstream if there is none), triggers CI's `browser` job alone on it (`workflow_dispatch` with `only=browser`; `check`, `page` and the deploy jobs don't run), waits, and prints each shard's result. On a failure it downloads the `browser-test-results-*` artifacts to `test-results/ci/<run id>/` and prints each failed test, its error, and its `error-context.md` (Playwright's snapshot of the page when it failed). Exit code 0 means every shard passed. Only committed changes are tested.

Locally, run browser tests in two cases only:

- You are writing or changing a browser test: run its own spec file.
- You are reproducing a failure CI reported: run that spec, narrowed with `-g "<part of its title>"`.

```
npm run test:browser -- browser/page-turn.spec.ts -g "翻頁"
```

`--` hands the files to `playwright test`; the script still builds the e2e extension and the site first.

Done means the CI `browser` job is green: before marking a draft PR ready for review, check CI. A failure there in a spec you did not touch is yours to fix.

## Claude calls through the AI Gateway (smoke, local Worker, debug Chrome)

Every Claude call made on a developer's machine goes through the Cloudflare AI Gateway; only production (the released extension's Own API Key and the production Worker) talks to `api.anthropic.com` directly ([ADR 0019](../adr/0019-local-claude-calls-go-through-ai-gateway.md)). That covers the debug build (`debug:chrome`), the e2e build when the browser smoke calls the real API, the local Worker (`worker:dev`, `env.dev`), `report:replay`, the smoke tests and the translation regression suite. A tool that would call Claude without the gateway settings stops with an error that points here; it never falls back to `api.anthropic.com`. The one exception is building: `build:e2e` without the settings builds an extension that talks to `api.anthropic.com`, because CI's browser tests use the same build and never call the real API.

The Anthropic API key is stored in the gateway ([ADR 0020](../adr/0020-local-anthropic-key-lives-in-ai-gateway.md)): the tools send only the gateway token and never an `x-api-key`, because the gateway would forward that header instead of using the stored key. The extension's Own API Key mode still needs some key before it translates, so `debug:chrome` and the browser smoke fill in a placeholder (`KEY_HELD_BY_GATEWAY`) that is never sent.

Two environment variables, the same on every operating system:

| Variable | What it is |
| --- | --- |
| `NARUHODO_AIG_TOKEN` | The AI Gateway token (Run permission only), sent as `cf-aig-authorization: Bearer <token>` |
| `NARUHODO_ANTHROPIC_BASE_URL` | The gateway's Anthropic prefix, `https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic`; `/v1/messages` is appended |

The tools look only at these variables and never at which machine they run on. When both are already in the environment, they are used as they are; that is a Docker Sandbox or a Claude Code cloud environment, where the token is a placeholder a proxy swaps on its way to the gateway ([sbx-setup.md](sbx-setup.md#translation-tools-in-the-sandbox), [cloud-setup.md](cloud-setup.md)). When either is missing, the command runs under `op run` (`scripts/with-op.ts`; `report:replay` and `debug:chrome` re-run themselves under it): the 1Password CLI resolves the token once when the command starts, puts it in the environment of every process underneath, and it is gone when the command ends. It is never written to disk: not in `~/.config`, not in `worker/.dev.vars`, not in a temporary file. The local Worker gets them as `CLAUDE_AIG_TOKEN` and `CLAUDE_API_BASE_URL` (`scripts/worker-dev.ts`), with `CLAUDE_API_BASE_URL` pointing at a local forwarder that passes requests on to the gateway with Node's `fetch` (`src/testing/gateway-forwarder.ts`; workerd ignores the proxy variables those environments need); `env.dev`'s `secrets.required` in `worker/wrangler.jsonc` is what makes wrangler read them from the environment, and production declares none of the gateway names (`scripts/wrangler-config.test.ts`).

The translation regression suite (`src/offscreen/translation-regressions.smoke.ts`) is part of `npm run smoke`: one rewritten case per fixed Translation Report, each re-translated 10 times and passing at 9 (`src/testing/translation-regression.ts`, unit-tested with a fake translator). `npm run smoke:regressions` runs only that file (add `-- -t "<case name>"` for one case).

`npm run report:replay -- <Discussion number>` (`scripts/report-replay.ts`) re-translates the Line a Problem Report names, 10 times by default (`--times N`; `--file <path>` reads a report from disk instead): it parses the report first and asks for the token only when the report has the Line's text, so an old report fails without asking for it. A `401` or `429` from the gateway stops it, after the usual retries for a `429`.

With `op run`, each run asks for 1Password approval once. That prompt is on purpose: it is how the developer sees that an agent is spending money on Claude. An agent runs these commands only when the developer is there to approve; a denied or timed-out approval fails the command, it does not skip. In a Docker Sandbox the approval happens on the host instead, about once an hour. In a cloud environment there is no approval; the gateway's spend limit caps the cost.

For `op run`, the file lives outside the repo in `~/.config/naruhodo/op.env` (on Windows `%USERPROFILE%\.config\naruhodo\op.env`), the only place looked at; the developer creates it with a reference to 1Password (not the value) and the gateway URL:

```
NARUHODO_AIG_TOKEN=op://<vault>/<item>/<field>
NARUHODO_ANTHROPIC_BASE_URL=https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic
```

A `NARUHODO_ANTHROPIC_KEY` line left from before ADR 0020 is not used by anything; delete it, so 1Password stops resolving it.

### Setting up the gateway

Once, by the developer, in the Cloudflare dashboard under AI → AI Gateway → the gateway:

1. **Provider Keys**: add the Anthropic API key for the provider Anthropic, under the `default` alias. To rotate the key, replace it here; no machine has a copy to update.
2. **Settings → Spend limits**: add a rule that blocks when the budget is used up. Spend is counted with a delay, so a burst can go slightly over.
3. **An API token** with only the AI Gateway Run permission, limited to this gateway if the dashboard offers it. That is `NARUHODO_AIG_TOKEN`.

An error that says `經 AI Gateway` came back through the gateway:

- `401 … Unauthorized`: the gateway rejected the token (error code `2009`). In a sandbox or cloud environment it usually means the request skipped the proxy that swaps the placeholder. A `401` that mentions an API key instead means no usable Anthropic key is stored in the gateway.
- `429`: usually the spend limit; it lasts until the rule's window resets or the developer raises it. Anthropic's own rate limit also answers `429`; the gateway's log tells the two apart.

Running a smoke file directly (`npx vitest`/`npx playwright test` without `op run`) skips with "已跳過". Don't name the variable `ANTHROPIC_API_KEY`: Claude Code signs in with it.

## Where a test goes

- **unit**, next to the module (`src/**/*.test.ts`): every rule and every edge case — geometry, parsing, reading order, Notes rules, cache hits, queue order, status-line text, what a backup contains. When the rule sits inside a component or a content script, pull it out into a plain function and unit-test that.
- **Worker**, next to the module (`worker/src/**/*.test.ts`): the Hosted Translation backend (ADR 0006) tested from HTTP: send a request to the real Worker, check the response and what later requests see. It runs inside workerd with local D1 (`@cloudflare/vitest-plugin`, the renamed `vitest-pool-workers`); Anthropic and Paddle are faked by `vi.spyOn(globalThis, 'fetch')` (`worker/src/test/paddle.ts` signs webhook events with the test secret); mail goes to the fake mailer (`FAKE_MAIL` in `env.dev`/`env.test`), and tests sign in by reading the code from `DEV_OUTBOX_PATH` (`worker/src/test/http.ts` has `signIn()`, which first creates the Account through `DEV_ACCOUNT_PATH`: signing in no longer creates one, #411). Rules about tokens, quota, webhooks and what the client may not choose go here, not in browser tests. Don't query D1 directly; observe through the API. The exceptions are what the API can't show: that secrets are stored only as hashes, that usage records hold only numbers (no source text, translations, Series names or URLs) and mark Practice Spread translations, and that deleting an Account leaves nothing behind but the Free Pages grant (email hash) and its usage records with `account_id` set to NULL. A migration that rebuilds a table is tested on `MIGRATION_DB`, an empty database the test migrates only up to the previous migration, fills with old rows, then migrates the rest (`worker/src/usage-migration.test.ts`). To put an Account into a quota state (one page left, none left), use `DEV_FREE_PAGES_PATH` instead of writing to D1.
- **page test**, in `browser/page/*.spec.ts`: what only the content script and the web page decide — where a translation lands in real layout, tooltip and mouse paths, what is hidden while a capture is taken, what covers what, whether a click reaches the site. `openTab` (`browser/page/fixtures.ts`) opens a mock-site page, runs the real `content.js` with a fake `chrome`, and returns a tab the test drives by sending the background's messages (`cover` shows ground-truth translations, `capture` takes a screenshot the way the background does). The fake `chrome` only passes messages and stores settings; any other API the content script touches fails the test, even when the error is caught. A test that needs permissions, `captureVisibleTab`, the side panel, the background or OCR does not belong here, and every feature tested here keeps at least one browser test in the real extension.
- **browser test**, in `browser/*.spec.ts`: the wiring neither unit nor a page test can see — messages between content script, background, offscreen and side panel; page turns; screenshots; real downloads and file pickers. Each feature keeps **one representative path** here; its edge cases are unit tests. A new browser test names what it catches that unit and page tests cannot.
- **browser test with the reader's permissions**: `dist/e2e` declares `<all_urls>` and most browser tests start with `test:activate`, so a missing permission or a lost user gesture stays invisible there. A test about permissions, activation or Chrome's real side panel sets `test.use({ readerPermissions: true })` and starts with a real icon click (`realClick` in `browser/real-click.ts`). It loads `dist/e2e-reader`, the same build without `<all_urls>`; `chrome.scripting` and `captureVisibleTab` work there only while Chrome grants `activeTab`. The real side panel is not one of Playwright's pages: read it with `panelText()` and `evaluateInPanel()`. `killServiceWorker()` closes the background the way Chrome does when it is idle.
- **e2e**: a browser test tagged `{ tag: '@e2e' }` runs in both layers, with FakeEngine and with real OCR. The entry test: **would the real models change this test's result?** Yes for OCR accuracy, model download, and flows where real models run on downscaled or cropped screenshots or must ignore toolbar text; no for anything FakeEngine's replay already covers. `grep -rn "@e2e" browser/` lists the current set. A test that only means something with real models calls `test.skip(fakeOcr, ...)`.

## Regression tests for bugs found on a real site

A bug reproduced on a real manga site ([real-site debugging](real-site-debugging.md)) gets its regression test at the **lowest layer that reproduces it**. When a pure function reproduces it, copy the actual values from the trace (rects, subRects, page views) into a unit test as its data. Numbers are copied as they are; the page's text is not: rewrite it so it keeps the shape that triggered the bug ([public-repo.md](public-repo.md), Test strings). When it is about layout or the mouse on the page, that is a page test. A browser test is for bugs in the wiring itself: timing between components, messages.

## Choices made on purpose

- **Each test gets its own Chromium context and mock site**, not one shared per worker: extension state (`chrome.storage`, IndexedDB, activation) would leak into the next test and make it flaky. Page tests have no extension state, so they share one mock site per worker.
- **vitest has no DOM environment** (happy-dom, jsdom): component logic is pulled out into plain functions instead, so no test depends on happy-dom behaving like real Chrome; real rendering stays in page and browser tests. Revisit only if a large piece of logic cannot leave the DOM.
- **The side panel opens in its own window** (`openSidePanel` in `browser/fixtures.ts`): in the page's window it would be a background tab once the page is brought to the front, its `requestAnimationFrame` stops, and every Playwright click waits about 2 seconds for the element to be stable. The real side panel is visible next to the page too.
- **Timeouts**: browser tests use the config defaults (30 s per test, 10 s per `expect`) and do not set longer ones; a slow wait under FakeEngine is a bug to fix, not a timeout to raise. The long timeouts real OCR needs live only in `playwright.e2e.config.ts` and the release smoke (`playwright.release.config.ts`).

## When to run e2e

- Before marking the PR of a spec ready for review, because CI does not run e2e. A small spec has one PR, so once, after all tickets are done. In a stacked spec, once for each layer: the user may merge only the lower ones, so each has to be tested by itself.
- When a change touches `src/offscreen/` (models, OCR pipeline, Spread splitting, cropping).
- After `npm run record:ocr`.

Tickets of a small spec and ordinary changes run unit locally and browser tests on CI.

## FakeEngine and the recording

Browser tests replace the ONNX models with FakeEngine (`src/offscreen/fake-engine.ts`). It recognises which synthetic page it was given by comparing thumbnails, then replays what the real models returned on that page: `testdata/synthetic/recorded-ocr.json`. So browser tests see the real models' boxes and text (including their mistakes), just without running them. A segment may also carry hand-written `candidates` (code point index → that decoding step's candidates) for the Series Notes name fix (#228); re-recording keeps them while the segment's text stays the same.

Re-record when the models, detection or OCR change: `npm run site:build && npm run record:ocr`, then commit the JSON and run e2e. The same command also re-records `practice-spread/ocr.json`, the text the Worker uses to recognise the Practice Spread (real OCR on the website's practice page, wasm and WebGPU); re-record it too when the Practice Spread image changes. FakeEngine's reference thumbnails (`synthetic/fake-engine-thumbs.json` in `dist/e2e`) are computed from the recording by `npm run build:e2e`: `npm run test:browser` and CI build first, but after re-recording run `build:e2e` before calling `npx playwright test` directly. If FakeEngine throws "認不出這是哪張合成頁", the page it was given is not one of the recorded ranges (a new mock-site layout, or a crop the extension did not make before).

FakeEngine is near-instant. A test that relies on OCR being slow (the side panel layout before the transcript arrives) sets `test.use({ fakeOcrDelayMs })`, and `fakeOcrSlowPages` when only some synthetic pages need to be slow, so the rest of the test does not spend its time budget waiting; rules about OCR being slower than page turns, such as queue scheduling, are unit tests. Don't add a delay just to make a flaky test pass: instant OCR has already exposed a real product race on the mock e-book reader (ADR 0007).

Browser tests run on a fixed day before Hosted Translation ends (`BEFORE_STOP` in `browser/fixtures.ts`), so they do not change result when the real date passes `HOSTED_LAST_DAY` (`src/shared/hosted-stop.ts`). A test about the time after it sets `test.use({ hostedNow: AFTER_STOP })`.

## Flaky tests

Locally a browser test is retried once; on CI never (`playwright.config.ts`). FakeEngine is deterministic, so a test that fails then passes on CI points at a real race in the extension or the test: fix it, or mark it `test.fixme(...)` with the reason and open an issue; do not add CI retries. Locally most failures are load from another worktree, so the retry saves a rerun; a test that passed only on the local retry goes in the PR description, since it may be a race CI will catch. e2e retries once, because real OCR speed depends on machine load.

Load is the other cause, and it is not a race: when every failure is a timeout and a different set of tests fails each run, the machine is overloaded. These keep it from happening:

- **Browser tests on CI** (above), so worktrees on the same machine don't load each other; locally only one spec at a time.
- **One worker locally** (`playwright.config.ts`; page tests share one browser per worker and use two). Each test launches a whole Chromium (the extension needs `launchPersistentContext`), so on a laptop more workers mostly make each test slower: on the same 11 tests with nothing else running, 4 workers took each test from about 10 s to 20 s, the run was no shorter, and 3 different tests timed out per run, while 1 worker passed every time. One worker also keeps several worktrees running at once down to one browser each. Don't pass a higher `--workers`. CI keeps the Playwright default per machine and instead splits the run across 4 machines (`--shard`, the `browser` job's matrix in `.github/workflows/ci.yml`).

There is no lock between runs (an interrupted run used to leave it held), so worktrees can run browser tests at the same time. The extension connects to the local Worker at a port baked in at build time: `npm run build:e2e` picks a free one in 8788–8887, starting from a point derived from the worktree's path, and writes it to `dist/e2e-worker-port`, which `browser/worker.ts` reads (`pickE2eWorkerPort` in `scripts/build.ts`). If another run takes that port between the build and the Worker starting, the run fails at once with `已經有東西在跑`; rerun it, and the build picks another port. Every concurrent run still adds load.

A debug Chrome doing real-site work at the same time still adds load; if a full run times out while it is busy, rerun when it is idle before treating the failure as a race.

Fixed delays follow [CODING_STANDARDS.md](../../CODING_STANDARDS.md): wait on a condition, except when asserting that something did *not* happen.
