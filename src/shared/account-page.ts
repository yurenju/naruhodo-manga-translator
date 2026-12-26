/**
 * 帳號與訂閱（#213）的網址：設定頁「翻譯與帳號」底下的子畫面 settings.html#account（#326）。
 * 右鍵選單「帳號與訂閱」與設定的「管理帳號與訂閱」打開。from＝從漫畫來（「回到漫畫」切回去）。
 * 舊的 account.html 只剩轉址到這裡（已經開著或被記下來的分頁不會壞掉）。
 */
export function accountQuery(from?: number): string {
  return from === undefined ? '' : `?from=${from}`;
}

export function accountRequest(search: string): { from?: number } {
  const from = Number(new URLSearchParams(search).get('from') ?? NaN);
  return Number.isInteger(from) ? { from } : {};
}

/** 帳號與訂閱的路徑（相對外掛根目錄）：query 在 hash 前面，設定頁用 location.search 讀 from。 */
export const accountPath = (from?: number): string => `settings.html${accountQuery(from)}#account`;

/** 外掛自己的帳號與訂閱。 */
export function accountUrl(): string {
  return chrome.runtime.getURL(accountPath());
}

/** true＝圖示的右鍵選單不放「帳號與訂閱」：停止接受新帳號之後才安裝的讀者（#410）。更新來的讀者可能有帳號，照舊。 */
const MENU_HIDDEN_KEY = 'accountMenuHidden';

export async function loadAccountMenuHidden(): Promise<boolean> {
  return (await chrome.storage.local.get(MENU_HIDDEN_KEY))[MENU_HIDDEN_KEY] === true;
}

export function hideAccountMenu(): Promise<void> {
  return chrome.storage.local.set({ [MENU_HIDDEN_KEY]: true });
}
