/** 朗讀測試用的假 speechSynthesis（Read Aloud，#379）：側邊欄與學習模式 tooltip 的測試共用。 */
import type { Page } from '@playwright/test';

interface FakeSpeech {
  __spoken: string[];
  __finishSpeaking: () => void;
}

/** 假的 speechSynthesis：有一個本機日文語音，speak 記下句子，__finishSpeaking 模擬唸完。 */
export function fakeSpeechSynthesis(): void {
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

/** 到目前為止唸過的句子。 */
export const spoken = (page: Page) => page.evaluate(() => (globalThis as unknown as FakeSpeech).__spoken);

/** 模擬目前這一句唸完。 */
export const finishSpeaking = (page: Page) => page.evaluate(() => (globalThis as unknown as FakeSpeech).__finishSpeaking());
