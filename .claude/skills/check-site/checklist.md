# 檢查清單

每一項都會因網站版面而不同。每部作品都要走完整份清單（「適用時」的項目，該版面沒有就寫「不適用」和原因）。判斷依據：

- **trace**：`node .claude/skills/audit-extension/tools/trace.ts check --since <n>` 逐行列出大部分項目要看的值；細節用 `npm run debug:summary -- --grep <event>` 或 `trace.jsonl` 那一行的完整記錄。事件與欄位定義在 `grep -rn "trace('" src` 的呼叫處。
- **eval**：`npm run debug:eval -- <sw|content|page|panel> -e "<運算式>"`。
- **截圖**：`cdp.ts shot`，每個 Balloon 都用 `x y w h` 放大來看。

「規則」欄寫的是不通過時先去看的地方，不代表問題一定在那裡。

## A. 啟動與停止

| # | 操作 | 通過條件 | 規則 |
| --- | --- | --- | --- |
| A1 | 開啟作品頁，`debug:activate` | trace 依序出現 `activate`、`status`（`active: true`）、`scan`、`candidates`；10 秒內 side panel 顯示 停止 | `src/background/index.ts` |
| A2 | 啟動前先捲動、翻頁，之後才啟動 | 啟動前沒有任何 `ctx: content` 的記錄 | — |
| A3 | 按 side panel 標題列的 停止（`npm run debug:eval -- panel --url tabId=<N> -e "[...document.querySelectorAll('button')].find((b) => b.textContent.includes('停止')).click()"`，`<N>` 是 `debug:activate` 印出的分頁 id；開過不只一個分頁時有好幾個 side panel，不指定會按到別的。`debug:activate` 不會切換開關） | `status`（`active: false`），接著 `content:stop` 的 `overlaysLeft: 0` | `src/content/index.ts` |
| A4 | 停止後翻頁 | 沒有新的 `pageTurn`、`scan`、`capture`；截圖跟沒裝外掛時一樣 | `src/content/page-turn.ts` |
| A5 | 啟動中重新整理分頁，等 10 秒 | 同 origin 會重新注入：出現新的 `capture` 和 `overlay:show`（一般的 debug build 有 `<all_urls>`，不靠 `activeTab`；讀者的權限見 U1） | `src/background/index.ts` |
| A6 | 在網站的首頁或目錄頁（很多縮圖）啟動 | `candidates` 是空的或全部在 `small`／`rejected`；沒有 `translate:request` | `src/content/page-candidates.ts` |
| A7 | 啟動中從作品頁連到別的 origin | `status`（`active: false`） | `src/background/index.ts` |

## B. Page 定位

| # | 操作 | 通過條件 | 規則 |
| --- | --- | --- | --- |
| B1 | 停在一頁不動 | `candidates` 的數量等於截圖上完整可見的 Page 數；`rejected`／`small` 裡每一個應該是 Page 的元素，都要能用 `rect` 和 viewport 解釋為什麼被排除 | `src/content/page-candidates.ts`、`src/content/occlusion.ts` |
| B2 | 同上 | 每張 `crop` 縮圖（`images/`）剛好是一整頁：沒有切到別頁，沒有黑邊或網站 UI，深色或滿版出血的頁沒有被切掉一邊 | `src/offscreen/spread.ts` |
| B3 | 捲到兩頁各露一半的位置停住 | 只露出一半的 Page 不在 `candidates`，或是長頁、欄位規則有接手（`longPage:*`、`column:*`）；不會蓋上只翻了一半的譯文 | `src/content/page-candidates.ts`、`src/shared/long-page.ts` |
| B4 | 適用時：跨頁 | 一個候選切成兩個 `crop`，或是兩個並排的候選，兩頁的 `pageHash` 不同；`job` 的順序是先右頁再左頁；沒有 `spread:unsplittable`。不是跨頁的 Page 沒有 `subRect` | `src/offscreen/spread.ts` |
| B5 | 適用時：跨頁 viewer 的封面或章節首頁（只顯示一頁） | 只切出一個 Page，沒有空白頁 | `src/offscreen/spread.ts` |
| B6 | 適用時：一張圖比畫面還高 | `longPage:identified`，沒有一直停在 `longPage:waiting`；捲動時譯文跟著那一段出現 | `src/shared/long-page.ts` |
| B7 | 適用時：直式捲動、內容在圖與圖之間相連 | `strip:detected`；Lines 照順序翻，沒有在接縫處被切成兩句 | `src/shared/strip.ts`、`src/background/transcribe.ts` |
| B8 | 同上，換成一頁一張圖的直式捲動 | 沒有 `strip:detected`；每張圖各算一個 Page | `src/shared/strip.ts` |

## C. 翻頁

| # | 操作 | 通過條件 | 規則 |
| --- | --- | --- | --- |
| C1 | 用網站本來的方式往後翻 6 頁以上（按鍵、點擊、捲動、網站自己的按鈕各試一種），每頁等到譯文出現 | 每次翻頁都有 `pageTurn`（記下 `reasons`）、`scan`、`capture`、`crop`；每個新 Page 都有 `cache:miss`、`analyze:done`、`translate:done`、`overlay:show` | `src/content/page-turn.ts` |
| C2 | 連續快速翻 3 頁再停下來（間隔要比網站的翻頁動畫長：動畫中的按鍵常被網站忽略。用 `pageTurn` 的次數確認真的翻了 3 頁） | 被跳過的頁在 `job` 裡是 `drop`，或是做完但沒有顯示；停下來的那一頁優先 `start` | `src/background/transcribe.ts` |
| C3 | 往回翻到已經翻過的頁 | `cache:hit`，或是同一個分頁直接認得；沒有新的 `translate:request` | — |
| C4 | Page 還在翻頁動畫或捲動時就截圖（一直捲動或連按） | 允許 `scan:layoutChanged` 重試；停下來之後最後一次 `crop` 跟畫面一致 | `src/background/scan.ts` |
| C5 | 整個過程 | `capture` 的間隔一秒不超過 2 次；沒有 `scan:gaveUp`；`scan:notPainted`、`scan:staleFrame` 只是偶爾出現，之後有重試成功 | `src/background/scan.ts` |

## D. 截圖

| # | 操作 | 通過條件 | 規則 |
| --- | --- | --- | --- |
| D1 | 整個過程 | `capture` 的截圖裡看不到我們的譯文和狀態列；沒有 `scan:frameMarkHidden` | `src/content/capture.ts` |
| D2 | 翻 10 頁以上 | 整理 `capture:finish` 的 `overlayHiddenMs`，寫出平均值和最大值；如果比前一次 report 明顯變長，就標出來 | `src/content/capture.ts` |
| D3 | 網站有浮在頁面上的工具列或廣告 | `capture:prepare` 的 `occluders` 有列出它們；`crop` 縮圖裡沒有它們 | `src/content/occlusion.ts` |

## E. 覆蓋層

| # | 操作 | 通過條件 | 規則 |
| --- | --- | --- | --- |
| E1 | 每個翻好的 Page | `overlay:show` 的 `fits` 沒有 truncated；`skipped` 裡沒有不該跳過的 Balloon | `src/content/overlay-layout.ts` |
| E2 | 看 3 頁以上的放大截圖 | 譯文都落在對應的 Balloon 裡，沒有蓋到別的 Balloon 或圖；同一頁的字級一致，直排、橫排跟原文一樣；跨頁時兩邊的譯文各自留在自己那一頁 | `src/content/overlay.ts` |
| E3 | 改視窗大小（`cdp.ts size`），再進出一次網站自己的縮放或全螢幕 | 譯文跟著移動到新的位置（重新排版或 `overlay:reattach`），回到原本的 Page 時是 `cache:hit` | `src/content/overlay.ts` |
| E4 | 整個過程 | 每一筆 `overlay:detach`／`overlay:reattach`／`overlay:removeLayers` 都有合理的 `reason`；`overlaid:mismatch` 為 0；沒有譯文殘留在已經換掉的頁上（截圖確認） | `src/content/overlay.ts` |
| E5 | `cdp.ts hover` 移到一句譯文上，截圖 | tooltip 出現在那一句旁邊，顏色、字型跟 mock site 上一樣，沒被網站的 CSS 蓋掉；side panel 對應的 Line 有標示（`cdp.ts panel shot`） | `src/content/hover-aid.ts` |

## F. Series 與上下文

| # | 操作 | 通過條件 | 規則 |
| --- | --- | --- | --- |
| F1 | 作品第一次啟動 | `seriesGuess` 的 `status` 是 `work`；side panel 的 Series 卡（`npm run debug:eval -- panel -e "document.body.innerText"`）上的名稱跟頁面標題的作品名一致，沒有混進話數、網站名稱或作者 | `src/background/index.ts` |
| F2 | 同一部作品換下一話（網址不同） | 歸到同一個 Series（Original Title 相同）；`cache:noSeries` 為 0 | `src/background/series-catalog.ts` |
| F3 | 連續翻頁時 | 每個 `translate:request` 的 `input.priorPages` 包含剛才看過的那一頁；跨頁時左頁的 `input.priorPages` 包含右頁 | `src/background/page-translation.ts` |

## G. 整體

| # | 操作 | 通過條件 |
| --- | --- | --- |
| G1 | 整個過程 | `debug:summary` 的 event counts 沒有 `console-error`、`exception`、`analyze:error`、`translate:error`；`seriesGuess:error`、`notes:error` 若有，在 report 寫出行號和錯誤訊息（`trace.ts check` 最後一行會列出這六種） |

## H. 真的點圖示

`debug:activate` 點的是真的圖示，打開的是 Chrome 自己的側邊欄，所以這兩項自己做，不用請使用者。只在第一次檢查一個網站，或是這次修正動到啟動、權限或 side panel 時才做：

| # | 操作 | 通過條件 |
| --- | --- | --- |
| U1 | 用讀者的權限重開：`npm run debug:chrome -- --reader-permissions`，開作品頁，`debug:activate` | 印出「已點外掛圖示，已啟動」；trace 跟 A1 一樣，並且有 `capture` 和 `overlay:show`。做完用不帶選項的 `npm run debug:reload` 換回一般的 debug build |
| U2 | 同一次啟動，看真正的側邊欄：`npm run debug:eval -- panel -e "innerWidth"`，再用 `cdp.ts panel shot` 截圖 | 寬度是側邊欄的寬度（約 360 px，不是獨立視窗的 400 px）；逐字稿的版面正常，沒有切掉或重疊 |

`debug:activate` 印出「不能真的點外掛圖示」時，在 report 寫下原因，這兩項才請使用者重新整理分頁、點一次圖示。需要登入的網站，登入仍然由使用者做。
