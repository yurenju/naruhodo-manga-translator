/**
 * Problem Report（GLOSSARY）：逐字稿某一句的旗子 →「回報這一句」→ 報告進剪貼簿、打開 Discussions 的回報表單。
 * 報告長什麼樣（JSON 欄位、只有被回報那一句的文字）是 shared/problem-report.test.ts 的 unit；這裡看 unit 看不到的接線：
 * 旗子帶著哪一句進到回報畫面，side panel → SW → content script 補上網址、畫面大小、捲動位置、快取紀錄與 Series Notes，
 * 真的寫進剪貼簿，並開了新分頁。Notes Entry 的名字與譯名是測試用的虛構字。
 */
import type { Series } from '../src/shared/series.ts';
import { activateOnMockSite, expect, putNote, readStore, test } from './fixtures.ts';

test.use({ viewport: null, fakeTranslator: true });

test('滑到一句按旗子：回報這一句 → 複製報告並打開回報表單，剪貼簿裡有那一句的 Line id、原文、譯文與用到的 Notes Entry', async ({ context, sw, extensionId, mockSite }) => {
  const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  type Recorded = { __copied?: string; __opened?: string[] };
  await panel.evaluate(() => {
    const w = window as unknown as Recorded;
    // 外掛頁面的 origin 拿不到 clipboard-read（Playwright 的 grantPermissions 不接受），寫入時順便記下來；真的寫入照做，失敗 test 就失敗
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (text: string) => {
      await write(text);
      w.__copied = text;
    };
    // 不真的連到 GitHub：context.route 攔不到 chrome.tabs.create 開的分頁
    w.__opened = [];
    chrome.tabs.create = (async (props: chrome.tabs.CreateProperties) => void w.__opened!.push(props.url!)) as unknown as typeof chrome.tabs.create;
  });

  // 底部「這個畫面」不再有回報按鈕：回報一定從某一句出發
  const screenEnd = panel.getByRole('region', { name: '這個畫面' });
  await expect(screenEnd).toBeVisible();
  await expect(screenEnd.getByRole('button', { name: '回報翻譯問題' })).toHaveCount(0);

  const line = panel.getByRole('list', { name: '逐字稿' }).first().getByRole('listitem').filter({ has: panel.locator('[lang="zh-Hant"]') }).first();
  const translation = (await line.locator('[lang="zh-Hant"]').first().innerText()).trim();
  const order = await line.getAttribute('data-order');
  const flag = line.getByRole('button', { name: '回報翻譯問題' });
  await expect(flag).toHaveCSS('opacity', '0');
  await line.hover();
  await expect(flag).toHaveCSS('opacity', '1');
  await flag.click();

  await expect(panel.getByRole('heading', { name: '回報這一句' })).toBeVisible();
  await expect(panel.getByText(`第 ${order} 句`)).toBeVisible();
  const preview = panel.getByRole('region', { name: '報告裡的內容' });
  await expect(preview).toContainText(translation);
  const original = (await preview.locator('[lang="ja"]').innerText()).trim();
  // 作品還沒有任何條目：沒有「這一句用到的角色與用語」這一列
  await expect(preview).not.toContainText('這一句用到的角色與用語');

  // 返回鈕回到逐字稿；作品多了兩個條目（一個的原文出現在這一句裡、一個沒有），再按一次旗子回來
  await panel.getByRole('button', { name: '回到逐字稿' }).click();
  await expect(panel.getByRole('heading', { name: '回報這一句' })).toHaveCount(0);
  const [series] = await readStore<Series>(sw, 'series');
  // 這一句原文裡的兩個字當成條目的原文（取假名或漢字：標點在比對時會被拿掉）
  const term = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]{2}/u.exec(original)![0];
  await putNote(sw, { seriesId: series!.id, 原文: term, 讀音: 'かくう', 譯文: '假名譯名', 類別: '人名', locked: false });
  await putNote(sw, { seriesId: series!.id, 原文: 'ツキヨ町', 讀音: 'つきよちょう', 譯文: '月夜町', 類別: '地名', locked: false });
  await line.hover();
  await flag.click();
  const usedNotes = preview.getByRole('list', { name: '這一句用到的角色與用語' });
  await expect(usedNotes.getByRole('listitem')).toHaveText([`${term} → 假名譯名`]);

  // 剪貼簿只寫得進有焦點的頁面：真的 side panel 被點的時候就有焦點
  await panel.bringToFront();
  await panel.getByRole('button', { name: '複製報告並打開回報表單' }).click();

  await expect(panel.getByRole('status').filter({ hasText: '報告已複製' })).toBeVisible();
  await expect(panel.getByRole('button', { name: '再複製一次' })).toBeVisible();
  const { __copied: text, __opened: opened } = await panel.evaluate(() => {
    const { __copied, __opened } = window as unknown as Recorded;
    return { __copied, __opened };
  });
  expect(opened!.map(decodeURIComponent)).toEqual(['https://github.com/yurenju/naruhodo-manga-translator/discussions/new?category=translation-report']);
  if (text === undefined) throw new Error('沒有寫進剪貼簿');
  const json = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)![1]!);
  expect(json.formatVersion).toBe(2);
  // 頁序是 PageView 的順序（Spread 的右頁不一定是 P1），句序就是逐字稿上的編號
  expect(json.reportedLine).toEqual({ id: expect.stringMatching(new RegExp(`^P\\d+-L${order}$`)), original, translation, notes: [{ original: term, translation: '假名譯名' }] });
  expect(json.pageUrl).toBe(new URL(mockSite.canvasSiteUrl).origin + new URL(mockSite.canvasSiteUrl).pathname);
  expect(json.viewport.width).toBeGreaterThan(0);
  expect(json.devicePixelRatio).toBeGreaterThan(0);
  expect(json.scroll.height).toBeGreaterThan(0);
  expect(json.pages[0].promptVersion).toEqual(expect.any(String));
  expect(text).not.toContain('data:image');
  expect(text).not.toMatch(/かくう|ツキヨ町|月夜町/);
});
