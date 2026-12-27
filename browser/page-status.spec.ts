/**
 * 視窗右上角的全站狀態（#185）：沒開側邊欄的讀者也看得到翻譯中。這裡測 SW 真的把狀態送到 content script、
 * 命中快取時不先閃處理中。面板蓋在網站元素上面、不推動版面在 browser/page/page-status.spec.ts（不裝外掛）；
 * 顯示什麼文字、什麼時候算出問題在 src/shared/page-status.test.ts；什麼時候出現、停多久在 src/content/status-timing.test.ts。
 * 額度用完、補同意的紅色那列在 hosted-translation.spec.ts。
 *
 * 面板的文字不在畫面上等：每個頁面一載入就記下面板出現過的每一種標題（statusTexts），事後再檢查。
 * 摘要只停 SETTLED_MS 就收起，機器忙時「等它出現」會跟這段時間賽跑（#347）。
 */
import type { Page } from '@playwright/test';
import { activateOnMockSite, expect, test } from './fixtures.ts';

test.use({ viewport: null, fakeTranslator: true });

const status = (page: Page) => page.locator('[data-naruhodo-status]');

declare global {
  interface Window {
    __statusTexts?: string[];
  }
}

// 每個頁面（含重新整理後）一開始就記；面板畫在 shadow DOM 裡，MutationObserver 看不到，所以一直讀
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    const seen: string[] = (window.__statusTexts = []);
    setInterval(() => {
      const text = document.querySelector('[data-naruhodo-status]')?.shadowRoot?.querySelector('.head')?.textContent;
      if (text && seen.at(-1) !== text) seen.push(text);
    }, 10);
  });
});

const statusTexts = (page: Page) => page.evaluate(() => window.__statusTexts ?? []);

test.describe(() => {
  // OCR 慢一點，處理中的狀態才會出現
  test.use({ fakeOcrDelayMs: 1500 });

  test('翻譯途中說「處理中」，翻完說翻譯完成、再收起', async ({ context, sw, extensionId, mockSite }) => {
    const { page } = await activateOnMockSite({ context, sw, extensionId, mockSite });
    await expect.poll(() => statusTexts(page)).toContainEqual(expect.stringContaining('2 頁翻譯完成'));
    await expect(status(page)).toHaveCount(0);
    const texts = await statusTexts(page);
    expect(texts[0]).toMatch(/頁處理中/);
    expect(texts.at(-1)).toContain('2 頁翻譯完成');
  });
});

test.describe(() => {
  // 處理中要過很久才出現：命中快取在機器再忙時也趕得上，這裡只測「命中快取送出摘要、不畫處理中」的接線；
  // 命中快取要多快、處理中什麼時候出現的規則在 status-timing.test.ts
  test.use({ statusTiming: { showDelayMs: 10_000 } });

  test('重新整理後命中快取：不先閃「處理中」，直接說套用快取，停一下再收起', async ({ context, sw, extensionId, mockSite }) => {
    const { page } = await activateOnMockSite({ context, sw, extensionId, mockSite });
    await expect.poll(() => statusTexts(page)).toContainEqual(expect.stringContaining('2 頁翻譯完成'));
    await expect(status(page)).toHaveCount(0);

    // 同 origin 重新整理後會自己接著啟動、馬上命中快取：摘要可能在下面的步驟做完前就收起了，靠 beforeEach 的記錄事後檢查
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();

    await expect.poll(() => statusTexts(page)).toContainEqual(expect.stringMatching(/2 頁套用快取/));
    await expect(status(page)).toHaveCount(0);
    expect((await statusTexts(page)).filter((text) => text.includes('處理中'))).toEqual([]);
  });
});
