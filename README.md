# Naruhodo

一個 Chrome 外掛：把畫面上正在看的日文漫畫，原地翻成繁體中文，並在 side panel 列出原文、讀音（振り仮名）與譯文對照，可以邊看漫畫邊學日文。

已在每頁一個 canvas 的漫畫網站與電子書閱讀器上驗證，外掛不針對特定網站寫規則，理論上一般網頁上的漫畫圖片也能用。

官網（功能介紹、價格、試翻一頁）：[naruhodo.page](https://naruhodo.page/zh-tw/)

![漫畫頁上的對話框原地換成中文譯文，右側 side panel 依閱讀順序列出原文、讀音與譯文](docs/images/overview.webp)

## 功能

- **原地翻譯**：點工具列圖示（或按 `Alt+Shift+M`，Mac：`⌥⇧M`）後，外掛會找出畫面上的漫畫 Page，把譯文直接覆蓋在對話框上；翻頁或捲動時自動翻新出現的 Page。
- **side panel 逐字稿**：依閱讀順序列出每一句的原文、讀音與譯文；滑鼠移到頁面上的對話框，side panel 會同步標示對應的句子。可以切換顯示層級：只看譯文、原文＋譯文、加上讀音（預設）。只想看漫畫的話，可以在設定關掉「點圖示時也打開側邊欄」，需要時再從 Chrome 的「開啟側邊面板」打開。
- **閱讀／學習**：side panel 上方可以切換頁面要怎麼顯示。「閱讀」（預設）把對話框直接換成譯文；「學習」保留日文原稿，滑鼠移到句子上會先看到原文與讀音，再移到下方的譯文區塊才揭露譯文，適合先自己讀讀看再對答案。

  ![切到「學習」時頁面保留日文，游標移到旁白框上顯示原文與振り仮名，譯文藏在「譯」區塊後面](docs/images/learning-mode.webp)
- **羅馬拼音**：假名還不熟的話，在設定的「閱讀與顯示」（或工具列圖示的右鍵選單）打開「讀音加上羅馬拼音」；滑過一個詞，日文和羅馬拼音會一起亮。
- **朗讀**：滑到某一句時右上角會出現喇叭，按下去用瀏覽器的日文語音唸出那一句。需要電腦裝有日文語音，沒有的話按鈕會提示。
- **跨頁（Spread）**：兩頁並排顯示時會自動切成兩個 Page 各自翻譯。
- **條漫（Strip）**：直向捲動、被網站切成很多段的長條漫畫也能翻，切開的圖片會接起來當成一整條處理；內建翻譯每翻 8 句算 1 頁。
- **角色與用語（Series Notes）**：翻譯後會在背景累積角色名字與專有名詞，讓同一部作品前後翻譯一致；角色的自稱與說話方式由你在 side panel 填寫，也可以檢視與修正其他條目。
- **快取**：翻過的 Page 會存起來，重看同一頁不會再花錢呼叫 API。
- **匯出／匯入**：把作品、筆記與翻譯快取匯出成 JSON，在兩台電腦之間搬移（不含 API key）。
- **回報翻譯問題**：覺得哪一句翻得不對，滑到那一句按右上角的旗子，外掛會把那一句的報告複製到剪貼簿，並打開 Discussions 的「Translation Report」表單，貼上就能送出（回報會公開在 GitHub 上）。

用語（Series、Page、Balloon 等）的定義見 [GLOSSARY.md](GLOSSARY.md)。

### 運作方式（簡述）

文字偵測與 OCR 都在你的電腦上跑（[onnxruntime-web](https://onnxruntime.ai/)，有 WebGPU 就用 WebGPU，沒有就退回 wasm），只有辨識出來的**文字**會送去用 Claude 做讀音與翻譯，圖片與網址都不會送出。每頁大約幾秒鐘。

翻譯有兩種用法，在設定的「翻譯與帳號」→「翻譯方式」隨時切換：

- **內建翻譯**（預設）：用 email 註冊帳號就能翻譯，新帳號有 100 頁免費額度（大約四話，不會過期），不用輸入付款資料。重看已經翻過的頁面、翻譯失敗都不扣頁數。用完之後可以訂閱：年繳 US$48（平均每月 US$4）或季繳 US$15（每 3 個月扣款），內容一樣，每月 3,000 頁，扣款後 14 天內可全額退款（見 [退款政策](REFUND.md)），由 Paddle 處理付款。文字經過 Naruhodo 的服務交給 Anthropic 翻譯，服務不保存這些文字。
- **自備金鑰**：輸入你自己的 [Claude API key](https://console.anthropic.com/)，文字直接從你的瀏覽器送到 Anthropic，費用由你的 Anthropic 帳戶支付（用 Claude Haiku 每頁不到一美分），不用註冊帳號。

兩種方式送出與保存的資料見 [隱私權政策](PRIVACY.md)。

外掛只在你點圖示的那個分頁上作用（`activeTab` 權限），不會在背景讀取其他網站。

## 安裝

### 需要的東西

- Chrome 142 以上
- 一個收得到信的 email（內建翻譯），或一組 [Claude API key](https://console.anthropic.com/)（自備金鑰）。兩個都沒有也能用，但只會顯示原文與讀音，不會翻譯

### 1. 從 Chrome Web Store 安裝

到 [Chrome Web Store 的 Naruhodo 頁面](https://chromewebstore.google.com/detail/gadioeddhiophjhefjnfkcfiennghbol)按「加到 Chrome」。建議把 Naruhodo 釘選到工具列，之後比較好點。

之後有新版本，Chrome 會自動更新，不用自己下載。各版本的更新內容見 [Releases](https://github.com/yurenju/naruhodo-manga-translator/releases)。

### 2. 設定翻譯方式

第一次安裝時會自動打開設定頁：

- **內建翻譯**：按「開始設定」，輸入 email、按「同意並寄送驗證碼」，再輸入信裡的 6 位數驗證碼，就有 100 頁免費額度。之後可以在同一頁或設定的「翻譯與帳號」裡訂閱。
- **自備金鑰**：按設定頁下方的「使用自備金鑰」，貼上 Claude API key。key 只存在這台電腦的外掛裡，不會交給網頁，也不會出現在匯出檔。建議在 Anthropic Console 為這個外掛建立專用的 key，並替它的 workspace 設定花費上限。

之後要換方式、登出、刪除帳號或改 key，都在設定的「翻譯與帳號」。設定有兩個入口：side panel 右上角的 ⚙，或在工具列圖示上按右鍵 →「選項」打開完整的設定頁；兩邊內容一樣，分成「翻譯與帳號」「閱讀與顯示」「資料與回饋」三類。

### 從手動安裝的版本換到商店版

上架前是從 GitHub Releases 下載 zip、用「載入未封裝項目」手動安裝的。手動安裝的版本跟商店版在 Chrome 眼裡是**兩個不同的外掛**，資料不互通，也不會自動更新。換過去的步驟：

1. 在舊版 side panel 的 ⚙ →「設定」→「資料」（新版叫「資料與回饋」）按「匯出 JSON」，備份作品、筆記與翻譯快取。
2. 到 `chrome://extensions` 移除舊版（移除會一併刪掉它的資料，所以一定要先匯出）。
3. 從 [Chrome Web Store](https://chromewebstore.google.com/detail/gadioeddhiophjhefjnfkcfiennghbol) 安裝，在設定的「資料與回饋」按「匯入 JSON」，選剛剛匯出的檔案。
4. 重新設定翻譯方式：內建翻譯用同一個 email 登入，額度與訂閱都跟著帳號；自備金鑰要重新貼一次 key（匯出檔不含 key）。

### 手動安裝（不透過商店）

想用 GitHub Releases 上的版本也可以，但 Chrome 不會自動更新：

1. 下載最新版的 [naruhodo.zip](https://github.com/yurenju/naruhodo-manga-translator/releases/latest/download/naruhodo.zip)，解壓縮到一個固定的資料夾，例如 `文件/naruhodo`。這個資料夾之後不要搬動或刪除：Chrome 是直接從這裡載入外掛的，換了位置就會被當成另一個外掛，設定、角色與用語與翻譯快取都會看不到。
2. 在網址列打開 `chrome://extensions`，打開右上角的「開發人員模式」（Developer mode）。
3. 按「載入未封裝項目」（Load unpacked），選擇剛剛解壓縮的資料夾（裡面要直接看得到 `manifest.json`）。

更新時先用「匯出 JSON」備份，再把新版的 zip **解壓縮覆蓋到原本的同一個資料夾**，到 `chrome://extensions` 按外掛卡片上的重新載入按鈕。解壓縮到新的資料夾再載入，Chrome 會當成另一個外掛，API key、筆記與快取都要重新設定或從備份匯入。

## 使用

1. 打開漫畫網站，翻到要看的那一話。
2. 點工具列圖示（或按 `Alt+Shift+M`，Mac：`⌥⇧M`）。side panel 會打開，畫面上的 Page 開始翻譯。
3. 照平常的方式翻頁或捲動，新出現的 Page 會自動翻譯。不想翻譯時，再點一次工具列圖示就會停止。

第一次使用時會從 Hugging Face 下載 OCR 模型，需要等一下；下載完會存在外掛裡，之後不用再下載。

## 問題回報與討論

- 某一句翻得不好：在 side panel 滑到那一句，按右上角的旗子，外掛會把報告複製到剪貼簿並打開 Discussions 的回報表單，貼上就能送出。
- 翻不出來、譯文位置跑掉、使用上的疑問或功能建議：到 [Discussions](https://github.com/yurenju/naruhodo-manga-translator/discussions) 發文。設定的「資料與回饋」也有連結。
- 帳號、付款、退款或個人資料的問題不要公開貼出來，請寄 dev@sadcoder.com。

Issue 和 pull request 只開放給 collaborator。Discussions 裡的回報確認之後，會由維護者整理成 issue。

## 開發

### 從原始碼建置

需要 [Node.js](https://nodejs.org/) 24 以上（建置腳本是直接用 Node 執行 TypeScript）。

```bash
git clone https://github.com/yurenju/naruhodo-manga-translator.git
```

```bash
cd naruhodo-manga-translator
```

```bash
npm install
```

```bash
npm run build
```

建置完成後，外掛會輸出在 `dist/prod/` 資料夾，照[手動安裝](#手動安裝不透過商店)的方式用「載入未封裝項目」選這個資料夾即可。之後更新程式碼（例如 `git pull`）時，重新跑一次 `npm run build`，再到 `chrome://extensions` 按重新載入。

### 常用指令

| 指令 | 用途 |
| --- | --- |
| `npm run build` | 正式 build，輸出到 `dist/prod/` |
| `npm run typecheck` | TypeScript 型別檢查（外掛與 `worker/`） |
| `npm run lint` | Oxlint（type-aware），警告也算失敗（ADR 0017） |
| `npm test` | 單元測試（Vitest） |
| `npm run ci:browser` | 推上目前的 branch、在 CI 跑 browser test，失敗時印出原因（ADR 0016）；browser test 以這個為準 |
| `npm run test:browser` | 在本機跑 browser test（mock 漫畫網站、Playwright；OCR 重播錄好的結果，不跑模型），寫新測試或重現 CI 失敗時用 |
| `npm run e2e` | 少數主要流程跑真的 OCR 模型（改到 OCR／流水線、或開整合 PR 前才跑） |
| `npm run debug:chrome` | 開一個載入 debug build 的 Chrome，並記錄整個流水線的 trace；之後用 `debug:summary` 讀重現的結果 |
| `npm run worker:dev` | 本機跑內建翻譯的 Worker（經 AI Gateway 呼叫 Claude、Paddle 用 sandbox；gateway token 從 1Password 拿，ADR 0019、0020） |
| `npm run smoke` | 用真的 Claude 跑翻譯的 smoke test（gateway token 從 1Password 拿） |
| `npm run report:replay -- <Discussion 編號>` | 把回報的那一句重翻 N 次，看問題出現得多頻繁 |
| `npm run site:dev` | 產品網站（`site/`，Astro）的開發伺服器，`http://localhost:4321`；checkout 頁需要 `site/.env.local` 的 `PUBLIC_PADDLE_CLIENT_TOKEN`、`PUBLIC_PADDLE_ENVIRONMENT`（從 Paddle sandbox 設定的 `PADDLE_CLIENT_TOKEN`、`PADDLE_ENVIRONMENT` 複製） |
| `npm run site:build` | 產品網站的靜態檔，輸出到 `site/dist/` |
| `bash scripts/paddle-sandbox-wizard.sh` | 一步一步設定 Paddle sandbox（API key、price、webhook），值存在 repo 外的 `~/.config/naruhodo/paddle-sandbox.env` |
| `bash scripts/production-wizard.sh` | 一步一步開通 production（CI 用的 Cloudflare token、D1、由 CI 第一次部署、Anthropic、Resend、Paddle live），live 的 key 經剪貼簿貼到 Cloudflare 後台的 Worker secrets（ADR 0008、0011） |
| `bash scripts/cloudflare-readonly-wizard.sh` | 一步一步建立本機查 production 用的唯讀 Cloudflare token（存在 1Password），驗證它不能寫，再登出 `wrangler`（ADR 0011） |
| `npm run prod:connect` | 開本機唯讀 proxy（跳一次 1Password 授權，閒置 30 分鐘自動關閉）；之後用 `prod:sql`、`prod:logs`、`prod:tail` 查 production 的 D1 與 Worker log |
| `bash scripts/cws-service-account-wizard.sh` | 一步一步設定 release 自動上傳 Chrome Web Store 用的 service account（GCP、GitHub secret `CWS_SERVICE_ACCOUNT_KEY`、Dashboard），最後用 API 驗證；換 key 時重跑 |
| `node scripts/paddle-tunnel.ts` | 開 cloudflared tunnel，讓 Paddle sandbox 的 webhook 送到本機 `wrangler dev`（`--echo`：Worker 還沒跑時只驗簽章） |

各層測試怎麼分見 [docs/agents/testing.md](docs/agents/testing.md)，真實網站除錯見 [docs/agents/real-site-debugging.md](docs/agents/real-site-debugging.md)，查 production 見 [docs/agents/prod-access.md](docs/agents/prod-access.md)，架構決策見 [docs/adr/](docs/adr/)，程式碼規範見 [CODING_STANDARDS.md](CODING_STANDARDS.md)。

### 發布新版本

到 GitHub 的 Actions 頁面選 **Release** → **Run workflow**（branch 選 `main`）：

- `bump`：選 `patch`／`minor`／`major`，自動算出下一個版本號（預設 `patch`）。
- `version`：想指定版本號時才填，例如 `0.2.0`，必須比目前版本大；有填就忽略 `bump`。
- `webstore`：同時上傳到 Chrome Web Store 並送審（預設不勾）。要上架時才勾；上一版還在審核時不要勾，再上傳可能被拒或蓋掉審核中的版本。

workflow 會先跑型別檢查、lint 與單元測試，通過後更新 `package.json` 的版本號、commit 回 `main` 並打 tag，再建立 GitHub Release，附上 `naruhodo.zip`，勾了 `webstore` 時再把同一個 zip 上傳到 Chrome Web Store 送審，審過就自動上線。版本號只寫在 `package.json`，`manifest.json` 的版本是建置時從這裡讀的。

## 授權

[MIT](LICENSE)

想 fork 嗎？歡迎，商用也可以。只是不能用 Naruhodo 的名稱與圖示發布，也不能連到 Naruhodo 的翻譯服務；自己營運服務時，條款、隱私權政策與網站都要換成你自己的。詳見 [FORKING.md](FORKING.md)。
