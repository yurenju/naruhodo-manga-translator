import type { Result } from '../shared/failure.ts';

/** 測試裡預期成功的呼叫：回傳 value；是失敗就 throw，訊息裡印出是哪種失敗。 */
export async function value<T>(result: Result<T, unknown> | Promise<Result<T, unknown>>): Promise<T> {
  const r = await result;
  if (!r.ok) throw new Error(`預期成功，卻是 ${JSON.stringify(r.error)}`);
  return r.value;
}
