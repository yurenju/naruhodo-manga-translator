/**
 * 朗讀（#379，GLOSSARY 的 Read Aloud）。選語音、一次一句、哪些句子有按鈕是 unit（read-aloud.test.ts、transcript-display.test.ts、
 * hover-aid.test.ts）；這裡測 unit 看不到的：
 * - 側邊欄：滑過才出現、唸的時候滑鼠離開還留著（真的 CSS hover），按鈕接上 side panel 的 speechSynthesis。
 * - 學習模式 tooltip：覆蓋層整層 pointer-events:none，只有朗讀鈕點得到，而且點擊不會穿出 shadow host 傳到網站。
 * speechSynthesis 在 side panel 裡換成假的（addInitScript）；content script 在 isolated world，換不到，tooltip 只測點擊不穿透。
 */
import type { Locator, Page } from '@playwright/test';
import { activateOnMockSite, expect, test } from './fixtures.ts';
import { overlayTexts, pageMode } from './overlay-helpers.ts';

test.use({ viewport: null, fakeTranslator: true });

/** p01 t1：おはよう！今日は早いね */
const GREETING_ZH = '早安！今天好早喔';

interface FakeSpeech {
  __spoken: string[];
  __finishSpeaking: () => void;
}

/** 假的 speechSynthesis：有一個本機日文語音，speak 記下句子，__finishSpeaking 模擬唸完。 */
function fakeSpeechSynthesis(): void {
  const g = globalThis as unknown as FakeSpeech & Record<string, unknown>;
  type Utterance = { text: string; onend: (() => void) | null; onerror: (() => void) | null };
  let current: Utterance | undefined;
  g.__spoken = [];
  g.__finishSpeaking = () => {
    const u = current;
    current = undefined;
    u?.onend?.();
  };
  const voices = [{ name: 'Fake 日本語', lang: 'ja-JP', localService: true, default: true, voiceURI: 'fake-ja' }];
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => voices,
    speak(u: Utterance) {
      g.__spoken.push(u.text);
      current = u;
    },
    cancel() {
      const u = current;
      current = undefined;
      u?.onerror?.();
    },
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(globalThis, 'speechSynthesis', { value: synth, configurable: true });
  Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
    configurable: true,
    value: class {
      onend = null;
      onerror = null;
      voice = null;
      lang = '';
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
  });
}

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

const spoken = (panel: Page) => panel.evaluate(() => (globalThis as unknown as FakeSpeech).__spoken);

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
  await panel.evaluate(() => (globalThis as unknown as FakeSpeech).__finishSpeaking());
  await expect(other.locator('.read-aloud')).toHaveAccessibleName('朗讀這一句');
});

test('學習模式 tooltip：右上角有朗讀鈕，點它不會傳到網站（網站的透明翻頁區疊在上面也一樣）、tooltip 也不換句', async ({ context, sw, extensionId, mockSite }) => {
  const { page, panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  await agreeToDataUse(panel);
  let center: { x: number; y: number } | undefined;
  await expect
    .poll(async () => {
      const text = (await overlayTexts(page)).find((t) => t.text.replace(/\s/g, '') === GREETING_ZH);
      center = text && { x: text.rect.x + text.rect.width / 2, y: text.rect.y + text.rect.height / 2 };
      return center !== undefined;
    })
    .toBe(true);
  await pageMode(panel, '學習').click();
  await page.bringToFront();
  const tooltip = page.locator('[data-naruhodo-overlay] .tip.on');
  await page.mouse.move(1, 1);
  await page.mouse.move(center!.x, center!.y);
  await expect(tooltip).toHaveCount(1);
  await expect(tooltip).toContainText('今日');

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
  // CI 的 Chromium 不一定有日文語音（那時按鈕是 aria-disabled），點擊一樣不能穿透
  const button = tooltip.locator('.tip-say');
  await expect(button).toHaveAccessibleName('朗讀這一句');
  // 沒有語音時 Playwright 把 aria-disabled 當成不能按：force 跳過這項檢查，滑鼠事件照樣真的送到按鈕的位置
  // （按鈕若沒有 pointer-events，點擊會落到網站的 canvas，下面的斷言就抓得到）
  await button.click({ force: true });
  expect(await page.evaluate(() => (globalThis as unknown as { __siteEvents: string[] }).__siteEvents)).toEqual([]);
  await expect(tooltip).toHaveCount(1);
  await expect(tooltip).toContainText('今日');
});
