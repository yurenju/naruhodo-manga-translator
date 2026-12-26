/**
 * 翻譯模式（spec #86）：全域設定，Hosted Translation（送到 Naruhodo 的 Worker）或 Own API Key（讀者自己的 key 直接打 Anthropic）。
 * 由讀者明確選，不會自動切換。存在 chrome.storage.local；SW 每次排 LLM 工作前讀，side panel 的設定區讀寫。
 *
 * 安裝或更新時 SW 寫入（background/install.ts）：一律是 Own API Key；已經選過的不動，所以更新前用 Hosted Translation 的還是 Hosted Translation。
 * 還沒有值＝#93 以前裝的、還沒處理過更新（e2e build 不處理安裝事件，也是這樣）：當作 Own API Key，跟舊版一樣。
 */
import { watchLocal } from './watch-local.ts';

export type TranslationMode = 'hosted' | 'ownKey';

export const DEFAULT_TRANSLATION_MODE: TranslationMode = 'ownKey';

const KEY = 'translationMode';

const parse = (value: unknown): TranslationMode => (value === 'hosted' ? 'hosted' : DEFAULT_TRANSLATION_MODE);

export async function loadTranslationMode(): Promise<TranslationMode> {
  const stored = await chrome.storage.local.get(KEY);
  return parse(stored[KEY]);
}

/** 安裝或更新時已經決定過翻譯模式了沒（決定過就不再動，讀者自己選的不會被更新蓋掉）。 */
export async function isTranslationModeSet(): Promise<boolean> {
  return (await chrome.storage.local.get(KEY))[KEY] !== undefined;
}

export function saveTranslationMode(mode: TranslationMode): Promise<void> {
  return chrome.storage.local.set({ [KEY]: mode });
}

/** 先讀一次目前的翻譯模式，之後每次變更都呼叫 onChange；回傳取消監聽。 */
export const watchTranslationMode = (onChange: (mode: TranslationMode) => void) => watchLocal(KEY, parse, onChange);
