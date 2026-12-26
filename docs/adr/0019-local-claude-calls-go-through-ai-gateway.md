# 本地開發與測試的 Claude 呼叫一律經 AI Gateway

> 「驗證用雙 header」與「不採用 BYOK」已被 [ADR 0020](0020-local-anthropic-key-lives-in-ai-gateway.md) 取代：Anthropic key 存在 gateway，本地只帶 gateway token，`NARUHODO_ANTHROPIC_KEY` 不再使用。其他決定不變。

呼叫 Claude API 的地方有兩種：給讀者用的正式環境（外掛正式版的 Own API Key、production 的 Hosted Translation Worker），以及開發者自己的本地工具（debug build、e2e build 的 browser smoke、`npm run worker:dev`、`report:replay`、smoke 與翻譯回歸測試集）。原本全部直接打 `api.anthropic.com`，只有 debug build 可以選擇改經 Cloudflare AI Gateway。

在 Docker Sandbox 裡跑 agent 時出了問題：sbx proxy 會把送往 `api.anthropic.com` 的每個請求的 key 換成 host 的 Claude Code 訂閱憑證，而且沒有設定能關掉（docs/agents/sbx-setup.md）。結果翻譯算到訂閱上，`report:replay` 得到 `429 rate_limit_error`。只有送往 gateway 的請求，proxy 才會換上我們自己的 key。可以選擇的設計也有一個壞處：變數沒設時會默默改打 Anthropic，問題要到看見 401／429 或帳單才會發現。

## 決定

- **本地開發與測試一律經 AI Gateway，只有正式環境直接打 `api.anthropic.com`。** 本地工具一律走 gateway：debug build、e2e build、`worker:dev`（Worker 的 `env.dev`）、`report:replay`、smoke。
- **沒設好就報錯**，不默默改打 Anthropic。e2e build 例外：CI 的 browser test 用的也是它，但不打真的 API，所以 build 時有 gateway 設定才帶上；真的要打 API 的 browser smoke 會在開跑前檢查。
- **不分作業系統，同一組環境變數。** `NARUHODO_ANTHROPIC_KEY`、`NARUHODO_AIG_TOKEN`、`NARUHODO_ANTHROPIC_BASE_URL` 三個都已經在環境裡就直接用（Docker Sandbox：sbx 的佔位值）；少任何一個，就在 `op run` 底下從 `~/.config/naruhodo/op.env` 拿（Windows）。程式只看這組變數，不判斷自己跑在哪裡。
- **驗證用雙 header**（被 ADR 0020 取代）：`x-api-key` 帶 Anthropic key，`cf-aig-authorization` 帶 gateway token。gateway 不存 key（不用 BYOK）。
- **共用一個 gateway**，網址放在每台機器的環境裡，不進 repo（網址含 Cloudflare account id）。
- **production 的 Worker 不能有 gateway 設定**：`CLAUDE_API_BASE_URL`、`CLAUDE_AIG_TOKEN` 只在 `env.dev` 宣告，`scripts/wrangler-config.test.ts` 檢查 production 沒有。外掛正式 build 不讀 build 時給的 endpoint（`scripts/build.test.ts` 檢查）。

## 為什麼

- 開發者與 agent 的用量都經過 gateway，可以在 Cloudflare 的 log 裡看到每一個請求，跟讀者的流量分開。
- 只有一條路，Windows 與沙盒不會各自長出不同的行為；這次沙盒的問題就是「有時走 gateway、有時直接打」造成的。
- 沒設就報錯，設定錯誤會在第一個指令就出現，不會變成計費或額度的問題。

## 不採用的做法

- **只在沙盒走 gateway，Windows 照舊直接打。** 兩個環境行為不同，在 Windows 上測過的東西在沙盒裡可能壞掉，反過來也一樣。
- **gateway 存 Anthropic key（BYOK），本地只帶 gateway token。**（被 ADR 0020 取代，現在就是這樣做）少管一個 secret，但 key 要多存一份在 Cloudflare、要多一套輪替流程；沙盒的 sbx secret 已經設好雙 header 了。
- **base URL 寫進 repo 當預設值。** 公開 repo 沒必要放 account id；而且沒設就報錯，預設值也用不到。

## 已知限制

- **本地測不到「外掛直接打 Anthropic」的那條路。** browser smoke 原本有一個測試，用正式 build 的「測試連線」驗證外掛從瀏覽器直接 fetch `api.anthropic.com` 的 CORS（`anthropic-dangerous-direct-browser-access`）；這個測試拿掉了。經 gateway 的 CORS 在 debug build 與 e2e build 都測得到，少掉的只有 Anthropic 端改了 CORS 規則的情況，要等讀者回報才會發現。
- 本機 Worker 不直接連 gateway：workerd 不讀 proxy 環境變數，沙盒裡直連會走 sbx 的透明通道、拿到 401。`worker:dev` 與 browser smoke 在本機起一個 Node 轉送器（`src/testing/gateway-forwarder.ts`），Worker 的 `CLAUDE_API_BASE_URL` 指向它，由 Node 的 `fetch` 送到 gateway。這個轉送器不分機器一律啟用，維持「程式不判斷自己跑在哪裡」。
- 手動跑 `wrangler dev --env dev`（不經 `npm run worker:dev`）而沒給 gateway 設定時，wrangler 只警告 `Missing required secrets`，Worker 照樣直接打 Anthropic。Worker 的 HTTP 測試也跑在 `env.dev` 上，用來驗證正式版直接打 Anthropic 的那條路，所以不在 Worker 程式裡強制 gateway；本地入口 `worker:dev` 與 browser smoke 會先檢查。
