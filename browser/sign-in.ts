/**
 * 在 onboarding 頁（#93）用 email 驗證碼登入內建翻譯的現有帳號：寄送 → 從本機 Worker 假的寄信實作取出驗證碼 → 登入。
 * browser test 與 smoke 共用；每個測試傳不同的 email，Worker 的狀態不會互相影響。
 */
import type { BrowserContext, Page } from '@playwright/test';
import { DEV_ACCOUNT_PATH, DEV_OUTBOX_PATH } from '../src/shared/hosted-api.ts';
import { expect, openSettings } from './fixtures.ts';
import { WORKER_URL } from './worker.ts';

/** 假的寄信實作最後寄給這個 email 的驗證碼。 */
export async function lastCode(email: string): Promise<string> {
  const response = await fetch(`${WORKER_URL}${DEV_OUTBOX_PATH}?email=${encodeURIComponent(email)}`);
  return ((await response.json()) as { code: string }).code;
}

/** 這個 email 的 Account 的 id，還沒有就建立（登入不再建立 Account，#411）。 */
export async function ensureAccount(email: string): Promise<string> {
  const response = await fetch(`${WORKER_URL}${DEV_ACCOUNT_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { accountId: string }).accountId;
}

/** 在停在「同意並登入」的 onboarding 頁寄送驗證碼、輸入、按「登入」。 */
async function enterCode(onboarding: Page, email: string): Promise<void> {
  await ensureAccount(email);
  await onboarding.getByRole('region', { name: '同意並登入' }).getByLabel('Email').fill(email);
  await onboarding.getByRole('button', { name: '同意並寄送驗證碼' }).click();
  const verify = onboarding.getByRole('region', { name: '輸入驗證碼' });
  await expect(verify.getByText(email)).toBeVisible();
  await verify.getByLabel('驗證碼').fill(await lastCode(email));
  await verify.getByRole('button', { name: '登入' }).click();
}

/** onboarding 分頁（SW 安裝時打開，或 side panel 的「登入」「完成設定」打開）；open＝打開它的動作，還沒打開時等它出現。 */
export async function onboardingPage(context: BrowserContext, open?: () => Promise<void>): Promise<Page> {
  const isOnboarding = (page: Page) => page.url().includes('/onboarding.html');
  const opened = context.waitForEvent('page', { predicate: isOnboarding });
  // 分頁早就開著的話沒人 await 它：測試結束、context 關掉時它 reject，不處理會被當成測試失敗（#167 的測試先打 Worker 才遇到）
  opened.catch(() => {});
  await open?.();
  const page = context.pages().find(isOnboarding) ?? (await opened);
  await page.waitForLoadState();
  return page;
}

/**
 * 按了會 window.close() 的按鈕，等分頁關掉。按鈕在 click handler 裡直接 window.close()，Playwright 的 click 收尾前
 * 分頁可能已經關了（CI 上遇過），這個錯誤不算失敗；分頁到底有沒有關，由等 close 事件來判斷。
 */
async function clickAndClose(page: Page, name: string): Promise<void> {
  const closed = page.waitForEvent('close');
  await page
    .getByRole('button', { name })
    .click()
    .catch((error: unknown) => {
      if (!(error instanceof Error && error.message.includes('has been closed'))) throw error;
    });
  await closed;
}

/** 按 onboarding 第 3 步的「完成」，等分頁關掉。 */
export const finishOnboarding = (onboarding: Page): Promise<void> => clickAndClose(onboarding, '完成');

/**
 * side panel 按「登入」（open）→ onboarding 的登入畫面。登入完直接「回到漫畫」，按了關掉分頁。帳號一開始就有免費額度。
 */
export async function signInFromPanel(context: BrowserContext, open: () => Promise<void>, email: string): Promise<void> {
  const onboarding = await onboardingPage(context, open);
  await expect(onboarding.getByRole('list', { name: '步驟' })).toBeHidden();
  await enterCode(onboarding, email);
  await clickAndClose(onboarding, '回到漫畫');
}

/**
 * 內建翻譯的現有讀者登入一個免費帳號，回到 side panel 原本的畫面。已啟動的分頁登入後會直接翻還沒翻譯的頁（扣頁）；
 * 要在翻譯前先調好額度的測試，在 activateOnMockSite 的 beforeActivate 裡登入。
 */
export async function signInOnPanel(panel: Page, context: BrowserContext, email: string): Promise<void> {
  // 沒登入的自備金鑰讀者看不到「內建翻譯」（#410）：現有讀者的模式是更新前就存好的
  await panel.evaluate(() => chrome.storage.local.set({ translationMode: 'hosted' }));
  await openSettings(panel);
  const settings = panel.getByRole('region', { name: '設定' });
  await signInFromPanel(context, () => settings.getByRole('button', { name: '登入' }).click(), email);
  await expect(settings.getByText(email)).toBeVisible();
  await panel.getByRole('button', { name: '返回' }).click();
}
