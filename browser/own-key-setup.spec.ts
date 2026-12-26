/**
 * 用自己的 API key 開始（#410）：全新安裝 → 說明 → 設定 API Key → 試翻一頁。FakeTranslator 取代 Claude，但要先存 key（requireApiKey）。
 * unit 測不到的：SW 真的打開 onboarding 分頁；onboarding 存的 key、同意與翻譯模式經過 IndexedDB、chrome.storage 與訊息接到 SW，
 * 已啟動的分頁照著翻（或照著不翻）。從哪一步開始在 src/shared/onboarding.test.ts，連線失敗的原因在 src/shared/own-key-setup.test.ts。
 */
import type { Page } from '@playwright/test';
import { PRACTICE_URL } from '../src/ui/links.ts';
import { activateOnMockSite, expect, readStore, test } from './fixtures.ts';
import { finishOnboarding, onboardingPage } from './sign-in.ts';

test.use({ viewport: null, fakeTranslator: true, requireApiKey: true, freshInstall: true });

const FAKE_KEY = 'sk-ant-e2e-not-a-real-key-WXYZ';

const transcriptOf = (panel: Page) =>
  panel.getByRole('list', { name: 'Page' }).getByRole('listitem', { name: '第 1 頁' }).getByRole('list', { name: '逐字稿' });

test('全新安裝：三步都不提帳號與價格；key 不能用時留在原地、輸入的還在；成功後試翻，漫畫用這組 key 翻譯', async ({ context, sw, extensionId, mockSite }) => {
  let onboarding = await onboardingPage(context);
  await expect(onboarding.getByRole('list', { name: '步驟' }).getByRole('listitem')).toHaveText([/說明/, /設定 API Key/, /試翻一頁/]);
  await expect(onboarding.getByText('翻譯需要 Claude API Key')).toBeVisible();
  await expect(onboarding.locator('body')).not.toContainText(/註冊|登入|免費|訂閱|方案/);
  await onboarding.getByRole('button', { name: '開始設定' }).click();
  await expect(onboarding.getByRole('heading', { name: '設定 API Key' })).toBeVisible();
  await expect(onboarding.locator('body')).not.toContainText(/免費|訂閱|方案/);

  // 中途關掉，再打開回到這一步
  await onboarding.close();
  onboarding = await context.newPage();
  await onboarding.goto(`chrome-extension://${extensionId}/onboarding.html`);

  const key = onboarding.getByLabel('Claude API Key');
  await sw.evaluate(() => (globalThis.__connectionError = 'Claude API 401：invalid x-api-key'));
  await key.fill(FAKE_KEY);
  await onboarding.getByRole('button', { name: '同意並儲存' }).click();
  await expect(onboarding.getByRole('alert')).toContainText('這組 key 不能用');
  await expect(key).toHaveValue(FAKE_KEY);
  expect(await readStore(sw, 'apiKeys')).toEqual([]);

  await sw.evaluate(() => (globalThis.__connectionError = undefined));
  await onboarding.getByRole('button', { name: '同意並儲存' }).click();
  await expect(onboarding.getByText('✓ 連線成功，這組 key 可以用。')).toBeVisible();
  await expect(onboarding.getByRole('heading', { name: '翻一頁試試看' })).toBeVisible();

  // 用新分頁打開網站的試翻頁，onboarding 分頁留著。測試不連外：只看分頁要打開的網址
  // （外掛用 chrome.tabs.create 開的分頁攔不到 context.route，載入失敗時 tab.url 仍是要打開的網址）
  await onboarding.getByRole('button', { name: '到試翻頁試試看' }).click();
  const practiceTab = () => sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => (t.pendingUrl ?? t.url) === url)?.id, PRACTICE_URL);
  await expect.poll(practiceTab).toBeDefined();
  await sw.evaluate((id) => chrome.tabs.remove(id), (await practiceTab())!);
  await finishOnboarding(onboarding);

  // 右鍵選單與設定頁也沒有帳號、訂閱的入口
  await expect.poll(() => sw.evaluate(() => globalThis.__actionMenuTitles)).toEqual(['閱讀', '學習', '讀音加上羅馬拼音']);
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await expect(settings.getByRole('radio', { name: '自備金鑰' })).toBeChecked();
  await expect(settings.locator('body')).not.toContainText(/註冊|登入|免費|額度|訂閱|方案|付款/);
  await settings.close();

  // 設定完成：不用再同意一次，啟動後直接翻
  const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  await expect(transcriptOf(panel).getByText('早安！今天好早喔')).toBeVisible();
  await expect(panel.getByRole('region', { name: '資料使用說明' })).toHaveCount(0);
  expect(await sw.evaluate(() => globalThis.__translateCalls)).toBeGreaterThan(0);
});

test('先不設定：漫畫頁照樣有原文和讀音、點圖示不會再打開設定；側邊欄的「設定 API Key」設定好之後，同一頁接著翻', async ({ context, sw, extensionId, mockSite }) => {
  const onboarding = await onboardingPage(context);
  await onboarding.getByRole('button', { name: '開始設定' }).click();
  await onboarding.getByRole('button', { name: '先不設定，只看原文和讀音' }).click();
  await expect(onboarding.getByRole('heading', { name: '先看原文和讀音' })).toBeVisible();
  await finishOnboarding(onboarding);

  const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  const transcript = transcriptOf(panel);
  await expect(transcript.locator('rt').first()).toBeVisible();
  await expect(transcript.getByText('未翻譯').first()).toBeVisible();
  expect(context.pages().filter((p) => p.url().includes('/onboarding.html'))).toHaveLength(0);

  const setup = await onboardingPage(context, () => panel.getByRole('button', { name: '設定 API Key' }).click());
  await setup.getByLabel('Claude API Key').fill(FAKE_KEY);
  await setup.getByRole('button', { name: '同意並儲存' }).click();
  await expect(setup.getByText('✓ 連線成功，這組 key 可以用。')).toBeVisible();
  await expect(setup.getByRole('button', { name: '回到漫畫' })).toBeVisible();
  await expect(transcript.getByText('早安！今天好早喔')).toBeVisible();
});
