/**
 * debug:activate 怎麼啟動（scripts/debug-drive.ts、#429）：先真的點圖示，打開真正的側邊欄，跟讀者一樣。
 * 點不到（Chrome 太舊沒有這個 CDP 方法，或不讓點）就說明原因，改送 test:activate。
 * 外掛沒有 <all_urls> 時（debug:chrome --reader-permissions）test:activate 啟動了也截不到圖，所以不退回。
 */
export async function startByClick({
  click,
  sendActivate,
  allSites,
  log,
}: {
  click: () => Promise<void>;
  sendActivate: () => Promise<void>;
  /** 外掛宣告了 <all_urls>。 */
  allSites: boolean;
  log: (text: string) => void;
}): Promise<'clicked' | 'sent'> {
  try {
    await click();
    return 'clicked';
  } catch (error) {
    const reason = `不能真的點外掛圖示：${(error as Error).message}`;
    if (!allSites) throw new Error(`${reason}。外掛現在是讀者的權限，沒有別的方法啟動；用 npm run debug:chrome 重開瀏覽器再試`, { cause: error });
    log(`${reason}。改送 test:activate，側邊欄開成獨立視窗`);
    await sendActivate();
    return 'sent';
  }
}
