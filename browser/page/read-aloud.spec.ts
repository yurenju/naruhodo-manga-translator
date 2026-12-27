/**
 * 學習模式 tooltip 的朗讀鈕（#379，GLOSSARY 的 Read Aloud）：覆蓋層整層 pointer-events:none，只有朗讀鈕點得到，
 * 而且點擊不會穿出 shadow host 傳到網站。側邊欄的朗讀在 browser/read-aloud.spec.ts。
 */
import { DATA_CONSENT_VERSION } from '../../src/shared/data-consent-version.ts';
import { fakeSpeechSynthesis, spoken } from '../fake-speech.ts';
import { coverFirstPages, greetingCenter, TWO_PAGES } from './canvas-site.ts';
import { expect, test } from './fixtures.ts';

test.use({ viewport: TWO_PAGES });

test('右上角有朗讀鈕，按了會唸；點它不會傳到網站（網站的透明翻頁區疊在上面也一樣）、tooltip 也不換句', async ({ openTab, mockSite }) => {
  const tab = await openTab(mockSite.canvasSiteUrl, {
    // 朗讀要同意目前翻譯模式的資料使用說明
    storage: { pageMode: 'learn', translationMode: 'ownKey', dataConsent: { ownKey: DATA_CONSENT_VERSION.ownKey } },
    before: (page) => page.evaluate(fakeSpeechSynthesis),
  });
  const { page } = tab;
  await coverFirstPages(tab);
  const center = await greetingCenter(tab);
  const tooltip = page.locator('[data-naruhodo-overlay] .tip.on');
  await page.mouse.move(1, 1);
  await page.mouse.move(center.x, center.y);
  await expect(tooltip).toHaveCount(1);

  // 網站在 bubble 階段聽點擊（很多閱讀網站點畫面翻頁），而且在漫畫上疊一塊透明的翻頁區（z-index 比覆蓋層高）：
  // tooltip 在 top layer 才不會被它蓋住，點到的是朗讀鈕
  await page.evaluate(() => {
    const g = globalThis as unknown as { __siteEvents: string[] };
    g.__siteEvents = [];
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) document.addEventListener(type, () => g.__siteEvents.push(type));
    const turn = document.createElement('a');
    turn.href = '#next';
    Object.assign(turn.style, { position: 'fixed', inset: '0', zIndex: '2147483647', background: 'transparent' });
    document.body.append(turn);
  });
  const button = tooltip.locator('.tip-say');
  await expect(button).toHaveAccessibleName('朗讀這一句');
  await button.click();

  expect(await spoken(page)).toEqual([expect.stringContaining('今日は早いね')]);
  await expect(button).toHaveAccessibleName('停止朗讀');
  expect(await page.evaluate(() => (globalThis as unknown as { __siteEvents: string[] }).__siteEvents)).toEqual([]);
  await expect(tooltip).toHaveCount(1);
  await expect(tooltip).toContainText('今日');
});
