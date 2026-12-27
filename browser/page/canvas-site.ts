/** 在仿 canvas 網站上蓋譯文的測試共用：第 1、2 頁完整可見，各蓋上 ground truth 的譯文。 */
import { groundTruthPageTexts } from '../../src/testing/synthetic.ts';
import { overlayTexts } from '../overlay-helpers.ts';
import type { ContentTab } from './fixtures.ts';

/** 兩頁完整可見的視窗。 */
export const TWO_PAGES = { width: 1280, height: 1500 };

/** 仿 canvas 網站的前兩頁（browser/mock-site/canvas-site.ts）。 */
export const FIRST_PAGES = ['p01-basic', 'p02-ruby'] as const;

export async function coverFirstPages(tab: ContentTab): Promise<void> {
  const candidates = await tab.candidates();
  for (const [i, id] of FIRST_PAGES.entries()) await tab.cover(candidates[i]!.anchorId, groundTruthPageTexts(id));
}

/** p01 t1：おはよう！今日は早いね（おはよう！きょうははやいね） */
export const GREETING_ZH = '早安！今天好早喔';

/** 第 1 頁問候句的譯文在畫面上的中心；學習時譯文藏著，位置不變。 */
export async function greetingCenter(tab: ContentTab): Promise<{ x: number; y: number }> {
  const { rect } = (await overlayTexts(tab.page)).find((t) => t.text.replace(/\s/g, '') === GREETING_ZH)!;
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
