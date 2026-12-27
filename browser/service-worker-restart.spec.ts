/**
 * 背景程式被 Chrome 關掉之後（#430）：讀者停在一頁很久，SW 閒置被回收，再翻頁時照常翻譯。
 * unit 測不到：啟動狀態、側邊欄與 content script 的連線、offscreen 都要在新的 SW 裡接回來。
 * 用讀者的權限、真的點圖示啟動，關掉之後不再啟動。
 */
import { readGroundTruth } from '../src/testing/synthetic.ts';
import { expect, openMockSite, test } from './fixtures.ts';
import { overlayTexts } from './overlay-helpers.ts';
import { realClick } from './real-click.ts';

test.use({ viewport: null, fakeTranslator: true, readerPermissions: true });

/** 翻頁版仿 canvas 網站的第 1、2 頁各取第一個 Balloon 的譯文。 */
const [FIRST_PAGE_ZH, SECOND_PAGE_ZH] = ['p01-basic', 'p02-ruby'].map((id) => readGroundTruth(id).texts.find((t) => t.kind === 'balloon')!.zh.replace(/\s/g, '')) as [string, string];

test('關掉背景程式後翻到新的一頁：譯文照常出現，側邊欄仍是啟動中、列出新的一頁', async ({ context, extensionId, mockSite }) => {
  const page = await openMockSite(context, mockSite, mockSite.canvasSitePagedUrl);
  await page.bringToFront();
  const icon = await realClick(context, extensionId);
  const shown = async () => (await overlayTexts(page)).map((t) => t.text.replace(/\s/g, ''));
  const panelText = async () => (await icon.panelText())?.replace(/\s/g, '');
  await icon.click(page);
  await expect.poll(shown).toContain(FIRST_PAGE_ZH);
  await expect.poll(panelText).toContain(FIRST_PAGE_ZH);

  await icon.evaluateInServiceWorker('globalThis.__sameWorker = true');
  await icon.killServiceWorker();
  // 舊的 SW 收完才翻頁，不然可能是它處理的
  await expect.poll(() => icon.evaluateInServiceWorker('globalThis.__sameWorker')).toBeUndefined();

  await page.keyboard.press('ArrowLeft');

  await expect.poll(shown).toContain(SECOND_PAGE_ZH);
  await expect.poll(panelText).toContain(SECOND_PAGE_ZH);
  expect(await icon.evaluateInPanel(`document.querySelector('.panel-header__stop') !== null`)).toBe(true);
  // 真的關掉過，不是一直開著（醒來後 target id 不變，所以看記憶體）：記號不見了，而且這個 SW 只翻過第 2 頁
  expect(await icon.evaluateInServiceWorker('({ marked: globalThis.__sameWorker === true, calls: globalThis.__translateCalls })')).toEqual({ marked: false, calls: 1 });
});
