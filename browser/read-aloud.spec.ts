/**
 * 朗讀（#379，GLOSSARY 的 Read Aloud）。選語音、一次一句、哪些句子有按鈕是 unit（read-aloud.test.ts、transcript-display.test.ts、
 * hover-aid.test.ts）；這裡測 unit 看不到的：側邊欄滑過才出現、唸的時候滑鼠離開還留著（真的 CSS hover），按鈕接上
 * side panel 的 speechSynthesis（換成假的）。學習模式 tooltip 的朗讀鈕在 page/read-aloud.spec.ts。
 */
import type { Locator, Page } from '@playwright/test';
import { activateOnMockSite, expect, test } from './fixtures.ts';
import { fakeSpeechSynthesis, finishSpeaking, spoken } from './fake-speech.ts';

test.use({ viewport: null, fakeTranslator: true });

/** p01 t1：おはよう！今日は早いね */
const GREETING_ZH = '早安！今天好早喔';

const firstTranscript = (panel: Page): Locator =>
  panel.getByRole('list', { name: 'Page' }).getByRole('listitem', { name: '第 1 頁' }).getByRole('list', { name: '逐字稿' });

/**
 * 朗讀跟翻譯一樣要同意資料使用說明（e2e 的 FakeTranslator 不看同意，所以測試裡還沒同意）：
 * 同意前逐字稿沒有朗讀鈕，按說明卡的「同意並啟用翻譯」之後才有。
 */
async function agreeToDataUse(panel: Page): Promise<void> {
  await expect(firstTranscript(panel).getByRole('listitem').filter({ hasText: GREETING_ZH })).toBeVisible();
  await expect(panel.locator('.read-aloud')).toHaveCount(0);
  await panel.getByRole('region', { name: '資料使用說明' }).getByRole('button', { name: '同意並啟用翻譯' }).click();
  await expect(panel.getByRole('region', { name: '資料使用說明' })).toHaveCount(0);
}

test('側邊欄：同意資料使用前沒有朗讀鈕；滑過一句出現喇叭，按下會唸、變成停止鈕且滑鼠離開也留著；唸的時候按別句會換句；唸完恢復', async ({
  context,
  sw,
  extensionId,
  mockSite,
}) => {
  await context.addInitScript(fakeSpeechSynthesis);
  const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  await agreeToDataUse(panel);
  const lines = firstTranscript(panel).getByRole('listitem');
  const greeting = lines.filter({ hasText: GREETING_ZH });
  await expect(greeting).toBeVisible();
  const other = lines.filter({ hasNotText: GREETING_ZH }).filter({ has: panel.locator('.translation') }).first();

  const greetingButton = greeting.locator('.read-aloud');
  await expect(greetingButton).toHaveAccessibleName('朗讀這一句');
  // 沒滑過時藏著（opacity，不改版面）
  await panel.mouse.move(1, 1);
  await expect(greetingButton).toHaveCSS('opacity', '0');
  await greeting.hover();
  await expect(greetingButton).toHaveCSS('opacity', '1');

  await greetingButton.click();
  await expect.poll(() => spoken(panel)).toHaveLength(1);
  expect((await spoken(panel))[0]).toContain('今日は早いね');
  await expect(greetingButton).toHaveAccessibleName('停止朗讀');
  // 唸的時候滑鼠離開那句，停止鈕還在，按得到
  await panel.mouse.move(1, 1);
  await expect(greetingButton).toHaveCSS('opacity', '1');

  // 按別句：停掉這句、改唸那句
  await other.hover();
  await other.getByRole('button', { name: '朗讀這一句' }).click();
  await expect.poll(() => spoken(panel)).toHaveLength(2);
  await expect(other.locator('.read-aloud')).toHaveAccessibleName('停止朗讀');
  await expect(greetingButton).toHaveAccessibleName('朗讀這一句');

  // 唸完自動恢復
  await finishSpeaking(panel);
  await expect(other.locator('.read-aloud')).toHaveAccessibleName('朗讀這一句');
});
