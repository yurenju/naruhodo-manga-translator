import type { TestConfig } from '../shared/messages.ts';

/**
 * e2e build 才有：測試設定存一份在 chrome.storage.session。測試關掉 SW 之後它自己醒來（#430），沒有人會再設定一次。
 * 自己一個模組：正式 build 只留下 `if (false)` 裡的呼叫，這裡的程式不會打包進去（scripts/build.test.ts）。
 */
const KEY = 'testConfig';

/** SW 重新啟動時讀回來；瀏覽器剛開、還沒設定過是 undefined。 */
export async function readTestConfig(): Promise<TestConfig | undefined> {
  return (await chrome.storage.session.get<{ [KEY]?: TestConfig }>(KEY))[KEY];
}

export const saveTestConfig = (config: TestConfig): Promise<void> => chrome.storage.session.set({ [KEY]: config });
