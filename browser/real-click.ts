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
  /** 在真正的側邊欄裡執行一個運算式；沒有打開是 undefined。 */
  evaluateInPanel(expression: string): Promise<unknown>;
  /** 在現在這個 SW 裡執行一個運算式；沒在跑是 undefined。SW 被關掉再醒來時 Playwright 不會給新的 Worker，所以自己找。 */
  evaluateInServiceWorker(expression: string): Promise<unknown>;
  /** 關掉 SW，跟閒置太久被 Chrome 回收一樣：記憶體裡的東西都不見，有事件時才再醒來。 */
  killServiceWorker(): Promise<void>;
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

  async function find(path: string): Promise<string | undefined> {
    const { targetInfos } = (await send('Target.getTargets')) as { targetInfos: { targetId: string; url: string }[] };
    return targetInfos.find((t) => t.url.startsWith(`chrome-extension://${extensionId}/${path}`))?.targetId;
  }

  async function evaluate(targetId: string, expression: string): Promise<unknown> {
    // Playwright 的 session 不能切到 flatten 的子 session，用舊的包一層訊息的方式
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: false });
    const id = nextId++;
    const answer = new Promise<any>((resolve) => pending.set(id, resolve));
    const message = JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } });
    await send('Target.sendMessageToTarget', { sessionId, message });
    const { result, exceptionDetails } = await answer;
    await send('Target.detachFromTarget', { sessionId });
    if (exceptionDetails) throw new Error(`在 ${targetId} 裡執行失敗：${JSON.stringify(exceptionDetails)}`);
    return result.value;
  }

  const evaluateIn = async (path: string, expression: string) => {
    const targetId = await find(path);
    return targetId === undefined ? undefined : evaluate(targetId, expression);
  };

  return {
    click: (page) => clickExtensionIcon(send, extensionId, page.url()),
    evaluateInPanel: (expression) => evaluateIn('sidepanel.html', expression),
    evaluateInServiceWorker: (expression) => evaluateIn('background.js', expression),
    async killServiceWorker() {
      const targetId = await find('background.js');
      if (targetId === undefined) throw new Error('SW 沒在跑，沒有東西可關');
      await send('Target.closeTarget', { targetId });
    },
    panelText: () => evaluateIn('sidepanel.html', 'document.body.innerText') as Promise<string | undefined>,
  };
}
