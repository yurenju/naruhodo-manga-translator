/**
 * 真的點外掛圖示，並讀 Chrome 打開的真正側邊欄（#428）。側邊欄不是分頁，Playwright 的 context.pages() 裡沒有它，
 * 所以用 CDP attach 上去執行程式。
 */
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { clickExtensionIcon, type Send } from '../scripts/icon-click.ts';

export interface RealClick {
  /** 點 page 那個分頁上的外掛圖示（開始或停止）。 */
  click(page: Page): Promise<void>;
  /** 真正的側邊欄上看得到的文字；沒有打開（或剛打開、還沒有內容）是 undefined。 */
  panelText(): Promise<string | undefined>;
  /** 在真正的側邊欄裡執行一個運算式；沒有打開是 undefined。 */
  evaluateInPanel(expression: string): Promise<unknown>;
  /** 在現在這個 SW 裡執行一個運算式；沒在跑是 undefined。SW 被關掉再醒來時 Playwright 不會給新的 Worker，所以自己找。 */
  evaluateInServiceWorker(expression: string): Promise<unknown>;
  /** 關掉 SW，跟閒置太久被 Chrome 回收一樣：記憶體裡的東西都不見，有事件時才再醒來。 */
  killServiceWorker(): Promise<void>;
}

/** 外掛現在能不能截目前的分頁（有沒有拿到 activeTab）。會用掉 Chrome 每秒 2 次的截圖額度，不要跟外掛的掃描同時做。 */
export const canCapture = (sw: Worker): Promise<boolean> =>
  sw.evaluate(() => chrome.tabs.captureVisibleTab({ format: 'png' }).then(() => true, () => false));

/** target 或它的 session 已經不在了：不是錯誤，回傳 undefined。其他錯誤照丟。 */
function ifClosed(error: Error): undefined {
  if (!/No (session|target) with given id/i.test(error.message)) throw error;
}

export async function realClick(context: BrowserContext, extensionId: string): Promise<RealClick> {
  const session = await context.browser()!.newBrowserCDPSession();
  // Playwright 的型別沒有 Extensions 這個 domain
  const send = session.send.bind(session) as Send;
  let nextId = 1;
  const pending = new Map<number, { sessionId: string; resolve: (answer: any) => void }>();
  session.on('Target.receivedMessageFromTarget', ({ message }) => {
    const { id, result, error } = JSON.parse(message);
    pending.get(id)?.resolve(result ?? { exceptionDetails: error });
    pending.delete(id);
  });
  // 側邊欄可能在讀它的途中關掉（再點一次圖示就會），那時不會有回覆，當成沒有打開
  session.on('Target.detachedFromTarget', ({ sessionId }) => {
    for (const [id, waiting] of pending) {
      if (waiting.sessionId !== sessionId) continue;
      waiting.resolve(undefined);
      pending.delete(id);
    }
  });

  async function find(path: string): Promise<string | undefined> {
    const { targetInfos } = (await send('Target.getTargets')) as { targetInfos: { targetId: string; url: string }[] };
    return targetInfos.find((t) => t.url.startsWith(`chrome-extension://${extensionId}/${path}`))?.targetId;
  }

  async function evaluate(targetId: string, expression: string): Promise<unknown> {
    // Playwright 的 session 不能切到 flatten 的子 session，用舊的包一層訊息的方式
    const attached = await send('Target.attachToTarget', { targetId, flatten: false }).catch(ifClosed);
    if (attached === undefined) return undefined;
    const { sessionId } = attached;
    const id = nextId++;
    const answer = new Promise<any>((resolve) => pending.set(id, { sessionId, resolve }));
    const message = JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } });
    // 已經關掉的話，上面的 detachedFromTarget 會給 answer 結果
    await send('Target.sendMessageToTarget', { sessionId, message }).catch(ifClosed);
    const answered = await answer;
    if (answered === undefined) return undefined;
    await send('Target.detachFromTarget', { sessionId }).catch(ifClosed);
    const { result, exceptionDetails } = answered;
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
    panelText: () => evaluateIn('sidepanel.html', 'document.body?.innerText') as Promise<string | undefined>,
  };
}
