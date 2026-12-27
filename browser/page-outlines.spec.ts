/**
 * 翻譯中的外圈（#285）的接線：SW 真的把送去翻的句子送到 content script，外圈的句子就是後來蓋上譯文的那幾句，
 * 譯文蓋上之後都收掉。畫在哪裡、不擋點擊在 browser/page/page-outlines.spec.ts（不裝外掛）；
 * 哪些句子要畫、錯開的順序在 src/shared/page-outlines.test.ts；什麼時候列出來在 transcribe 的 unit。
 * 等待中的外圈（#283）走同一個訊息與同一段繪製；被切到的框怎麼挑在 long-page 的 unit
 * （FakeEngine 只認得錄過的範圍，捲到一半的那一截重播不出來）。
 */
import type { Page } from '@playwright/test';
import { activateOnMockSite, expect, test } from './fixtures.ts';
import { overlayTexts } from './overlay-helpers.ts';

test.use({ viewport: null, fakeTranslator: true });

declare global {
  interface Window {
    __seenOutlines?: string[];
  }
}

/**
 * 在頁面裡每個 frame 記下第一個 Page 上出現過的翻譯中外圈是哪一句。FakeTranslator 馬上就回，外圈只出現一下子，
 * 從測試這邊輪詢會漏掉。
 */
const recordOutlines = (page: Page) =>
  page.evaluate(() => {
    const seen: string[] = (window.__seenOutlines = []);
    const tick = () => {
      const host = document.querySelector('[data-naruhodo-overlay]');
      for (const { dataset } of host?.shadowRoot?.querySelectorAll<HTMLElement>('[data-outline="translating"]') ?? []) {
        if (!seen.includes(dataset.lineId!)) seen.push(dataset.lineId!);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

const seenOutlines = (page: Page): Promise<string[]> => page.evaluate(() => window.__seenOutlines ?? []);

test('送去翻譯的句子在翻好之前有光帶，譯文蓋上後都收掉', async ({ context, sw, extensionId, mockSite }) => {
  const { page } = await activateOnMockSite({ context, sw, extensionId, mockSite, beforeActivate: (_panel, page) => recordOutlines(page) });

  await expect.poll(async () => (await seenOutlines(page)).length).toBeGreaterThan(1);
  await expect.poll(async () => (await overlayTexts(page)).length).toBeGreaterThan(0);
  await expect(page.locator('[data-naruhodo-overlay] [data-outline]')).toHaveCount(0);
  const translated = (await overlayTexts(page)).map((t) => t.id);
  expect((await seenOutlines(page)).filter((id) => translated.includes(id)).length).toBeGreaterThan(1);
});
