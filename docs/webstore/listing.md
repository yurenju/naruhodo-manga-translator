# Chrome Web Store 上架資料

送審時照這份複製貼上到 Developer Dashboard。規則與出處見 [docs/research/chrome-web-store-listing.md](../research/chrome-web-store-listing.md)。

改了資料處理方式（送出的內容、連線對象、儲存的東西）時，這份、[PRIVACY.md](../../PRIVACY.md)、外掛的同意文字（`src/ui/data-flow.tsx`）與 Dashboard 的 Privacy practices 要一起改。

## Store listing 分頁

| 欄位 | 內容 |
|---|---|
| 名稱 | `Naruhodo 日文漫畫翻譯`（從 manifest 的 `name` 讀）。名稱帶上用途，在搜尋結果裡跟另一個同名的外掛分得開；工具列等空間小的地方顯示 `short_name` 的 `Naruhodo` |
| 摘要 | 從 manifest 的 `description` 讀（`src/manifest.ts`，最多 132 字） |
| 類別 | Tools |
| 語言 | Chinese (Taiwan)。manifest 沒有 `_locales`，所以只有這一種語言的商店頁；英文放在詳細說明最後一段 |
| Store icon | build 產物的 `icons/icon-128.png` |
| 截圖 | `docs/webstore/screenshot-*.png`（1280×800、不能有 alpha）：正式版外掛在試翻頁 `https://naruhodo.page/zh-tw/try/?shot=1` 拍，再跑 `node scripts/store-images.ts` |
| Small promo tile | `docs/webstore/promo-small.png`（440×280） |
| Homepage URL | https://naruhodo.page/zh-tw/ |
| Support URL | https://github.com/yurenju/naruhodo-manga-translator/discussions（issue 只開放給 collaborator，使用者回報走 Discussions） |

說明裡不寫特定漫畫網站的名稱：列網站名稱會被當成關鍵字堆砌（Yellow Argon），也牽涉商標。

### 詳細說明

照 spec #409 的「文案原則」：說明翻譯需要 Claude API Key、要先在 Anthropic 儲值、Naruhodo 會用這組 key 翻譯；不提 Naruhodo 收不收錢，也不保證看過的頁面不會再花錢。步驟與數字跟外掛的設定頁（`src/ui/key-setup.tsx`）一致，兩邊一起改。

```text
Naruhodo：邊看日文漫畫邊翻譯、邊學日文

點一下工具列圖示，Naruhodo 會找出畫面上的漫畫頁，把對話框直接換成繁體中文。翻頁或捲動時，新出現的頁面會自動翻譯。

■ 主要功能
・原地翻譯：譯文直接覆蓋在原本的對話框上，閱讀不中斷
・側邊欄逐字稿：依閱讀順序列出每句的原文、讀音與譯文，游標移到對話框上會同步標示
・學習模式：保留日文原稿，先看原文和讀音，想對答案時再揭露譯文
・跨頁支援：兩頁並排時自動分成兩頁各自翻譯
・角色與用語：自動整理角色名字與專有名詞，同一部作品的譯名前後一致
・翻譯快取：翻好的內容存在你的電腦裡
・匯出／匯入：在兩台電腦之間搬移作品、角色與用語與快取

■ 需要準備什麼
翻譯需要你自己的 Claude API Key，Naruhodo 會用這組 key 翻譯。安裝之後會自動打開設定頁，照著步驟做：
1. 登入 Claude Console，用 Google 帳號或 email 都可以。
2. 在 Anthropic 儲值，最低 US$5，大約可以翻 9,000 頁。
3. 建立 API Key，貼到設定頁。
不需要註冊 Naruhodo 帳號。還沒設定 API Key 也能用，會顯示日文原文與讀音。

■ 以前登入帳號的讀者
Naruhodo 即將停止免費試用與訂閱服務，不再接受新帳號。日期和改用 API Key 的方式請看公告：https://naruhodo.page/zh-tw/announcement/

■ 隱私
・對話框偵測和文字辨識（OCR）都在你的電腦上進行，圖片不會上傳，也不會送出網址。
・辨識出的文字用你的 API Key 直接送到 Anthropic 翻譯，不經過 Naruhodo 的服務。API Key 只存在你的電腦裡。
・以前登入帳號的讀者，在停止日期之前可以繼續用內建翻譯：文字經過 Naruhodo 的服務交給 Anthropic，服務不保存這些文字。
・開始翻譯前會先說明並徵求你的同意。外掛裡沒有分析或追蹤程式。
・外掛只在你點圖示的那個分頁作用，不會在背景讀取其他網站。
・詳見隱私權政策：https://naruhodo.page/privacy/

■ 使用前須知
・第一次使用時，會從 Hugging Face 下載文字辨識模型（大約 128 MB，支援 WebGPU 的電腦大約 472 MB）。
・需要 Chrome 142 以上。

■ 開源
原始碼以 MIT 授權公開在 GitHub：https://github.com/yurenju/naruhodo-manga-translator

---
English: Naruhodo: Japanese Manga Translator. It translates Japanese manga on the current tab into Traditional Chinese, in place, and lists the original text, furigana readings and translation side by side for language learners. Detection and OCR run locally. Translation uses your own Claude API Key: buy credits from Anthropic (US$5 minimum), create a key and paste it into the setup page. Without a key you still get the original text and readings. The free trial and subscription are ending: https://naruhodo.page/en/announcement/
```

隱私權政策、服務條款、退款政策的網址是產品網站的 `/privacy/`、`/terms/`、`/refund/`（`site/src/pages/[doc].astro`，內容就是 repo 根目錄的 `PRIVACY.md`、`TERMS.md`、`REFUND.md`）。

## Privacy practices 分頁

### Single purpose

```text
Naruhodo translates Japanese manga shown in the current tab into Traditional Chinese and displays the translation in place over the original speech balloons. Text detection and OCR run locally in the browser; only the recognized Japanese text is sent for translation, directly to the Anthropic API with the user's own API key or, for people who already have an account and until that service ends, to the Naruhodo service (which uses the Anthropic API and keeps no copy of the text).
```

### Permission justification

**activeTab**

```text
Naruhodo only works on a tab after the user clicks the toolbar icon or presses the keyboard shortcut. activeTab grants temporary access to that tab so the extension can inject its overlay script and capture the visible area (tabs.captureVisibleTab) to find and read manga text. We request no host permissions, so the extension has no access to any site the user has not explicitly activated it on.
```

**scripting**

```text
Used with activeTab to inject the extension's bundled content script (content.js) into the tab the user activated. The content script locates manga pages on screen and draws the translated text over the speech balloons. No content scripts are declared statically, so nothing is injected into pages the user has not activated.
```

**sidePanel**

```text
The side panel is the extension's main UI: it shows translation progress, the original text with readings, the per-series glossary (Series Notes), settings for the user's own Anthropic API key (and, for existing accounts, the remaining page quota), and import/export of the user's local data. It is opened when the user activates a tab.
```

**offscreen**

```text
An offscreen document crops the captured screenshots with canvas and runs the bundled ONNX Runtime Web (WebAssembly/WebGPU) for speech-balloon detection and OCR, and, when the user uses their own API key, calls the Anthropic Messages API with that key. Service workers have no DOM/canvas and cannot run these long-lived tasks, so this work has to happen in an offscreen document.
```

**storage**

```text
Stores small settings in chrome.storage.local: the translation mode (Hosted Translation or the user's own API key), the Page Mode preference (single page or two-page spread), progress through the setup pages, whether the user chose to skip the API key, whether the account menu item is hidden (new installs), the day the notice about the end of Hosted Translation was last shown on a page, and, for each translation mode, whether the user has accepted the in-product data disclosure (with the disclosure version). No personal data is stored in chrome.storage.
```

**unlimitedStorage**

```text
On first use the extension downloads the OCR and text-detection model weights (about 128 MB, or about 472 MB when WebGPU is available) from Hugging Face and keeps them in Cache Storage so they are not downloaded again. It also keeps a local translation cache and glossary per manga series in IndexedDB. These exceed the default storage quota, and evicting the models would force repeated large downloads.
```

### Remote code

選「No, I am not using remote code」。

```text
All JavaScript and WebAssembly, including ONNX Runtime Web, is bundled in the package. The extension downloads ONNX model weights (data files, not code) from Hugging Face at a pinned revision and verifies their SHA-256 hashes.
```

### Data usage

| 類別 | 勾不勾 | 理由 |
|---|---|---|
| Personally identifiable information | 勾 | 內建翻譯的 email：存在 Worker 的 D1（`accounts`）與外掛的 IndexedDB（session），寄驗證碼時交給 Resend |
| Website content | 勾 | 截圖與 OCR 文字；文字會送到 Worker（內建翻譯）或直接送到 Anthropic（自備金鑰） |
| Authentication information | 勾 | 自備金鑰的 Anthropic API key（存在本機，放在 header 送到 Anthropic）；內建翻譯的 session token（存在本機，Worker 只存 hash）與 email 驗證碼 |
| Web history | 勾 | 作品與網址對應（origin＋path）存在本機 |
| Financial and payment information | 不勾 | 卡號、帳單地址在 Paddle 的 checkout 裡輸入，Worker 與外掛都拿不到；Worker 只存 Paddle 的 subscription／customer id 與訂閱狀態 |
| 其他類別 | 不勾 | 沒有收集 |

三項 Limited Use 聲明全部勾。

Privacy policy URL：https://naruhodo.page/privacy/

## Distribution 分頁

| 欄位 | 內容 |
|---|---|
| Visibility | Public |
| Regions | All regions（稅務與受制裁地區由 Paddle 處理） |

## Test instructions

審核員沒有 Claude API Key 也測得到原文、讀音與介面；要測翻譯就需要一組 key。Username／Password 欄位留空。送審前由維護者決定要不要附一組有花費上限的測試 key：這份文件是公開的，key 只貼在 Dashboard，不寫在這裡。測試頁用自己網站的試翻頁（#169），不依賴第三方漫畫網站。

這個欄位最多 500 字，所以只留步驟，按鈕直接寫中文讓審核員照字找。改了 onboarding 的按鈕文字（`src/onboarding/main.tsx`）時這裡要一起改。

```text
Translation needs a Claude API Key (Anthropic). Without one, the extension still shows the original text and readings.
1. The setup page opens on install. Click 開始設定.
2. Paste a key and click 同意並儲存, or click 先不設定，只看原文和讀音.
3. Open https://naruhodo.page/zh-tw/try/
4. Click the toolbar icon (Alt+Shift+M; Mac: ⌥⇧M). With a key, balloons turn into Chinese; the side panel lists original, readings, translation.
5. Gear menu > 設定: API Key, display, data.
```
