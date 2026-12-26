/**
 * 安裝與更新（runtime.onInstalled，#93）：決定翻譯模式、onboarding 從哪裡開始、要不要打開 onboarding 分頁。
 * 一律是自備金鑰（#410）：全新安裝打開 onboarding；從還沒有翻譯模式的舊版（#93 以前，只有自備金鑰）更新的維持原樣。
 * 已經決定過翻譯模式（之前的安裝或更新寫過）就不再動：用內建翻譯的讀者更新後還是內建翻譯。
 */
import type { OnboardingProgress } from '../shared/onboarding.ts';
import type { TranslationMode } from '../shared/translation-mode.ts';

export interface InstallPlan {
  translationMode: TranslationMode;
  onboarding: OnboardingProgress;
  /** 自動用新分頁打開 onboarding。 */
  openOnboarding: boolean;
  /** 圖示右鍵選單有沒有「帳號與訂閱」：全新安裝的讀者沒有帳號，不放。 */
  accountMenu: boolean;
}

export function installPlan({
  reason,
  hasKey,
  migrated,
}: {
  reason: `${chrome.runtime.OnInstalledReason}`;
  /** 已經存了 Anthropic API key（舊版只有自備金鑰）。 */
  hasKey: boolean;
  /** chrome.storage 裡已經有翻譯模式。 */
  migrated: boolean;
}): InstallPlan | undefined {
  if (reason === 'install') return { translationMode: 'ownKey', onboarding: 'intro', openOnboarding: true, accountMenu: false };
  if (reason !== 'update' || migrated) return undefined;
  // 舊版沒設定過 key 的讀者本來就不能翻：side panel 請他完成設定；更新是背景發生的，不主動開分頁
  return { translationMode: 'ownKey', onboarding: hasKey ? 'done' : 'intro', openOnboarding: false, accountMenu: true };
}
