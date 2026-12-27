/** 假的 `chrome`（fixtures.ts）自己的測試：content script 用到它沒有的 API 時不能安靜地通過。 */
import { expect, test } from './fixtures.ts';

test('用到傳訊息和存設定以外的 API：當場丟錯，錯誤被接住也留下紀錄', async ({ openTab, mockSite }) => {
  const tab = await openTab(mockSite.singlePageUrl('p01-basic', 430));

  const messages = await tab.page.evaluate(() => {
    const attempt = (use: () => unknown) => {
      try {
        use();
        return 'ok';
      } catch (e) {
        return (e as Error).message;
      }
    };
    return [attempt(() => chrome.tabs?.query), attempt(() => chrome.storage.session), attempt(() => chrome.storage.local.set)];
  });

  expect(messages).toEqual(['假的 chrome 沒有 chrome.tabs', '假的 chrome 沒有 chrome.storage.session', 'ok']);
  // 沒拿走的話，這一題會在結束時失敗
  expect(await tab.takeUnsupported()).toEqual(['chrome.tabs', 'chrome.storage.session']);
});
