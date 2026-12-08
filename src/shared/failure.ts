/**
 * 跨 context 的錯誤描述（spec #348）。只有型別、沒有任何 import：messages.ts 會被 worker 的 tsconfig 間接讀到，
 * 這裡不能拉進 errors.ts 那些依賴 DOM／chrome 型別的程式碼。轉換用 errors.ts 的 toFailure／fromFailure。
 */

/** 預期中的失敗用的回傳值（CODING_STANDARDS.md「錯誤處理」）；建構用 errors.ts 的 ok／err。 */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

/** 非預期錯誤的可序列化描述：能傳過 chrome.runtime.sendMessage。等到有接收端需要依種類分支，再新增 kind。 */
export interface Failure {
  kind: 'unexpected';
  name: string;
  message: string;
  stack?: string;
}

/** 失敗的回應。messages.ts 的各種 *Response 都用它當失敗的那一半（shared/offscreen-response.ts）。 */
export interface FailedResponse {
  error: Failure;
}
