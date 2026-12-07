import { ignoreFailure } from '../src/shared/errors.ts';

/**
 * debug Chrome（scripts/debug-chrome.ts）的 CDP 小工具：一條 browser 層級的連線、在 target 裡執行程式、找這個外掛。
 * debug:chrome、debug:drive、debug:find 與自動設定（scripts/debug-provision.ts）共用。
 */

export const EXTENSION_NAME = 'Naruhodo (debug)';

interface CdpMessage {
  id?: number;
  method?: string;
  params?: any;
  result?: any;
  error?: { message: string };
  sessionId?: string;
}

/** 最小的 CDP client：一條 browser 層級的 WebSocket，flatten 模式下各 target 用 sessionId 區分。 */
export async function connectCdp(port: number) {
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error(`連不上 ${webSocketDebuggerUrl}`)), { once: true });
  });
  let nextId = 1;
  const pending = new Map<number, { resolve(result: any): void; reject(e: Error): void }>();
  const listeners: ((message: CdpMessage) => void)[] = [];
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as CdpMessage;
    if (message.id !== undefined) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter?.reject(new Error(message.error.message));
      else waiter?.resolve(message.result);
    } else for (const listener of listeners) listener(message);
  });
  return {
    send(method: string, params: object = {}, sessionId?: string): Promise<any> {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
    on(listener: (message: CdpMessage) => void) {
      listeners.push(listener);
    },
    closed: new Promise<void>((resolve) => ws.addEventListener('close', () => resolve())),
    close: () => ws.close(),
  };
}

export type Cdp = Awaited<ReturnType<typeof connectCdp>>;

export async function isListening(port: number): Promise<boolean> {
  return fetch(`http://127.0.0.1:${port}/json/version`).then(
    (r) => r.ok,
    () => false,
  );
}

/** attach 到一個 target，在它的 main world 執行可 await 的運算式。 */
export async function attachPage(cdp: Cdp, targetId: string) {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  return async (expression: string): Promise<any> => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
}

/** 頁面載入、視窗出現、side panel 顯示「已啟動」各自最多等多久。 */
export const WAIT_MS = 10_000;

/** 等條件成立；waitMs 內沒成立就回傳 false。 */
export async function poll(check: () => Promise<boolean>, intervalMs = 200, waitMs = WAIT_MS): Promise<boolean> {
  for (let i = 0; i < waitMs / intervalMs; i++) {
    // 還沒好（例如頁面還在載入、context 換掉）會丟錯，當成條件不成立、下一輪再試
    if ((await ignoreFailure(check(), '條件還不能判斷，下一輪再試')) === true) return true;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

/**
 * 在背景開一個 chrome://extensions 分頁，找到這個外掛後執行 body（裡面可以用 extension，回傳值要能 JSON 化）。
 * 不靠外掛自己的 SW：SW 閒置時會被停掉、不在 target 清單裡。外掛還沒載入（第一次使用）時回傳 null。
 */
export async function evalInExtensionsPage(cdp: Cdp, body: string, errorPrefix: string): Promise<unknown> {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'chrome://extensions', background: true });
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const expression = `(async () => {
      for (let i = 0; i < 50 && !chrome.developerPrivate; i++) await new Promise((r) => setTimeout(r, 100));
      const extension = (await chrome.developerPrivate.getExtensionsInfo()).find((e) => e.name === ${JSON.stringify(EXTENSION_NAME)});
      if (!extension) return null;
      ${body}
    })()`;
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(`${errorPrefix}：${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value;
  } finally {
    await ignoreFailure(cdp.send('Target.closeTarget', { targetId }), '分頁可能已經被關掉了');
  }
}

/** debug 版外掛的 id（chrome-extension://<id>）；還沒載入時回傳 undefined。 */
export async function extensionId(cdp: Cdp): Promise<string | undefined> {
  const id = await evalInExtensionsPage(cdp, 'return extension.id;', '查外掛 id 失敗');
  return typeof id === 'string' ? id : undefined;
}

/**
 * 用一個背景分頁當外掛 context（沒有 tabId 的 side panel 只會顯示提示），拿 chrome.tabs、chrome.windows、chrome.runtime。
 * 它送出的訊息也會叫醒閒置的 SW；trace 裡因此會多一個沒有 tabId 的 sidepanel.html，body 結束就關掉。
 */
export async function withExtensionPage<T>(cdp: Cdp, origin: string, body: (evaluate: (expression: string) => Promise<any>) => Promise<T>): Promise<T> {
  const { targetId } = await cdp.send('Target.createTarget', { url: `${origin}/sidepanel.html`, background: true });
  try {
    const evaluate = await attachPage(cdp, targetId);
    // 剛開的分頁先是 about:blank，載入外掛頁面時 context 會換掉；載完才執行，否則會遇到 Execution context was destroyed
    const loaded = `location.origin === ${JSON.stringify(origin)} && document.readyState === 'complete'`;
    if (!(await poll(async () => (await evaluate(loaded)) === true))) throw new Error('外掛頁面沒有載入');
    return await body(evaluate);
  } finally {
    await ignoreFailure(cdp.send('Target.closeTarget', { targetId }), '分頁可能已經被關掉了');
  }
}
