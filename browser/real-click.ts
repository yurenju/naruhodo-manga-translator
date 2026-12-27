/**
 * 真的點外掛圖示，並讀 Chrome 打開的真正側邊欄（#428）。側邊欄不是分頁，Playwright 的 context.pages() 裡沒有它，
 * 所以用 CDP attach 上去執行程式。
 */
import type { BrowserContext, Page } from '@playwright/test';
import { clickExtensionIcon, type Send } from '../scripts/icon-click.ts';

export interface RealClick {
  /** 點 page 那個分頁上的外掛圖示（開始或停止）。 */
  click(page: Page): Promise<void>;
  /** 真正的側邊欄上看得到的文字；沒有打開是 undefined。 */
  panelText(): Promise<string | undefined>;
  send: Send;
}

export async function realClick(context: BrowserContext, extensionId: string): Promise<RealClick> {
  const session = await context.browser()!.newBrowserCDPSession();
  // Playwright 的型別沒有 Extensions 這個 domain
  const send = session.send.bind(session) as Send;
  let nextId = 1;
  const pending = new Map<number, (result: any) => void>();
  session.on('Target.receivedMessageFromTarget', ({ message }) => {
    const { id, result, error } = JSON.parse(message);
    pending.get(id)?.(result ?? { exceptionDetails: error });
    pending.delete(id);
  });

  return {
    send,
    click: (page) => clickExtensionIcon(send, extensionId, page.url()),
    async panelText() {
      const { targetInfos } = await send('Target.getTargets');
      const panel = targetInfos.find((t: { url: string }) => t.url.startsWith(`chrome-extension://${extensionId}/sidepanel.html`));
      if (!panel) return undefined;
      // Playwright 的 session 不能切到 flatten 的子 session，用舊的包一層訊息的方式
      const { sessionId } = await send('Target.attachToTarget', { targetId: panel.targetId, flatten: false });
      const id = nextId++;
      const answer = new Promise<any>((resolve) => pending.set(id, resolve));
      const params = { expression: 'document.body.innerText', returnByValue: true };
      await send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method: 'Runtime.evaluate', params }) });
      const { result, exceptionDetails } = await answer;
      await send('Target.detachFromTarget', { sessionId });
      if (exceptionDetails) throw new Error(`讀不到側邊欄：${JSON.stringify(exceptionDetails)}`);
      return result.value as string;
    },
  };
}
