import { describe, expect, it } from 'vitest';
import { respond, unwrap } from './offscreen-response.ts';

/** chrome.runtime.sendMessage 傳過去的是 JSON 序列化後的值。 */
const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** offscreen 那一端：handler 把結果送回去，回傳實際送出的回應。 */
async function offscreenAnswer<T, R>(work: Promise<T>, toResponse: (value: T) => R): Promise<unknown> {
  let sent: unknown;
  await respond(work, toResponse, (response) => {
    sent = response;
  });
  return overTheWire(sent);
}

describe('跨 context 的回應', () => {
  it('成功時送出 toResponse 的結果，service worker 拆出同一個值', async () => {
    const response = await offscreenAnswer(Promise.resolve(3), (n) => ({ output: n * 2 }));
    expect(unwrap(response as { output: number } | { error: never }, '翻譯')).toEqual({ output: 6 });
  });

  it('offscreen 丟出錯誤時，回應的 error 是 Failure，保留 name、message、stack', async () => {
    const original = new TypeError('模型載入失敗');
    const response = await offscreenAnswer(Promise.reject(original), () => ({ output: 1 }));
    expect(response).toEqual({ error: { kind: 'unexpected', name: 'TypeError', message: '模型載入失敗', stack: original.stack } });
  });

  it('service worker 收到後 throw 的 Error 帶有 cause，cause 的 stack 是 offscreen 原本的 stack', async () => {
    const original = new RangeError('切頁座標超出範圍');
    const response = (await offscreenAnswer(Promise.reject(original), () => ({ output: 1 }))) as { output: number } | { error: never };
    let thrown: unknown;
    try {
      unwrap(response, '切頁');
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('切頁失敗');
    const cause = (thrown as Error).cause as Error;
    expect(cause.name).toBe('RangeError');
    expect(cause.message).toBe('切頁座標超出範圍');
    expect(cause.stack).toBe(original.stack);
  });

  it('不是 Error 的 rejection 也轉成 Failure', async () => {
    const response = await offscreenAnswer(Promise.reject('字串'), () => ({ output: 1 }));
    expect(response).toEqual({ error: { kind: 'unexpected', name: 'NonError', message: '字串' } });
  });
});
