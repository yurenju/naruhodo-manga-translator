/**
 * 錯誤處理的共用工具（spec #348、CODING_STANDARDS.md「錯誤處理」）。四條慣例：
 *
 * 1. 預期中的失敗用回傳值（Result 或 discriminated union）表示，非預期的錯誤才 throw。
 * 2. 每個 context 只在邊界接非預期的錯誤，接到後呼叫 reportUnexpected。每個入口都先 installErrorBoundary，
 *    沒人接的錯誤至少會出現在 chrome://extensions 的錯誤頁與 debug trace。
 * 3. 跨 context 的錯誤傳 Failure（toFailure），不傳字串；接收端用 cause 接回去（fromFailure）。
 * 4. 不等結果用 detach，故意忽略用 ignoreFailure，不用 `void` 或 `.catch(() => {})`。
 *
 * 改到還在用舊寫法的檔案時，順便改成新寫法（舊寫法的清單在 CODING_STANDARDS.md）。
 */
import type { TraceContext } from './debug-trace.ts';
import type { Failure } from './failure.ts';
import { createTrace } from './trace.ts';

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export type { Failure } from './failure.ts';

/** 長得像 Error 就當 Error：別的 realm（offscreen、iframe）來的 Error，instanceof 認不出來。 */
function isErrorLike(e: unknown): e is { name: string; message: string; stack?: unknown } {
  return typeof e === 'object' && e !== null && typeof (e as Error).name === 'string' && typeof (e as Error).message === 'string';
}

/** 不是 Error 的值也看得出原本是什麼（JSON.stringify 對 undefined 回傳 undefined、對循環參照會 throw）。 */
function describe(e: unknown): string {
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e) ?? String(e);
  } catch {
    return String(e);
  }
}

/** 把任何被 throw／reject 的值轉成 Failure，保留 name、message、stack。 */
export function toFailure(e: unknown): Failure {
  if (!isErrorLike(e)) return { kind: 'unexpected', name: 'NonError', message: describe(e) };
  const failure: Failure = { kind: 'unexpected', name: e.name, message: e.message };
  if (typeof e.stack === 'string') failure.stack = e.stack;
  return failure;
}

/**
 * 在接收端把 Failure 還原成 Error，保留原本的 name 和 stack。呼叫端再用
 * `new Error('<哪個步驟>失敗', { cause: fromFailure(failure) })` 接起來，DevTools 就看得到原本出錯的那一行。
 */
export function fromFailure(f: Failure): Error {
  const error = new Error(f.message);
  error.name = f.name;
  // 沒有原本的 stack 時，也不要留下指到這裡的 stack：那會讓人以為錯誤是在這裡發生的。
  error.stack = f.stack ?? `${f.name}: ${f.message}`;
  return error;
}

/**
 * 給讀者看的錯誤文字（side panel 的 translateError、Page 的 error 狀態）。順著 cause 找到最原本的錯誤，
 * 用它的 message：`<哪個步驟>失敗` 是給開發者在 DevTools 看的，讀者看到的維持原本發生了什麼。
 */
export function readerMessage(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  let root: Error = e;
  while (root.cause instanceof Error) root = root.cause;
  return root.message;
}

/** 這個 realm（service worker、offscreen、content script、各 UI 頁面）是哪個 context；installErrorBoundary 設定。 */
let boundary: TraceContext | undefined;

/**
 * 接到非預期的錯誤：一律 console.error（正式版也看得到，會進 chrome://extensions 的錯誤頁），
 * debug build 另外寫進 trace，`npm run debug:summary` 讀得到。
 */
export function reportUnexpected(ctx: TraceContext, e: unknown, label: string): void {
  console.error(`[${ctx}] ${label}:`, e);
  // createTrace 在正式與 e2e build 是空函式，debug-trace.ts 不會被打包進來（scripts/build.test.ts）
  createTrace(ctx)('unexpected', { label, failure: toFailure(e) });
}

/**
 * 每個 context 的入口最先呼叫：註冊 error 與 unhandledrejection，沒人接的錯誤交給 reportUnexpected；
 * 之後這個 realm 裡 detach 的失敗也標上 ctx。target 預設是這個 realm 的全域物件（self／window），測試才換掉。
 * content script 跑在 isolated world，Chrome 只把同一個 world 的錯誤事件派給它，不會收到頁面自己的錯誤。
 * 預設值要轉型：Worker 也會 import 這個檔案（為了 ignoreFailure），Workers 的型別裡 globalThis 不是 EventTarget。
 */
export function installErrorBoundary(ctx: TraceContext, target: EventTarget = globalThis as EventTarget): void {
  boundary = ctx;
  target.addEventListener('error', (event) => {
    const { error, message } = event as ErrorEvent;
    // 跨來源 script 的錯誤只有 'Script error.'，沒有 error 物件
    reportUnexpected(ctx, error ?? message, '沒人接的例外');
  });
  target.addEventListener('unhandledrejection', (event) => {
    reportUnexpected(ctx, (event as PromiseRejectionEvent).reason, '沒人接的 rejection');
  });
}

/** 不等結果，但失敗時要記錄。label 寫這個 Promise 在做什麼。 */
export function detach(p: Promise<unknown>, label: string): void {
  p.catch((e: unknown) => {
    if (boundary) reportUnexpected(boundary, e, label);
    else console.error(`${label}:`, e);
  });
}

/**
 * 明確忽略失敗：失敗時拿到 undefined，永遠不會 reject。reason 寫為什麼可以忽略；runtime 用不到它，
 * 是給 review 看、給 grep 找的。
 */
// oxlint-disable-next-line eslint/no-unused-vars -- reason 只給 review 與 grep 看，runtime 不用
export function ignoreFailure<T>(p: Promise<T>, _reason: string): Promise<T | undefined> {
  return p.catch(() => undefined);
}
