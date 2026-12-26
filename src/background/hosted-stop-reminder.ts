/**
 * 內建翻譯即將停止的提醒（#412）：狀態面板一天最多一次，所有分頁一起算。存最後提醒的那一天在 chrome.storage.local。
 */
import { isHostedStopped, reminderDay } from '../shared/hosted-stop.ts';
import type { TranslationMode } from '../shared/translation-mode.ts';

const KEY = 'hostedStopReminder';

export interface ReminderStore {
  get(): Promise<unknown>;
  set(day: string): Promise<void>;
}

const chromeStore: ReminderStore = {
  get: async () => (await chrome.storage.local.get(KEY))[KEY],
  set: (day) => chrome.storage.local.set({ [KEY]: day }),
};

/** 要不要提醒：只給還在用內建翻譯的讀者；停止之後狀態面板直接說已停止。 */
export const remindsHostedStop = (mode: TranslationMode, now: number): boolean => mode === 'hosted' && !isHostedStopped(now);

/** 兩個分頁同時問：排隊，只有第一個拿到。 */
let last: Promise<unknown> = Promise.resolve();

/** 今天還沒提醒過就回 true，並記下今天。 */
export function claimHostedStopReminder(now: number, store: ReminderStore = chromeStore): Promise<boolean> {
  const claim = last.then(async () => {
    const today = reminderDay(now);
    if ((await store.get()) === today) return false;
    await store.set(today);
    return true;
  });
  // 這一次讀寫失敗不擋住下一次；錯誤由這一次的呼叫端處理
  last = claim.catch(() => false);
  return claim;
}
