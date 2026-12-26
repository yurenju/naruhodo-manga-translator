/**
 * 內建翻譯停止（#412）：現有讀者從通知改用自己的 API key；開著瀏覽器跨過停止日期，不重新安裝、不重新啟動就停止呼叫後端。
 * unit 測不到的：側邊欄、狀態面板與 onboarding 真的打開同一頁；存好的 key 與模式讓 SW 換一條路翻譯、作品與快取還在；
 * 過了停止日期，SW 與側邊欄真的不再對 Worker 送請求。日期、一天一次、文案的規則在 hosted-stop.test.ts、
 * hosted-stop-reminder.test.ts、page-status.test.ts。時間由測試給（fixtures.ts 的 hostedNow）。
 */
import type { Page, Worker } from '@playwright/test';
import { activateOnMockSite, AFTER_STOP, expect, readStore, test } from './fixtures.ts';
import { onboardingPage, signInOnPanel } from './sign-in.ts';
import { WORKER_URL } from './worker.ts';

test.use({ viewport: null, fakeTranslator: true, requireApiKey: true, statusTiming: { reminderMs: 60_000 } });

const FAKE_KEY = 'sk-ant-e2e-not-a-real-key-WXYZ';

const freshEmail = (workerIndex: number) => `stop-${workerIndex}-${Date.now()}@example.com`;

const transcriptOf = (panel: Page) =>
  panel.getByRole('list', { name: 'Page' }).getByRole('listitem', { name: '第 1 頁' }).getByRole('list', { name: '逐字稿' });

const setUpUrl = (extensionId: string, tabId: number) => `chrome-extension://${extensionId}/onboarding.html?step=ownKey&from=${tabId}`;

/** 記下 SW 與這一頁之後對 Worker 送的請求。 */
async function recordBackendCalls(sw: Worker, panel: Page): Promise<() => Promise<string[]>> {
  const fromPanel: string[] = [];
  panel.on('request', (request) => request.url().startsWith(WORKER_URL) && fromPanel.push(request.url()));
  await sw.evaluate(() => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    Object.assign(globalThis, { __fetched: urls });
    globalThis.fetch = (input, init) => {
      urls.push(input instanceof Request ? input.url : String(input));
      return original(input, init);
    };
  });
  return async () => {
    const fromSw = await sw.evaluate(() => (globalThis as unknown as { __fetched: string[] }).__fetched);
    return [...fromPanel, ...fromSw.filter((url) => url.startsWith(WORKER_URL))];
  };
}

test('停止之前：照常翻譯，側邊欄與狀態面板都有通知、打開同一頁；設定好 key 之後通知消失，下一頁用自己的 key，作品與快取都還在', async ({
  context,
  sw,
  extensionId,
  mockSite,
}, testInfo) => {
  const email = freshEmail(testInfo.workerIndex);
  const { page, panel, tabId } = await activateOnMockSite({
    context,
    sw,
    extensionId,
    mockSite,
    url: mockSite.canvasSitePagedUrl,
    beforeActivate: (panel) => signInOnPanel(panel, context, email),
  });
  await expect(transcriptOf(panel).getByText('早安！今天好早喔')).toBeVisible();
  const notice = panel.getByRole('group', { name: '內建翻譯即將停止' });
  await expect(notice).toContainText('未來僅支援自備 API Key');

  const status = page.locator('[data-naruhodo-status]');
  await expect(status.getByText('免費試用與訂閱即將停止')).toBeVisible();
  const fromStatus = await onboardingPage(context, () => status.getByRole('button', { name: '設定' }).click());
  await expect.poll(() => fromStatus.url()).toBe(setUpUrl(extensionId, tabId));
  await expect(fromStatus.getByRole('heading', { name: '改用自備 API Key' })).toBeVisible();
  // 之後再說：回到漫畫，通知還在
  const closed = fromStatus.waitForEvent('close');
  await fromStatus.getByRole('button', { name: '之後再說' }).click({ noWaitAfter: true }).catch(() => undefined);
  await closed;
  await expect(notice).toBeVisible();

  const series = await readStore<{ id: string }>(sw, 'series');
  const cached = await readStore(sw, 'pageTranslations');
  expect(cached.length).toBeGreaterThan(0);

  const setup = await onboardingPage(context, () => notice.getByRole('button', { name: '設定 API Key' }).click());
  await expect.poll(() => setup.url()).toBe(setUpUrl(extensionId, tabId));
  await setup.getByLabel('Claude API Key').fill(FAKE_KEY);
  await setup.getByRole('button', { name: '同意並儲存' }).click();
  await expect(setup.getByText('✓ 連線成功，這組 key 可以用。')).toBeVisible();
  await expect(notice).toHaveCount(0);
  await setup.close();

  expect((await readStore<{ id: string }>(sw, 'series')).map(({ id }) => id)).toEqual(series.map(({ id }) => id));
  expect(await readStore(sw, 'pageTranslations')).toEqual(cached);
  expect(await sw.evaluate(() => globalThis.__translateCalls)).toBe(0);
  await page.bringToFront();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => sw.evaluate(() => globalThis.__translateCalls)).toBeGreaterThan(0);
});

test('開著瀏覽器跨過停止日期：不再呼叫後端，新的頁只有原文與讀音；以前存過的 key 要確認才開始用', async ({ context, sw, extensionId, mockSite }, testInfo) => {
  const email = freshEmail(testInfo.workerIndex);
  const { page, panel } = await activateOnMockSite({
    context,
    sw,
    extensionId,
    mockSite,
    url: mockSite.canvasSitePagedUrl,
    beforeActivate: async (panel) => {
      await signInOnPanel(panel, context, email);
      await panel.evaluate(
        (key) =>
          new Promise<void>((resolve, reject) => {
            const open = indexedDB.open('naruhodo');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const tx = open.result.transaction('apiKeys', 'readwrite');
              tx.objectStore('apiKeys').put(key, 'anthropic');
              tx.oncomplete = () => resolve();
            };
          }),
        FAKE_KEY,
      );
    },
  });
  await expect(transcriptOf(panel).getByText('早安！今天好早喔')).toBeVisible();

  await sw.evaluate((now) => void (globalThis.__hostedNow = now), AFTER_STOP);
  await panel.evaluate((now) => void (globalThis.__hostedNow = now), AFTER_STOP);
  const backendCalls = await recordBackendCalls(sw, panel);
  const stopped = panel.getByRole('group', { name: '內建翻譯已停止' });
  await expect(stopped).toContainText('目前只顯示原文與讀音');

  await page.bringToFront();
  await page.keyboard.press('ArrowLeft');
  const transcript = transcriptOf(panel);
  await expect(transcript.getByText('未翻譯').first()).toBeVisible();
  await expect(transcript.locator('rt').first()).toBeVisible();
  await expect(page.locator('[data-naruhodo-status]').getByText(/這 \d+ 頁沒有翻，請設定 API Key/)).toBeVisible();
  expect(await sw.evaluate(() => globalThis.__translateCalls)).toBe(0);
  expect(await backendCalls()).toEqual([]);

  // 確認使用以前存過的 key：欄位留空，按一次就好
  const setup = await onboardingPage(context, () => stopped.getByRole('button', { name: '設定 API Key' }).click());
  await expect(setup.getByText(/末四碼 WXYZ/)).toBeVisible();
  await setup.getByRole('button', { name: '同意並儲存' }).click();
  await expect(setup.getByText('✓ 連線成功，這組 key 可以用。')).toBeVisible();
  await expect(stopped).toHaveCount(0);
  await expect.poll(() => sw.evaluate(() => globalThis.__translateCalls)).toBeGreaterThan(0);
  expect(await backendCalls()).toEqual([]);
});
