import { existsSync } from 'node:fs';
import { chromium, defineConfig } from '@playwright/test';
import { chromiumOverride } from './scripts/installed-chromium.ts';

// 不裝外掛的瀏覽器測試（ADR 0021）：真的 content.js 放進仿真網站，配假的 chrome 物件（browser/page/fixtures.ts）。
// content.js 從 dist/e2e 讀，先跑 `npm run build:e2e`（`npm run test:page` 會自動做）。
export default defineConfig({
  testDir: 'browser/page',
  fullyParallel: true,
  // 一個 worker 只開一個瀏覽器，每題只開分頁，所以本機也能開 2 個；裝外掛的 browser test 每題一整個瀏覽器，本機只開 1 個
  workers: 2,
  // 整組要在本機 15 秒內跑完：一題該不到 1 秒，不給長的 timeout
  timeout: 15_000,
  expect: { timeout: 5_000 },
  // 沒有截圖、OCR、背景程式，不受那些時間影響：不重試，失敗就是紅
  retries: 0,
  use: { launchOptions: { executablePath: chromiumOverride(chromium.executablePath(), existsSync) } },
  reporter: [['list']],
});
