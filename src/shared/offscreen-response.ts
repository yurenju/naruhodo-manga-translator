/**
 * offscreen document 與 service worker 之間的回應（spec #348「跨 context 的回應」）：失敗時傳 Failure，不傳字串，
 * SW 收到後用 cause 把 offscreen 原本的錯誤接回去，DevTools 看得到原本出錯的那一行。
 * 兩端是同一次 build 一起發布的，形狀可以直接改。
 */
import { fromFailure, toFailure } from './errors.ts';
import type { FailedResponse } from './failure.ts';

/** offscreen 那一端：work 成功就送 toResponse 的結果，失敗就送 Failure。 */
export function respond<T, R>(work: Promise<T>, toResponse: (value: T) => R, sendResponse: (response: R | FailedResponse) => void): Promise<void> {
  return work.then(
    (value) => sendResponse(toResponse(value)),
    (e: unknown) => sendResponse({ error: toFailure(e) }),
  );
}

function isFailed(response: object): response is FailedResponse {
  return 'error' in response;
}

/**
 * service worker 那一端：成功的回應原樣交回；失敗就 throw `<step>失敗`，cause 是 offscreen 原本的錯誤。
 * 讀者看到的文字用 readerMessage（errors.ts）取原本的 message，不會變成「<step>失敗」。
 */
export function unwrap<T extends object>(response: T | FailedResponse, step: string): T {
  if (isFailed(response)) throw new Error(`${step}失敗`, { cause: fromFailure(response.error) });
  return response;
}
