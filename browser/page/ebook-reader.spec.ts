/**
 * 仿電子書閱讀器的工具列疊在 Page 上（#59）：截圖時藏起來。黑底、換頁、快取這些要靠截圖與背景程式一起確認的
 * 在 browser/ebook-reader.spec.ts。
 */
import type { Page } from '@playwright/test';
import type { RatioRect } from '../../src/shared/page-text.ts';
import { groundTruthPageTexts, readGroundTruth } from '../../src/testing/synthetic.ts';
import { overlayTexts } from '../overlay-helpers.ts';
import { expect, screenshotUrl, test } from './fixtures.ts';

const VIEW = { width: 1280, height: 900 };
test.use({ viewport: VIEW });

const SPREAD = 'p07-spread';

/** Spread 等比例縮放置中後，在合成圖（＝視窗大小）裡的範圍（px，browser/mock-site/ebook-reader.ts）。 */
function spreadOnScreen(): { x: number; y: number; scale: number } {
  const gt = readGroundTruth(SPREAD);
  const scale = Math.min(VIEW.width / gt.width, VIEW.height / gt.height);
  return { x: Math.floor((VIEW.width - Math.round(gt.width * scale)) / 2), y: Math.floor((VIEW.height - Math.round(gt.height * scale)) / 2), scale };
}

/** 兩張截圖之間 RGB 任一通道差超過 32 的像素比例。 */
function changedFraction(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(
    async ([a, b]) => {
      const pixels = async (url: string) => {
        const bitmap = await createImageBitmap(await (await fetch(url)).blob());
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      };
      const [p, q] = [await pixels(a), await pixels(b)];
      let changed = 0;
      for (let i = 0; i < p.length; i += 4) if ([0, 1, 2].some((c) => Math.abs(p[i + c]! - q[i + c]!) > 32)) changed++;
      return changed / (p.length / 4);
    },
    [a, b] as const,
  );
}

test('工具列蓋住頁面（白底）：開著也是 Page 候選，截圖時藏起工具列、截完還在，譯文落在 Balloon 內', async ({ openTab, mockSite }) => {
  let withoutToolbar = '';
  const tab = await openTab(`${mockSite.ebookReaderUrl}?toolbar=shown&bg=white`, {
    // 對照：工具列收起時的畫面
    before: async (page) => {
      await page.evaluate(() => document.querySelector('#chrome')!.classList.add('hidden'));
      withoutToolbar = await screenshotUrl(page);
      await page.evaluate(() => document.querySelector('#chrome')!.classList.remove('hidden'));
    },
  });
  const { page } = tab;
  const candidates = await tab.candidates();
  expect(candidates.map((c) => c.rect)).toEqual([{ x: 0, y: 0, ...VIEW }]);
  expect(await changedFraction(page, withoutToolbar, await screenshotUrl(page)), '工具列開著時看得到').toBeGreaterThan(0.05);

  const { screenshot, stable } = await tab.capture();
  expect(stable).toBe(true);
  expect(await changedFraction(page, withoutToolbar, screenshot), '截圖裡的工具列').toBeLessThan(0.001);
  expect(await changedFraction(page, withoutToolbar, await screenshotUrl(page)), '截完工具列還在').toBeGreaterThan(0.05);

  const gt = readGroundTruth(SPREAD);
  const { x, y, scale } = spreadOnScreen();
  const inView = (sub: RatioRect): RatioRect => ({
    x: (x + sub.x * gt.width * scale) / VIEW.width,
    y: (y + sub.y * gt.height * scale) / VIEW.height,
    w: (sub.w * gt.width * scale) / VIEW.width,
    h: (sub.h * gt.height * scale) / VIEW.height,
  });
  const pages = groundTruthPageTexts(SPREAD).map(({ sub, text }) => ({ sub: inView(sub), text }));
  await tab.cover(candidates[0]!.anchorId, pages);

  const texts = await overlayTexts(page);
  expect(texts.map((t) => t.id).sort()).toEqual(pages.flatMap((p) => p.text.balloons.map((b) => b.id)).sort());
  for (const { id, rect } of texts) {
    const [bx, by, bw, bh] = gt.texts.find((t) => t.id === id)!.bbox;
    expect.soft(rect.x, `${id} 左`).toBeGreaterThanOrEqual(x + bx * scale - 1);
    expect.soft(rect.y, `${id} 上`).toBeGreaterThanOrEqual(y + by * scale - 1);
    expect.soft(rect.x + rect.width, `${id} 右`).toBeLessThanOrEqual(x + (bx + bw) * scale + 1);
    expect.soft(rect.y + rect.height, `${id} 下`).toBeLessThanOrEqual(y + (by + bh) * scale + 1);
  }
});
