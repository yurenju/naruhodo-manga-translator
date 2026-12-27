/**
 * 用讀者的權限啟動（#428）：外掛沒有 <all_urls>，真的點圖示，靠 Chrome 給的 activeTab 截圖與注入，打開真正的側邊欄。
 * 其他 browser test 有 <all_urls>、用 test:activate 啟動，權限不夠、使用者手勢斷掉這類問題只有這裡看得到。
 */
import type { Worker } from '@playwright/test';
import { expect, openMockSite, test } from './fixtures.ts';
import { shownTranslations } from './overlay-helpers.ts';
import { realClick } from './real-click.ts';

test.use({ viewport: null, fakeTranslator: true, readerPermissions: true });

/** 外掛現在能不能截目前的分頁。 */
const canCapture = (sw: Worker): Promise<boolean> =>
  sw.evaluate(() => chrome.tabs.captureVisibleTab({ format: 'png' }).then(() => true, () => false));

test('點圖示前不能截圖；點了開始翻譯、打開真正的側邊欄；再點一次停止', async ({ context, sw, extensionId, mockSite }) => {
  const page = await openMockSite(context, mockSite);
  await page.bringToFront();
  const icon = await realClick(context, extensionId);
  expect(await canCapture(sw)).toBe(false);
  expect(await icon.panelText()).toBeUndefined();

  await icon.click(page);

  await expect(shownTranslations(page).first()).toBeVisible();
  await expect.poll(() => icon.panelText()).toContain('早安！今天好早喔');

  await icon.click(page);

  await expect(shownTranslations(page)).toHaveCount(0);
  await expect(page.locator('[data-naruhodo-overlay]')).toHaveCount(0);
  await expect.poll(() => icon.panelText()).toBeUndefined();
  // 停止之後翻頁、點擊都不再觸發：等一段時間確認譯文沒有回來
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(1_000);
  await expect(page.locator('[data-naruhodo-overlay]')).toHaveCount(0);
});

test('啟動中重新整理：不用再點，譯文自己回來；換到別的網站就停止', async ({ context, sw, extensionId, mockSite }) => {
  const page = await openMockSite(context, mockSite);
  await page.bringToFront();
  const icon = await realClick(context, extensionId);
  await icon.click(page);
  await expect(shownTranslations(page).first()).toBeVisible();

  await page.reload();
  await expect(shownTranslations(page).first()).toBeVisible();

  // 換成別的 origin：Chrome 收回 activeTab，側邊欄也關掉
  await page.goto(mockSite.canvasSiteUrl.replace('127.0.0.1', 'localhost'));
  await page.locator('body[data-ready="true"]').waitFor();
  await expect.poll(() => icon.panelText()).toBeUndefined();
  await page.waitForTimeout(1_000);
  await expect(page.locator('[data-naruhodo-overlay]')).toHaveCount(0);
  expect(await canCapture(sw)).toBe(false);
});
