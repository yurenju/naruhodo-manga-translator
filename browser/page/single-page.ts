/** 在只有一張合成頁的網頁（mock-site/single-page.ts）上蓋譯文，量怎麼畫的測試共用。 */
import type { Page } from '@playwright/test';
import { groundTruthPageTexts } from '../../src/testing/synthetic.ts';
import type { MockSite } from '../mock-site/server.ts';
import type { ScreenRect } from '../overlay-helpers.ts';
import type { ContentTab, OpenOptions, PageOverlay } from './fixtures.ts';

type OpenTab = (url: string, options?: OpenOptions) => Promise<ContentTab>;

/** 打開只有一張合成頁的網頁，把每個 Page 的譯文（預設是 ground truth）蓋上去。 */
export async function render(
  { openTab, mockSite }: { openTab: OpenTab; mockSite: MockSite },
  id: string,
  width: number | 'fill',
  pages: PageOverlay[] = groundTruthPageTexts(id),
  options?: OpenOptions,
): Promise<ContentTab> {
  const tab = await openTab(mockSite.singlePageUrl(id, width), options);
  const [anchor] = await tab.candidates();
  await tab.cover(anchor!.anchorId, pages);
  return tab;
}

/** 圖片在畫面上的範圍。 */
export const anchorRect = (page: Page): Promise<ScreenRect> =>
  // 擦除小圖也是 img（在覆蓋層的 shadow root 裡，locator 會穿進去）
  page.locator('img:not(.er)').evaluate((img) => {
    const r = img.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
