/**
 * 第 4 層（spec #27 第 12 節）：在外掛裡呼叫真的 Claude API（`npm run smoke`）。本地一律經 AI Gateway（ADR 0019）：
 * e2e build 在 build 時帶上 gateway 的 endpoint，本機 Worker 拿到同一個 gateway。正式 build 直接打 api.anthropic.com 的 CORS 因此不在這裡測
 * （ADR 0019 寫明這個缺口）。
 * - e2e build：仿 canvas 網站的 p01 經過本機 OCR 後送給 Haiku 5.5，逐字稿出現譯文，Page 的翻譯狀態顯示模型・秒數・費用，
 *   底部的狀態列不再留著辨識模型的下載進度（#365）。
 *   自備 API key 經 gateway 打 Anthropic 一次；內建翻譯經過本機 Worker（wrangler dev --env dev，同一把 key 放在它的 env）一次（#90），
 *   Worker 經本機轉送器打 gateway（workerd 不走 proxy，src/testing/gateway-forwarder.ts），
 *   先用 email 驗證碼登入（env.dev 的寄信是假的實作，#91）。內建翻譯的翻譯狀態不顯示模型與費用（#92），只有秒數。
 * key 與 gateway 設定由 `npm run smoke` 經過 op run 從 1Password 放進環境（#175；Docker Sandbox 則已經在環境裡）；直接跑這個檔、沒有 key 時跳過並印出「已跳過」。
 * key 只在這個測試程序與它啟動的 Worker 裡，不印出、不寫進檔案。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import type { TranslationMode } from '../../src/shared/translation-mode.ts';
import { localWorkerGateway } from '../../src/testing/gateway-forwarder.ts';
import { anthropicEndpoint, gatewayProblem, readTestApiKey, TEST_API_KEY_ENV } from '../../src/testing/test-api-key.ts';
import { activateOnMockSite, expect, modelProgress, openSettings, selectTranslationMode, statusLines, test } from '../fixtures.ts';
import { signInFromPanel } from '../sign-in.ts';
import { startWorker } from '../worker.ts';

const apiKey = readTestApiKey();
if (!apiKey) console.log(`已跳過：沒有 ${TEST_API_KEY_ENV}（用 npm run smoke 跑）`);
test.skip(!apiKey, '沒有測試用 API key');
// 有 key 卻沒設好 gateway，或 dist/e2e 是沒帶 gateway 的 build（例如之前跑過 test:browser）：報錯，不默默直接打 api.anthropic.com
if (apiKey) {
  const gateway = gatewayProblem(process.env);
  if (gateway) throw new Error(gateway);
  const offscreen = readFileSync(fileURLToPath(new URL('../../dist/e2e/offscreen.js', import.meta.url)), 'utf8');
  if (!offscreen.includes(anthropicEndpoint(process.env).url)) throw new Error('dist/e2e 不是帶著 AI Gateway build 的：在同樣的環境裡重跑 npm run build:e2e（npm run smoke 會自動做）');
}

async function saveKey(panel: Page): Promise<void> {
  await openSettings(panel);
  const settings = panel.getByRole('region', { name: '設定' });
  await settings.getByLabel('Claude API key').fill(apiKey!);
  await settings.getByRole('button', { name: '儲存' }).click();
  await expect(settings).toContainText('末四碼');
  await panel.getByRole('button', { name: '返回' }).click();
}

test.describe('e2e build', () => {
  test.use({ viewport: null });

  test('仿 canvas 網站的 p01：本機 OCR → Haiku 5.5，逐字稿出現譯文與狀態列', async ({ context, sw, extensionId, mockSite }) => {
    const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite, beforeActivate: saveKey });
    await acceptConsent(panel);

    await expectTranslatedP01(panel, 'ownKey');
  });

  test('Hosted Translation：本機 OCR → 本機 Worker（wrangler dev --env dev）→ Haiku 5.5', async ({ context, sw, extensionId, mockSite }) => {
    // key 只放在 wrangler 子行程的 env，不寫進檔案、不放在命令列參數裡
    const gateway = await localWorkerGateway(process.env);
    let stopWorker: () => Promise<void>;
    try {
      stopWorker = await startWorker({ env: 'dev', secrets: { CLAUDE_API_KEY: apiKey!, ...gateway.secrets } });
    } catch (error) {
      await gateway.close();
      throw error;
    }
    try {
      const { panel } = await activateOnMockSite({
        context,
        sw,
        extensionId,
        mockSite,
        async beforeActivate(panel) {
          await openSettings(panel);
          const settings = panel.getByRole('region', { name: '設定' });
          await selectTranslationMode(panel, '內建翻譯');
          // 在 onboarding 登入時就取得資料使用同意，不另外按說明卡
          await signInFromPanel(context, () => settings.getByRole('button', { name: '登入' }).click(), `smoke-${Date.now()}@example.com`);
          await panel.getByRole('button', { name: '返回' }).click();
        },
      });

      await expectTranslatedP01(panel, 'hosted');
    } finally {
      await stopWorker();
      await gateway.close();
    }
  });
});

/** 同意之後才會送出文字。真的 OCR 這時還在跑，OCR 做完就會直接翻。 */
async function acceptConsent(panel: Page): Promise<void> {
  await panel.getByRole('region', { name: '資料使用說明' }).getByRole('button', { name: '同意並啟用翻譯' }).click();
}

/**
 * 第 1 頁的翻譯狀態顯示秒數（自備金鑰另外有模型與費用，內建翻譯沒有），p01 的逐字稿出現譯文；
 * 底部的狀態列沒有辨識模型的進度（模型 ready 之後不該還停在下載中，#365）。
 */
async function expectTranslatedP01(panel: Page, mode: TranslationMode): Promise<void> {
  const first = panel.getByRole('list', { name: 'Page' }).getByRole('listitem', { name: '第 1 頁' });
  const status = statusLines(first);
  // 翻譯失敗時這頁沒有翻譯狀態、改成 alert：一出現就停下並帶出原因，不白等到逾時
  const failure = first.getByRole('alert');
  await expect(status.or(failure)).toBeVisible({ timeout: 100_000 });
  if (await failure.isVisible()) throw new Error(`第 1 頁翻譯失敗：${await failure.innerText()}`);
  await expect(status).toContainText('已翻譯');
  const text = await status.innerText();
  console.log('翻譯狀態', text);
  expect(text).toMatch(/\d+\.\d 秒/);
  if (mode === 'ownKey') {
    expect(text).toContain('claude-haiku-5-5');
    expect(text).toMatch(/\$0\.\d+/);
  } else {
    expect(text).not.toContain('claude-');
    expect(text).not.toContain('$');
  }
  const lines = await first.getByRole('list', { name: '逐字稿' }).getByRole('listitem').allInnerTexts();
  console.log('p01 逐字稿\n' + lines.map((l) => l.replace(/\n/g, ' / ')).join('\n'));
  await expect(first.locator('[lang="zh-Hant"]').first()).toBeVisible();
  await expect(panel.getByText('翻譯失敗')).toHaveCount(0);
  await expect(modelProgress(panel)).toHaveCount(0);
}
