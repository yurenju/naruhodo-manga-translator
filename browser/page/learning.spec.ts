/**
 * 學習模式的 tooltip（#75、#76）：滑過 Balloon 出原文與讀音，移進 tooltip 才揭露譯文。真的 DOM 上的位置、滑鼠路徑與點擊。
 * 跟側邊欄同步的部分在 browser/learning.spec.ts。安全三角形的幾何、羅馬拼音怎麼切詞在 unit。
 */
import type { Locator } from '@playwright/test';
import { HOVER_DWELL_MS } from '../../src/content/hover-intent.ts';
import { groundTruthPageTexts } from '../../src/testing/synthetic.ts';
import { GREETING_ZH, shownTranslations } from '../overlay-helpers.ts';
import { coverFirstPages, FIRST_PAGES, greetingCenter, TWO_PAGES } from './canvas-site.ts';
import { expect, test, type ContentTab } from './fixtures.ts';

test.use({ viewport: TWO_PAGES });

const LEARN = { storage: { pageMode: 'learn' } };

const tooltipOf = (tab: ContentTab) => tab.page.locator('[data-naruhodo-overlay] .tip.on');

test('tooltip 有原文與振り仮名、譯文藏著；從 Balloon 移進去才揭露、不換大小；截圖後還在；點擊落到網站的 canvas', async ({ openTab, mockSite }) => {
  const tab = await openTab(mockSite.canvasSiteUrl, LEARN);
  const { page } = tab;
  await coverFirstPages(tab);
  await expect(shownTranslations(page)).toHaveCount(0);
  const center = await greetingCenter(tab);
  const tooltip = tooltipOf(tab);

  await page.mouse.move(1, 1);
  await page.mouse.move(center.x, center.y);
  await expect(tooltip).toHaveCount(1);
  await expect(tooltip.locator('rt')).toHaveText(['きょう', 'はや']);
  await expect(tooltip).toContainText('今日');
  const zh = tooltip.getByText(GREETING_ZH);
  await expect(zh).toBeHidden();

  // 逐步揭露（#75）：從 Balloon 一路移進 tooltip 的「譯」區塊，tooltip 不會消失；進了區塊才出現譯文
  const chip = tooltip.getByText('游標移到這裡看譯文');
  await expect(chip).toBeVisible();
  const tooltipBox = (await tooltip.boundingBox())!;
  const chipBox = (await chip.boundingBox())!;
  const inChip = { x: chipBox.x + chipBox.width / 2, y: chipBox.y + chipBox.height / 2 };
  await page.mouse.move(inChip.x, inChip.y, { steps: 20 });
  await expect(zh).toBeVisible();
  await expect(chip).toBeHidden();
  await expect(tooltip).toContainText('今日');
  // 譯文早就排進版面：揭露時 tooltip 不換大小、不換位置（不會跳）
  expect(await tooltip.boundingBox()).toEqual(tooltipBox);
  await page.mouse.move(inChip.x + 1, inChip.y);
  await expect(zh).toBeVisible();

  // 離開 tooltip 就收起；滑回同一句，譯文又藏起來
  await page.mouse.move(1, 1);
  await expect(tooltip).toHaveCount(0);
  await page.mouse.move(center.x, center.y);
  await expect(tooltip).toHaveCount(1);
  await expect(zh).toBeHidden();
  await expect(chip).toBeVisible();

  // 滑鼠停在 Balloon 上時重新擷取（#356）：截圖前 tooltip 一起暫時藏起；學習時擷取完 SW 會重送同一頁、換掉整層。
  // 都做完之後 tooltip 要回來，不必再動滑鼠
  await tab.send({ type: 'content:prepareCapture', hideOverlay: true, mark: 0 });
  await expect(tooltip).toBeHidden();
  await tab.send({ type: 'content:finishCapture' });
  await expect(tooltip).toBeVisible();
  await tooltip.evaluate((tip) => (tip.dataset.beforeRescan = ''));
  await coverFirstPages(tab);
  await expect(page.locator('[data-naruhodo-overlay] .tip[data-before-rescan]')).toHaveCount(0);
  await expect(tooltip).toHaveCount(1);
  await expect(tooltip).toContainText('今日');
  await page.mouse.move(1, 1);
  await expect(tooltip).toHaveCount(0);

  // tooltip 沒顯示時，緩衝區不生效：直接移到剛才 tooltip 的位置，不會叫出這句的 tooltip。
  // 測「沒發生」只能等固定時間：等得明顯比換句的停留時間長（#347）
  await page.mouse.move(inChip.x, inChip.y);
  await page.waitForTimeout(HOVER_DWELL_MS * 3);
  await expect(tooltip.filter({ hasText: '今日' })).toHaveCount(0);

  // 覆蓋層不擋點擊：點在 Balloon 上，落到網站的 canvas（canvas 網站靠它翻頁）
  await page.evaluate(() => {
    const g = globalThis as unknown as { __clicked: number[] };
    g.__clicked = [];
    const canvases = [...document.querySelectorAll('.viewer canvas')];
    document.addEventListener('click', (e) => g.__clicked.push(canvases.indexOf(e.target as Element)));
  });
  await page.mouse.click(center.x, center.y);
  expect(await page.evaluate(() => (globalThis as unknown as { __clicked: number[] }).__clicked)).toEqual([0]);
});

// #330：tooltip 在 pointer-events:none 的覆蓋層裡、靠座標 hit-test 找詞
test('羅馬拼音按詞：滑過 tooltip 裡原文或羅馬拼音的詞，兩邊同一個詞一起亮', async ({ openTab, mockSite }) => {
  const tab = await openTab(mockSite.canvasSiteUrl, LEARN);
  const { page } = tab;
  const [candidate] = await tab.candidates();
  // kuromoji 對這一句算出來的樣子（side panel 那題的羅馬拼音來自真的 kuromoji）
  const romaji = {
    羅馬拼音: 'ohayō! kyō wa hayai ne',
    羅馬拼音分詞: [
      { 原文: 'おはよう！', 羅馬拼音: 'ohayō!' },
      { 原文: '今日', 羅馬拼音: 'kyō' },
      { 原文: 'は', 羅馬拼音: 'wa' },
      { 原文: '早い', 羅馬拼音: 'hayai' },
      { 原文: 'ね', 羅馬拼音: 'ne' },
    ],
  };
  const pages = groundTruthPageTexts(FIRST_PAGES[0]).map(({ sub, text }) => ({
    sub,
    text: { ...text, balloons: text.balloons.map((b) => (b.id === 't1' ? { ...b, ...romaji } : b)) },
  }));
  expect(pages[0]!.text.balloons.find((b) => b.id === 't1')!.原文).toBe(romaji.羅馬拼音分詞.map((w) => w.原文).join(''));
  await tab.cover(candidate!.anchorId, pages);
  const center = await greetingCenter(tab);

  // 從 Balloon 移進 tooltip，tooltip 留著；滑到哪個詞就亮哪個
  const tooltip = tooltipOf(tab);
  await page.mouse.move(1, 1);
  await page.mouse.move(center.x, center.y);
  await expect(tooltip).toHaveCount(1);
  const lit = tooltip.locator('.w.on');
  await expect(lit).toHaveCount(0);
  const middle = async (word: Locator) => {
    const box = (await word.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const kyo = await middle(tooltip.locator('.tip-romaji .w').filter({ hasText: 'kyō' }));
  await page.mouse.move(kyo.x, kyo.y, { steps: 20 });
  await expect(lit).toHaveText([/^今日/, 'kyō']);
  const hayai = await middle(tooltip.locator('.tip-ja .w').filter({ hasText: '早' }));
  await page.mouse.move(hayai.x, hayai.y, { steps: 5 });
  await expect(lit).toHaveText([/^早/, 'hayai']);
  // 高亮色塊蓋住振り仮名：帶ルビ的詞，色塊上緣在讀音上緣之上（rt 的盒子含行距，比字形高一點，容許次像素誤差）；
  // 沒有漢字的詞（ね）色塊一樣高
  const ruby = (await tooltip.locator('.tip-ja .w.on rt').boundingBox())!;
  const block = (await tooltip.locator('.tip-ja .w.on').boundingBox())!;
  expect(block.y).toBeLessThanOrEqual(ruby.y + 1);
  const kana = (await tooltip.locator('.tip-ja .w').filter({ hasText: /^ね/ }).boundingBox())!;
  expect(kana.height).toBeCloseTo(block.height, 0);
  // 從 tooltip 直接跳回同一句的框上：還是這句，tooltip 留著，詞熄掉
  await page.mouse.move(center.x, center.y);
  await expect(lit).toHaveCount(0);
  await expect(tooltip).toHaveCount(1);
});

test('從 Balloon 斜著移向 tooltip、途中出了框：tooltip 留著；停住才收起', async ({ openTab, mockSite }) => {
  // unit 測了安全三角形的幾何（hover-intent.test.ts）；這裡測 overlay 真的拿 tooltip 的畫面位置判斷、停住後計時器會換句
  const tab = await openTab(mockSite.canvasSiteUrl, LEARN);
  const { page } = tab;
  await coverFirstPages(tab);
  const center = await greetingCenter(tab);
  const tooltip = tooltipOf(tab);
  await page.mouse.move(1, 1);
  await page.mouse.move(center.x, center.y);
  await expect(tooltip).toHaveCount(1);

  // 從中心朝 tooltip 左上角內側走，停在 Balloon 框左緣外一點：在三角形裡、不在框裡也不在 tooltip 裡
  const box = (await page.locator('[data-naruhodo-overlay] .hl.on').boundingBox())!;
  const tip = (await tooltip.boundingBox())!;
  const corner = { x: tip.x + 5, y: tip.y };
  expect(corner.x, 'tooltip 要比 Balloon 框寬，路徑才會出框').toBeLessThan(box.x - 3);
  const t = (box.x - 3 - center.x) / (corner.x - center.x);
  // 移動與檢查在同一個 task：停留時間（HOVER_DWELL_MS）短，分兩趟問會搶不到
  await tab.page.evaluate(() => {
    const g = globalThis as unknown as { __tipAfterMove?: boolean };
    addEventListener('mousemove', () => {
      queueMicrotask(() => (g.__tipAfterMove = document.querySelector('[data-naruhodo-overlay]')!.shadowRoot!.querySelector('.tip.on') !== null));
    });
  });
  await page.mouse.move(box.x - 3, center.y + t * (corner.y - center.y));
  expect(await page.evaluate(() => (globalThis as unknown as { __tipAfterMove?: boolean }).__tipAfterMove)).toBe(true);
  // 停住：照實際位置（框外）收起
  await expect(tooltip).toHaveCount(0);
});
