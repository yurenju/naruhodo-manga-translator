# 不裝外掛的瀏覽器測試只測 content script

譯文怎麼畫、tooltip 怎麼動、狀態面板蓋在哪裡，只由 content script 和網頁決定。這些測試把真的 `content.js` 放進仿真網站，配一個假的 `chrome` 物件，不裝外掛（`browser/page/`，`npm run test:page`）。假的 `chrome` 只傳訊息和存設定，content script 用到其他 API 時測試會失敗。

原因是開發者主要是 AI agent，需要在本機很快知道對錯。裝外掛的 browser test 一題約 5 秒，主要在 CI 上跑（[ADR 0016](0016-browser-tests-run-on-ci-local-only-for-debugging.md)）；不裝外掛時一題不到 1 秒。

不採用的做法：在一般網頁裡模擬整個外掛（背景程式、OCR、側邊欄一起跑）。那樣要假造權限、截圖、背景程式的生命週期和側邊欄，而這些正是最容易壞的地方，測過了也不代表真的能用。這些改用 Chrome 的除錯指令真的點圖示來測。

代價：多一層測試要維護，而且假的 `chrome` 可能跟真的不同。所以每個功能仍有一題在真外掛裡跑，會用到權限、截圖或側邊欄的測試不放這一層。
