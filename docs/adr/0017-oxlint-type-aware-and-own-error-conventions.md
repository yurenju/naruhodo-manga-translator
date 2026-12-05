# 用 Oxlint 的 type-aware 模式擋沒人接的 Promise，錯誤處理用自己的慣例

除錯時常遇到看不出來源的例外：console 只有一行 `Uncaught (in promise)`，或側邊欄只剩一段錯誤文字、原本的 stack 留在另一個 context。2026-12 盤點（不含測試）有 131 處沒 await 的 `void someAsync()`、46 處 `.catch(() => …)`、8 種把錯誤壓成字串的跨 context 回應，而且沒有任何 linter，新程式碼會一直產生同樣的漏洞（#348）。

## 決定

- **Lint 用 Oxlint 的 `--type-aware` 模式（`oxlint-tsgolint`）。** `npm run lint` 在 CI 的 `check` job 與 release workflow 都跑，有 error 就失敗。設定在 `.oxlintrc.json`：預設的 `correctness` 類別，加上四條錯誤處理規則：`no-floating-promises`、`no-misused-promises`、`only-throw-error`、`use-unknown-in-catch-callback-variable`。範圍是 `src/`、`worker/`、`scripts/`、`browser/`、`site/src/` 的 `.ts`／`.tsx`，測試檔也算（Playwright 測試裡漏寫 `await` 是 flaky 的常見原因）。
- **每個檔案用離它最近的 `tsconfig.json` 判斷型別。** `worker/` 有自己的 tsconfig（Workers 的型別，沒有 DOM 與 chrome），根目錄的不含 `worker/`；tsgolint 會自己找，不必另外設定。
- **`no-floating-promises` 先設 `ignoreVoid: true`。** 舊的 `void` 換成具名的 `detach`／`ignoreFailure` 之後改成 `false`（#354 已改）。
- **`correctness` 在 type-aware 下多出的型別規則，有兩條調過：** `no-misused-spread` 放行字串（`[...text]` 拆成 code point 是刻意的，日文不會被拆壞）；`unbound-method` 關掉（依賴注入的 deps 介面用 method 語法宣告、解構後呼叫，都沒用到 `this`）。其他照預設，個別刻意的寫法用 `oxlint-disable-next-line` 並寫理由。
- **錯誤處理用自己的慣例，不引入 runtime 函式庫。** 慣例寫在 `CODING_STANDARDS.md`，helper 在 `src/shared/errors.ts`。
- **錯誤不回報給 Worker。** 非預期的錯誤只進 `console.error`（`chrome://extensions` 的錯誤頁）與 debug build 的 trace。

## 不採用的做法

- **ESLint＋typescript-eslint。** 這個專案用 TypeScript 7（原生 tsgo），typescript-eslint 8.x 的 peerDependency 是 `typescript <6.1.0`。要用就得另外裝一份 TS 6 給 lint，lint 看到的型別會跟實際編譯的不一致。Oxlint 的 type-aware 模式在 2026-07 已經穩定，用的就是 TS 7 本身。
- **Biome。** `noFloatingPromises` 用自己推論的型別，2.1 版時大約只抓得到 typescript-eslint 能抓到的 85%，漏掉的偏偏是跨檔案的複雜情況。
- **Vite+。** lint 用的也是 Oxlint，但它會用自己的版本換掉專案的 `vite`（Astro 和 `@cloudflare/vitest-plugin` 都依賴它），型別引擎 tsrs 也還在 beta。之後想要 formatter 或「一個指令全部檢查完」時，`.oxlintrc.json` 可以直接搬過去。
- **Rslint。** 還在 0.x。
- **Effect v4。** 錯誤型別化、取消、重試都包辦，但寫法會滲透整個程式碼，跨 context 的訊息仍要自己序列化，外部貢獻者與 agent 的門檻也變高（agent 寫的程式碼容易混進 v3 的 API）。
- **neverthrow 這類 Result 函式庫。** 這個專案真正需要大量串接 Result 的地方很少，一個 `Result<T, E>` 型別加 `ok`／`err` 就夠。
- **把錯誤回報給 Worker。** 那等於讓資料離開讀者的電腦，依 ADR 0015 要先判斷是不是 Material Change，超出這次的範圍。

## 取捨

- **formatter（oxfmt）與風格類規則都不開。** 這次只管錯誤會不會遺失。
- **`.astro` 不 lint。** Oxlint 對 `.astro` 只看 frontmatter 的 script，網站那邊的邏輯都在 `site/src/` 的 `.ts`。
- **lint 比 typecheck 多一步**，本機約幾秒，CI 上跟 `typecheck` 同一個 job。
