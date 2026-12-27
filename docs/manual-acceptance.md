# 真實網站手動驗收清單（#40）

會因網站版面而不同的項目（啟動與停止、Page 定位、Spread、翻頁、截圖、覆蓋層、重掛、Series 猜測）改由 `/check-site` 檢查（`.claude/skills/check-site/checklist.md`），由 agent 自己操作、用 trace 判斷。這裡只留下跟網站無關、但需要在真實網站上走一次的項目：快取、Series 預選、Series Notes。用語見 `GLOSSARY.md`，spec 見 #27 第 9、12 節。

## 分工

- **使用者**：開 `npm run debug:chrome` 錄 trace，照下面每一項操作，把「使用者回報」的項目記下來（通過／不通過＋一句話）。做完通知 Claude，並告訴它各段落大約是哪個時間做的。
- **Claude**：從錄到的 session（`<data>/debug/<session>/trace.jsonl`，`<data>` 是 `scripts/debug-provision.ts` 的 `dataDir()`）與 `npm run debug:eval` 核對標「trace」或「eval」的項目。讀法見 `docs/agents/real-site-debugging.md`。

每一項的「判斷」欄標註來源：

- **trace**：`npm run debug:summary -- --grep <event>` 或 trace.jsonl 的整行記錄。事件名稱與欄位都在 `grep -rn "trace('" src` 的呼叫處。
- **eval**：`npm run debug:eval -- <sw|content|page> -e "<expression>"`。外掛的 IndexedDB（`naruhodo`，store 名見 `src/shared/db.ts`）從 `sw` 讀。
- **使用者回報**：只能用肉眼判斷的項目。

## 準備

1. Terminal panel 開 `npm run debug:chrome`（第一次要在那個 Chrome 載入 `<data>/extension`、在 side panel 設 API key、登入網站）。
2. 每個網站開始前：重新整理漫畫 tab。中途用 `npm run debug:reload` 改過 code，就要重新整理 tab 再點一次圖示。
3. 準備兩部作品各一話：canvas 網站一話（直向捲動或翻頁皆可）、電子書閱讀器一本有跨頁的書（試閱本即可）。各自都要能讀到至少 6 個 Page。
4. 第一次驗收建議清空舊資料（side panel 的快取／Notes），讓「第一次翻譯 → 快取命中」的對照乾淨。要保留就先匯出備份。

**不保存、不 commit 任何真實頁面的截圖或內容。** 截圖只留在 `<data>` 的 session 資料夾，驗收結束、問題都處理完後刪掉。回報給 Claude 的截圖也不要放進 repo。

## 清單

以下 A–D 兩個網站都要走；開頭標「電子書閱讀器：」或「canvas 網站：」的項目只在那個網站走。

### A. 快取

| # | 使用者操作 | 判斷 |
|---|---|---|
| A1 | 往後翻幾頁再往回翻 | trace：回到已翻過的 Page 是 `cache:hit`（或同一個 tab 內直接認得、沒有新的 `analyze`），沒有新的 `translate:request` |
| A2 | 重新整理 tab、回到同一頁（不必再點圖示） | trace：`cache:hit`，`cachedHash` 與這次 `pageHash` 接近（同一頁）。使用者回報：狀態列顯示「快取」 |
| A3 | 電子書閱讀器：同一跨頁，換 3 種視窗大小（橫長、更寬、直式單頁），每次停到譯文出現 | trace：每種大小切出的 Page 都 `cache:hit`；`crop` 的 `pageHash` 跟第一次相近（#35 量測：同頁距離 ≤ 4，不同頁 ≥ 98） |
| A4 | 同上 | **使用者回報**：換視窗大小後覆蓋層位置仍對（快取的座標是相對 Page 的比例） |
| A5 | canvas 網站：換視窗大小 | trace：`cache:hit`（canvas 固定大小時距離應該是 0） |
| A6 | 全程 | trace：沒有 `cache:noSeries`（有就代表那次啟動沒有 Series） |

### B. Series 預選

| # | 使用者操作 | 判斷 |
|---|---|---|
| B1 | 新作品第一次啟動 | trace：`series:forUrl` 是 `preselected: false`（新建 Provisional Series），`activate` 與之後 `cache:*` 的 `seriesId` 就是它 |
| B2 | side panel 把它命名（或選既有的 Series） | trace：`panel:renameSeries`（或 `panel:selectSeries`／`panel:createSeries`）之後有 `series:remember`，`pattern` 是這個網址的 origin＋path、`seriesId` 是該 Series |
| B3 | 關掉這個 tab，開新 tab 到同一話的網址，點圖示（同一個 tab 重新整理會沿用原本的 Series，測不到預選） | trace：`series:forUrl` 是 `preselected: true`、`seriesId` 是 B2 的 Series（預選成功）。使用者回報：side panel 已選好那個 Series |
| B4 | 同一作品下一話（不同網址）啟動 | 記錄結果即可：網址模式只認 origin＋path，下一話不同 path 時會是新的 Provisional Series，要在 side panel 選或合併 |
| B5 | 把 B4 的 Provisional Series 合併進 B2 的 Series | trace：`series:merge`（`sourceId`＝Provisional Series、`targetId`＝B2 的 Series，帶搬過去的快取／Notes 筆數）與 `panel:mergeSeries`（`from`→`seriesId`）；沒有 `series:merge` 就是沒合併（來源不是 Provisional Series） |

### C. Series Notes

| # | 使用者操作 | 判斷 |
|---|---|---|
| C1 | 翻 6 頁以上有角色名的頁面 | trace：`translate:request` 的 `input.seriesNotes` 隨頁數累積、`input.priorPages` 帶前面看過的頁；背景整理 Notes 的 `notes:response` 的 `output.notes_changes` 有新增條目 |
| C2 | 同上 | trace：`notes:apply` 的 `added` 是實際採用的新條目；`rejected` 是原文不在那頁任何 Balloon（`analyze` 的 `balloons[].原文`）而沒採用的 |
| C3 | 跨頁的兩頁 | trace：同一個 Spread 的兩頁 `notes:request` 帶的 `seriesNotes` 相同（同一份快照）；左頁的 `notes:apply` 對右頁剛新增的條目給不同譯名時出現在 `dropped`，不出現在 `suggestions` |
| C4 | 在 side panel 修改一個條目的譯文 | trace：`panel:editNote`（`原文`、`fields`；改過的條目一律 locked）。使用者回報：條目顯示 🔒 |
| C5 | 繼續翻到用到那個條目的頁 | trace：之後的 `translate:request` 帶的是改過的譯文；那頁的 `notes:apply` 裡這個原文不在 `added`／`filled`，LLM 想改的話只出現在 `suggestions` |
| C6 | 有建議修改時，在 side panel 接受一個、忽略一個 | trace：`panel:acceptSuggestion`、`panel:ignoreSuggestion` 各一筆（`原文`、`建議譯文`）。使用者回報：兩個建議都從 side panel 消失 |
| C7 | C4 改過之後，回到之前用過那個條目的已翻譯頁 | trace：翻回來的頁 `cache:hit` 帶 `stale: "notes"`（還在畫面上的頁則是 `stale:changed`）；按「重新翻譯」之前沒有新的 `translate:request`。使用者回報：該頁提示過時 |
| C8 | 匯出 | trace：`panel:export` 的 `format` 是 `naruhodo-backup`、`counts` 有五個陣列的筆數、`hasApiKeyPrefix: false`（檔案內容找不到 key 的前綴 `sk-ant-`） |
| C9 | 改一個條目後匯入 C8 的檔案 | trace：`panel:import` 是 `ok: true`、`notesSeriesIds` 有這部 Series。eval：衝突的譯文變成建議修改（來源 `imported`）。使用者回報：side panel 顯示建議 |

匯出檔含真實頁面的原文與譯文，跟截圖一樣不要放進 repo，驗收完刪掉。

### D. 結尾

| # | 使用者操作 | 判斷 |
|---|---|---|
| D1 | 全程 | trace：`npm run debug:summary` 的 event counts 沒有 `console-error`、`exception` |
| D2 | — | 發現的問題：小的直接修，大的另開 ticket，記在 #40 |

## 結果記錄

使用者每個網站填一份，貼回給 Claude：

```
網站：canvas 網站 / 電子書閱讀器
session：<YYYYMMDD-HHmmss>
時間段：A 約 hh:mm、B 約 hh:mm、……
使用者回報：
- A2：
- A4：
- B3：
- C4：
- C6：
- C7：
- C9：
其他觀察：
```
