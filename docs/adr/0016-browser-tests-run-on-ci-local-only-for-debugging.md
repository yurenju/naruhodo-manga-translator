# browser test 以 CI 為主，本機只用來除錯

同一台機器上兩個 session 同時開發時，本機的 browser test 常常因為對方而失敗：大多是 `waitForOverlay` 等 10 秒等不到覆蓋層，每輪壞的題目都不一樣。CI 上很少出這種問題。每個 browser test 都是一整個 Chromium 加外掛，兩個 worktree 一起跑就是兩倍的瀏覽器搶同一顆 CPU。

用 `ebook-reader.spec.ts` 加 `overlay.spec.ts`（14 題）量過（#347，Windows 11、16 執行緒）：機器閒置時 1 個 worker 100 秒全過、4 個 worker 41 秒全過；開 12 條空迴圈（約 78% CPU）模擬另一個 session，4 個 worker 70 秒左右，最慢一題 25 秒。同樣的負載在 wslc container 裡跑，3 題失敗。CI 的 browser job 切 4 份，每份約 2 分鐘（含 `npm ci`、裝 Chromium、build），整輪比本機 1 個 worker 跑兩個 spec 還快。

## 決定

- **改完跑 unit，browser test 交給 CI：`npm run ci:browser`。** 它 push 目前的分支，用 `workflow_dispatch` 只觸發 CI 的 browser job，等跑完印出每份 shard 的結果；失敗時下載 artifact，印出失敗的測試、錯誤訊息與 Playwright 的 `error-context.md`（失敗當下的頁面快照）。
- **本機只在兩種情況跑 browser test：** 正在寫或改某個 browser test，或重現 CI 回報的失敗。e2e（真 OCR）照舊在本機跑。
- **本機 `retries: 1`、CI `retries: 0`。** 本機的失敗多半是負載，重試一次省掉大部分白跑；CI 仍然是抓 race 的地方，重跑才過就是紅。本機重跑才過（flaky）的測試寫在 PR 說明。
- **部署 job 只在 push 到 main 時跑**，手動觸發不會部署。

## 取捨

- **回饋變慢一點。** 本機跑一個 spec 約 1～2 分鐘，CI 一輪約 3～4 分鐘（含排隊）。換到的是：不管同時開幾個 session，結果都不受同機負載影響，而且一次跑完全部，不必挑「相關的 spec」。
- **要 push 才能測。** 還沒 commit 的改動不會被測到；分支會出現在 GitHub 上（本來開 PR 時就會）。

## 不採用的做法

- **跨 worktree 的鎖或排隊。** 之前做過（`scripts/test-lock.ts`，b44525b 拿掉）：中斷的測試留下沒釋放的鎖，別的 session 拿錯鎖白等。
- **把 browser test 搬進 container。** 閒置時 container 快約 20%，但上面的負載下一樣會壞（3 題失敗），它隔離的是檔案與行程，不是 CPU。container 的其他好處留在 #245。
- **只靠降低本機平行數。** 本機已經固定 1 個 worker；另一個 session 的負載不受這邊的設定控制。

產品本身也有一半責任：機器慢時，掃描會走進「放棄後不再重試」的路（#347 工作 B），測試只是撞見它。那部分在程式裡修，不靠測試的設定。
