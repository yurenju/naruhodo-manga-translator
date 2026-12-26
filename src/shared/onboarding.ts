/**
 * 全頁 onboarding（#93、#410）的進度，存在 chrome.storage.local。
 * SW 在安裝／更新時寫（background/install.ts），onboarding 頁每走一步寫，side panel 讀：
 * 沒做完就只顯示「完成設定」，按了打開 onboarding、回到停下來的那一步。
 */
import type { RequestedStep } from './onboarding-step.ts';
import { watchLocal } from './watch-local.ts';

/**
 * onboarding 的步驟：說明（intro）→ 設定 API Key（ownKey）→ 試翻一頁（tutorial）；skipped＝選了「先不設定，只看原文和讀音」。
 * 不在步驟裡、只處理一件事的畫面：signIn＝內建翻譯的現有帳號重新登入，consent＝還登入著、只補同意資料使用說明，
 * return＝解決後的「回到漫畫」（沒有漫畫分頁時是「可以關掉這個分頁」）。
 */
export type OnboardingStep = 'intro' | 'ownKey' | 'tutorial' | 'skipped' | 'signIn' | 'consent' | 'return';

/**
 * 進度：停在哪一步，done＝設定完成（存好自己的 key，或選了先不設定；第 3 步只是教學）。
 * 沒有值＝#93 以前就裝好的外掛（e2e build 預設也是），當作完成。
 */
export type OnboardingProgress = 'intro' | 'ownKey' | 'done';

const PROGRESS_KEY = 'onboarding';
/** true＝選了「先不設定，只看原文和讀音」：點圖示時不再自動打開設定 API Key 的畫面。 */
const KEY_SKIPPED_KEY = 'ownKeySkipped';

/** signIn、plan 是 #410 以前的步驟（登入、選擇方案）：更新前停在那裡的讀者從說明重新開始。 */
export function parseProgress(value: unknown): OnboardingProgress {
  if (value === 'signIn' || value === 'plan') return 'intro';
  return value === 'intro' || value === 'ownKey' ? value : 'done';
}

export type { RequestedStep };

const REQUESTED: readonly RequestedStep[] = ['signIn', 'consent', 'plan', 'ownKey'];

/** 開 onboarding 當下的帳號狀態：signedIn＝有內建翻譯的 token，consented＝同意了目前版本的內建翻譯說明。 */
export interface StartState {
  signedIn: boolean;
  consented: boolean;
}

/**
 * onboarding 頁從哪一步開始：沒指定就回到停下來的那一步。指定「登入」「補同意」的是現有帳號：
 * 沒登入先登入，還登入著只差同意就只補同意，都好了就直接「回到漫畫」。
 */
export function startStep(progress: OnboardingProgress, { signedIn, consented }: StartState, requested?: RequestedStep): OnboardingStep {
  if (requested === 'ownKey') return 'ownKey';
  if (requested === undefined) return progress === 'done' ? 'intro' : progress;
  if (!signedIn) return 'signIn';
  return consented ? 'return' : 'consent';
}

/** 網址的 query：step＝從哪一步開始，from＝點圖示的那個漫畫分頁（完成後「回到漫畫」切回去）。 */
export function onboardingQuery(step?: RequestedStep, from?: number): string {
  const params = new URLSearchParams();
  if (step) params.set('step', step);
  if (from !== undefined) params.set('from', String(from));
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function onboardingRequest(search: string): { step?: RequestedStep; from?: number } {
  const params = new URLSearchParams(search);
  const step = params.get('step') as RequestedStep | null;
  const from = Number(params.get('from') ?? NaN);
  return { ...(step && REQUESTED.includes(step) ? { step } : {}), ...(Number.isInteger(from) ? { from } : {}) };
}

/** 外掛自己的 onboarding 頁。 */
export function onboardingUrl(step?: RequestedStep, from?: number): string {
  return chrome.runtime.getURL(`onboarding.html${onboardingQuery(step, from)}`);
}

export async function loadOnboarding(): Promise<OnboardingProgress> {
  return parseProgress((await chrome.storage.local.get(PROGRESS_KEY))[PROGRESS_KEY]);
}

export function saveOnboarding(progress: OnboardingProgress): Promise<void> {
  return chrome.storage.local.set({ [PROGRESS_KEY]: progress });
}

export const watchOnboarding = (onChange: (progress: OnboardingProgress) => void) => watchLocal(PROGRESS_KEY, parseProgress, onChange);

export async function loadKeySkipped(): Promise<boolean> {
  return (await chrome.storage.local.get(KEY_SKIPPED_KEY))[KEY_SKIPPED_KEY] === true;
}

export function saveKeySkipped(skipped: boolean): Promise<void> {
  return chrome.storage.local.set({ [KEY_SKIPPED_KEY]: skipped });
}
