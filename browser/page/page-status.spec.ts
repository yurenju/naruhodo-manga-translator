/**
 * 視窗右上角的全站狀態（#185）真的畫在 top layer：網站 z-index 再高的元素也蓋不到，也不推動網站的版面。
 * SW 什麼時候送、送什麼在 browser/page-status.spec.ts 與 src/shared/page-status.test.ts；停多久在 src/content/status-timing.test.ts。
 */
import type { StatusPanel } from '../../src/shared/page-status.ts';
import { TWO_PAGES } from './canvas-site.ts';
import { expect, test } from './fixtures.ts';

test.use({ viewport: TWO_PAGES });

const panel = (header: StatusPanel['header']): StatusPanel => ({ header, rows: [], more: 0, problems: [], expanded: false });

test('處理中時出現在右上角，蓋在網站的控制列上面；翻完停一下收起、網站版面不動', async ({ openTab, mockSite }) => {
  const tab = await openTab(mockSite.canvasSiteUrl, {
    // 仿閱讀器 hover 時浮出來的標題列：橫跨整個頂端、z-index 拉到最高
    before: (page) =>
      page.evaluate(() => {
        const bar = document.createElement('div');
        Object.assign(bar.style, { position: 'fixed', top: '0', left: '0', right: '0', height: '80px', zIndex: '2147483647', background: '#111' });
        document.body.append(bar);
      }),
  });
  const { page } = tab;
  const canvas = page.locator('.viewer canvas').first();
  const before = await canvas.boundingBox();
  const status = page.locator('[data-naruhodo-status]');
  const timing = { showDelayMs: 0, settledMs: 1_000, fadeMs: 50 };

  await tab.send({ type: 'content:pageStatus', panel: panel({ kind: 'working', text: '2 頁處理中' }), timing });
  await expect(status.getByText('2 頁處理中')).toBeVisible();
  const box = (await status.boundingBox())!;
  expect(box.y + box.height, '面板在標題列的範圍裡').toBeLessThan(80);
  expect(box.x + box.width).toBeGreaterThan(TWO_PAGES.width - 40);
  // 面板正中間點到的是面板自己（top layer），不是網站的標題列
  const hit = await status.evaluate((host) => {
    const { x, y, width, height } = host.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === host;
  });
  expect(hit, '面板被網站的標題列蓋住').toBe(true);
  expect(await canvas.boundingBox()).toEqual(before);

  await tab.send({ type: 'content:pageStatus', panel: panel({ kind: 'settled', text: '2 頁翻譯完成' }), timing });
  await expect(status.getByText('2 頁翻譯完成')).toBeVisible();
  await expect(status).toHaveCount(0);
  expect(await canvas.boundingBox()).toEqual(before);
});
