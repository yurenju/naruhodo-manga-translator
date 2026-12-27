import { defineConfig } from '@playwright/test';

// 發版前的測試（#431）：原封不動載入要上架的 dist/prod，不重新 build，所以先跑 `npm run build`。
// release.yml 在打包、commit、打 tag 之前跑；本機與雲端用 `npm run smoke:release`。不需要 API key。
export default defineConfig({
  testDir: 'browser/release',
  // 模型先放進 repo 外的快取（browser/model-cache.ts），CI 用 actions/cache 留著
  globalSetup: './browser/global-setup.ts',
  // CI 沒有 GPU：載入模型加上第一頁的 OCR 要十幾秒
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  // 不重試：要重跑才會過的版本，不該直接發出去
  retries: 0,
  reporter: [['list']],
});
