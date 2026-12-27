/**
 * 覆蓋層跟網站的 DOM 相處：網站重繪丟掉 host、疊在 Page 上的元素截圖前藏起來（#59）。
 * 整個外掛在同一個網站上的樣子在 browser/overlay.spec.ts。
 */
import type { Page } from '@playwright/test';
import { readGroundTruth } from '../../src/testing/synthetic.ts';
import { overlayHostCount, type ScreenRect } from '../overlay-helpers.ts';
import { coverFirstPages, FIRST_PAGES, TWO_PAGES } from './canvas-site.ts';
import { expect, screenshotUrl, test } from './fixtures.ts';

test.use({ viewport: TWO_PAGES });

/** 每個譯文元素（畫面座標）與它的 host 掛在旁邊的 canvas：第幾頁、在畫面上的範圍。 */
function placedTexts(page: Page): Promise<{ id: string; rect: ScreenRect; pageIndex: number; anchor: ScreenRect }[]> {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll('.viewer canvas')];
    const rectOf = (el: Element) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    };
    return [...document.querySelectorAll('[data-naruhodo-overlay]')].flatMap((host) => {
      const anchor = host.previousElementSibling!;
      return [...host.shadowRoot!.querySelectorAll<HTMLElement>('[data-balloon-id]')].map((el) => ({
        id: el.dataset.balloonId!,
        rect: rectOf(el),
        pageIndex: canvases.indexOf(anchor),
        anchor: rectOf(anchor),
      }));
    });
  });
}

/** 兩頁都有譯文，而且每個都落在 ground truth 的 Balloon（依 canvas 目前的畫面位置換算）內。 */
async function expectAligned(page: Page): Promise<void> {
  const texts = await placedTexts(page);
  expect(new Set(texts.map((t) => t.pageIndex))).toEqual(new Set([0, 1]));
  for (const { id, rect, pageIndex, anchor } of texts) {
    const gt = readGroundTruth(FIRST_PAGES[pageIndex]!);
    const scale = anchor.width / gt.width;
    const [x, y, w, h] = gt.texts.find((t) => t.id === id)!.bbox;
    const where = `第 ${pageIndex + 1} 頁 ${id}`;
    expect.soft(rect.x, `${where} 左`).toBeGreaterThanOrEqual(anchor.x + x * scale - 0.5);
    expect.soft(rect.y, `${where} 上`).toBeGreaterThanOrEqual(anchor.y + y * scale - 0.5);
    expect.soft(rect.x + rect.width, `${where} 右`).toBeLessThanOrEqual(anchor.x + (x + w) * scale + 0.5);
    expect.soft(rect.y + rect.height, `${where} 下`).toBeLessThanOrEqual(anchor.y + (y + h) * scale + 0.5);
  }
}

test('主頁面重繪把 host 拿掉後自動掛回；停止後所有 host 消失、position 還原', async ({ openTab, mockSite }) => {
  const tab = await openTab(mockSite.canvasSiteUrl);
  const { page } = tab;
  await coverFirstPages(tab);
  const positions = () =>
    page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.viewer .page')].slice(0, 2).map((s) => [s.style.position, getComputedStyle(s).position]));
  // 仿 canvas 網站的 .page 原本是 static，掛 host 時改成 relative
  expect(await positions()).toEqual([
    ['relative', 'relative'],
    ['relative', 'relative'],
  ]);

  // 框架重繪：slot 只留下 canvas，我們的 host 被丟掉
  await page.evaluate(() => {
    for (const slot of [...document.querySelectorAll('.viewer .page')].slice(0, 2)) slot.replaceChildren(slot.querySelector('canvas')!);
  });
  await expect.poll(() => overlayHostCount(page)).toBe(2);
  await expectAligned(page);

  await tab.send({ type: 'content:stop' });
  expect(await overlayHostCount(page)).toBe(0);
  expect(await positions()).toEqual([
    ['', 'static'],
    ['', 'static'],
  ]);
});

test.describe('疊在 Page 上的網站元素：截圖前藏起來（#59）', () => {
  test('真實的 canvas 網站的翻頁感應區（透明、半個畫面、貼邊小箭頭）蓋著：照樣是 Page 候選，截圖時藏起來、截完還原，譯文落在 Balloon 內', async ({ openTab, mockSite }) => {
    const tab = await openTab(`${mockSite.canvasSiteUrl}?nav=1`);
    expect(await tab.candidates()).toHaveLength(2);
    const nav = tab.page.locator('.page-navigation-forward, .page-navigation-backward');
    const opacities = () => nav.evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity));
    expect(await opacities()).toEqual(['0.2', '0.2']);

    expect(await tab.send({ type: 'content:prepareCapture', hideOverlay: true, mark: 0 })).toEqual({ painted: true, visible: true });
    expect(await opacities()).toEqual(['0', '0']);
    expect(await tab.send({ type: 'content:finishCapture' })).toEqual({ stable: true });
    expect(await opacities()).toEqual(['0.2', '0.2']);

    await coverFirstPages(tab);
    await expectAligned(tab.page);
  });

  test('pointer-events: none 的浮水印截圖時藏起來；疊在上面的另一張 img 不藏（可能是漫畫本身）', async ({ openTab, mockSite }) => {
    const tab = await openTab(`${mockSite.canvasSiteUrl}?watermark=1&stacked=1`);
    await tab.candidates();

    const { screenshot } = await tab.capture();

    expect((await colorFractions(tab.page, screenshot, '#watermark')).magenta, '截圖裡的浮水印').toBeLessThan(0.01);
    expect((await colorFractions(tab.page, screenshot, '#stacked')).cyan, '截圖裡疊上去的 img').toBeGreaterThan(0.9);
    // 對照：畫面上浮水印確實蓋在 Page 上，截完也回來了
    expect((await colorFractions(tab.page, await screenshotUrl(tab.page), '#watermark')).magenta).toBeGreaterThan(0.5);
  });
});

/** 截圖裡某個元素範圍內，洋紅（浮水印）與青色（疊上去的 img）像素各佔多少。 */
function colorFractions(page: Page, screenshot: string, selector: string): Promise<{ magenta: number; cyan: number }> {
  return page.evaluate(
    async ([url, selector]) => {
      const bitmap = await createImageBitmap(await (await fetch(url)).blob());
      const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
      const [w, h] = [Math.round(width), Math.round(height)];
      const ctx = new OffscreenCanvas(w, h).getContext('2d')!;
      ctx.drawImage(bitmap, Math.round(x), Math.round(y), w, h, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      let magenta = 0;
      let cyan = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [red, green, blue] = [data[i]!, data[i + 1]!, data[i + 2]!];
        if (red - green > 60 && blue - green > 60) magenta++;
        if (green - red > 150 && blue - red > 150) cyan++;
      }
      return { magenta: magenta / (w * h), cyan: cyan / (w * h) };
    },
    [screenshot, selector] as const,
  );
}
