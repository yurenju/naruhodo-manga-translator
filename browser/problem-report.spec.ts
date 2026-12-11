/**
 * Problem Report（GLOSSARY）：逐字稿某一句的旗子 → 報告進剪貼簿、打開 Discussions 的回報表單，側邊欄底部出現 toast（#380）。
 * 報告長什麼樣（JSON 欄位、只有被回報那一句的文字）是 shared/problem-report.test.ts 的 unit；toast 的狀態與「再複製一次」
 * 複製哪一份是 ui/report-toast.test.ts。這裡看 unit 看不到的接線：side panel 預先跟 SW → content script 拿好網址、畫面大小、
 * 捲動位置、快取紀錄與 Series Notes，按旗子時真的寫進剪貼簿（側邊欄要有焦點），並開了新分頁。Notes Entry 的名字與譯名是測試用的虛構字。
 */
import type { Series } from '../src/shared/series.ts';
import { activateOnMockSite, expect, putNote, readStore, test } from './fixtures.ts';

test.use({ viewport: null, fakeTranslator: true });

test('滑到一句按旗子：剪貼簿裡有那一句的 Line id、原文、譯文與用到的 Notes Entry，回報表單已打開，toast 有「再複製一次」', async ({ context, sw, extensionId, mockSite }) => {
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

  const line = panel.getByRole('list', { name: '逐字稿' }).first().getByRole('listitem').filter({ has: panel.locator('[lang="zh-Hant"]') }).first();
  const translation = (await line.locator('[lang="zh-Hant"]').first().innerText()).trim();
  const order = await line.getAttribute('data-order');
  const flag = line.getByRole('button', { name: '回報翻譯問題' });
  const copied = () => panel.evaluate(() => (window as unknown as Recorded).__copied);
  await expect(flag).toHaveCSS('opacity', '0');
  // 鍵盤使用者（US3）：focus 在這一句裡面旗子就出現，Enter 按得下去。剪貼簿只寫得進有焦點的頁面：真的 side panel 被點的時候就有焦點
  await panel.bringToFront();
  await flag.focus();
  await expect(flag).toHaveCSS('opacity', '1');
  await flag.press('Enter');
  await expect.poll(copied).toContain('```json');
  // 原文從報告拿（逐字稿上的原文夾著讀音）
  const original: string = JSON.parse(/```json\n([\s\S]*?)\n```/.exec((await copied())!)![1]!).reportedLine.original;

  // 作品多了兩個條目：一個的原文出現在這一句裡（取假名或漢字：標點在比對時會被拿掉）、一個沒有。
  // 預先拿好的 context 每次按完旗子會重拿，所以滑鼠滑過那一句再按一次（同一句再按一次就是重新複製），報告裡就有新條目
  const [series] = await readStore<Series>(sw, 'series');
  const term = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]{2}/u.exec(original)![0];
  await putNote(sw, { seriesId: series!.id, 原文: term, 讀音: 'かくう', 譯文: '假名譯名', 類別: '人名', locked: false });
  await putNote(sw, { seriesId: series!.id, 原文: 'ツキヨ町', 讀音: 'つきよちょう', 譯文: '月夜町', 類別: '地名', locked: false });
  await line.hover();
  await expect(flag).toHaveCSS('opacity', '1');
  await expect(async () => {
    await flag.click();
    expect(await copied()).toContain('假名譯名');
  }).toPass();

  const toast = panel.getByRole('status').filter({ hasText: `第 ${order} 句的報告已複製` });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole('button', { name: '再複製一次' })).toBeVisible();
  // 側邊欄留在逐字稿
  await expect(line).toBeVisible();
  const { __copied: text, __opened: opened } = await panel.evaluate(() => {
    const { __copied, __opened } = window as unknown as Recorded;
    return { __copied, __opened };
  });
  expect(new Set(opened!.map(decodeURIComponent))).toEqual(new Set(['https://github.com/yurenju/naruhodo-manga-translator/discussions/new?category=translation-report']));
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
});
