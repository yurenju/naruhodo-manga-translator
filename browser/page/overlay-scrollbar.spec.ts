/**
 * 覆蓋渲染：圖片剛好塞進視窗、捲軸會占寬度時。headless 預設藏起捲軸，這裡要真的捲軸；那是啟動瀏覽器的參數，
 * 所以自己一個檔案（另外開一個瀏覽器）。
 */
import { groundTruthPageTexts } from '../../src/testing/synthetic.ts';
import { expect, test } from './fixtures.ts';
import { anchorRect, render } from './single-page.ts';

// p01 原尺寸 880×1280：撐滿 600 寬時高約 873，剛好塞進 900 高的視窗；還沒縮放的 Page 層會超出視窗、撐出捲軸。
// 第二個 show() 才會留下錯位：第一個之後 ResizeObserver 有一次初次回報會重排，之後尺寸沒變就不再通知
test.use({ viewport: { width: 600, height: 900 }, launchOptions: async ({ launchOptions }, use) => use({ ...launchOptions, ignoreDefaultArgs: ['--hide-scrollbars'] }) });

test('Spread 兩頁的 Page 層都對齊圖片：放上新層時沒有撐出捲軸、讓 place() 量到被擠窄的圖（試翻頁右頁往左偏）', async ({ openTab, mockSite }) => {
  const { text } = groundTruthPageTexts('p01-basic')[0]!;
  const halves = [
    { x: 0, y: 0, w: 0.5, h: 1 },
    { x: 0.5, y: 0, w: 0.5, h: 1 },
  ];
  const { page } = await render({ openTab, mockSite }, 'p01-basic', 'fill', halves.map((sub) => ({ sub, text })));

  const layers = await page.evaluate(() =>
    [...document.querySelector('[data-naruhodo-overlay]')!.shadowRoot!.querySelectorAll('.pl')].map((layer) => {
      const r = layer.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }),
  );
  const anchor = await anchorRect(page);
  expect(layers).toHaveLength(2);
  for (const [i, sub] of halves.entries()) {
    const layer = layers.find((l) => Math.abs(l.x - (anchor.x + sub.x * anchor.width)) < 20)!;
    expect.soft(layer.x, `第 ${i + 1} 頁 左`).toBeCloseTo(anchor.x + sub.x * anchor.width, 0);
    expect.soft(layer.y, `第 ${i + 1} 頁 上`).toBeCloseTo(anchor.y, 0);
    expect.soft(layer.width, `第 ${i + 1} 頁 寬`).toBeCloseTo(sub.w * anchor.width, 0);
    expect.soft(layer.height, `第 ${i + 1} 頁 高`).toBeCloseTo(anchor.height, 0);
  }
});
