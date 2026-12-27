import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';
import type { TestOptions } from './browser/fixtures.ts';
import { chromiumOverride } from './scripts/installed-chromium.ts';

// browser test（ADR 0007）：真的瀏覽器與外掛，OCR 用 FakeEngine、LLM 用 FakeTranslator，不下載模型。
// 外掛從 dist/e2e 載入，先跑 `npm run build:e2e`（`npm run test:browser` 會自動做）。
// 標 @e2e 的測試在這裡也跑（用 FakeEngine），playwright.e2e.config.ts 再用真的 OCR 跑一次；只對真模型有意義的會自己 skip。
// 發版前測 dist/prod 的在 playwright.release.config.ts；呼叫真的 API 的在 playwright.smoke.config.ts；碰真的 Paddle sandbox 的在 playwright.smoke-paddle.config.ts。
export default defineConfig<TestOptions>({
  testDir: 'browser',
  // 不裝外掛的在 playwright.page.config.ts；錄 FakeEngine 重播結果的在 playwright.record.config.ts
  testIgnore: ['page/**', 'release/**', 'smoke/**', 'smoke-paddle/**', 'record-ocr.spec.ts', 'record-practice-spread.spec.ts'],
  // Hosted Translation 的本機 Worker（wrangler dev，約 2 秒）；e2e build 連它
  globalSetup: './browser/worker-setup.ts',
  // 每個 test 各自開 Chromium context 與 mock site，同一個檔案的測試也能分到不同 worker
  fullyParallel: true,
  // 本機固定 1 個：每個測試都是一整個 Chromium，開 4 個時每個測試從約 10 秒變 20 秒、總時間差不多，
  // 而且每輪都有幾個不同的測試逾時；好幾個 worktree 同時跑時也只多幾個瀏覽器。CI 的機器小，照 Playwright 預設。
  workers: process.env.CI ? undefined : 1,
  // FakeEngine 幾乎不花時間：測試不設更長的 timeout，失敗時很快就紅；真 OCR 的放寬在 playwright.e2e.config.ts
  timeout: 30_000,
  // 好幾個瀏覽器同時跑時，啟動到第一次覆蓋偶爾超過 expect 預設的 5 秒
  expect: { timeout: 10_000 },
  // CI 不重試：FakeEngine 是確定性的，CI 上重跑才過代表程式本身有 race condition，要直接紅，CI 是抓 race 的地方。
  // 本機重試一次：本機的失敗大多是同一台機器上別的 worktree 搶 CPU（#347），重跑才過的要寫在 PR 說明（ADR 0016）。
  retries: process.env.CI ? 0 : 1,
  // launchOptions：不載入外掛的測試（網站）直接用 Playwright 的 page，不經過 fixtures.ts
  use: { fakeOcr: true, launchOptions: { executablePath: chromiumOverride(chromium.executablePath(), existsSync) } },
  // CI 多寫一份 JSON：失敗時跟 test-results/ 一起上傳，`npm run ci:browser` 從它列出失敗的測試
  reporter: process.env.CI ? [['list'], ['json', { outputFile: 'playwright-report/report.json' }]] : [['list']],
});
