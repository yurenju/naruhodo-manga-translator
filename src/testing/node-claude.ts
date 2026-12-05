/**
 * 在 Node 直接呼叫 Claude 的 ClaudeDeps（`npm run report:replay`、smoke 測試共用）：全域 fetch、setTimeout、performance.now()。
 * key 由呼叫端從 op run 放進的環境變數讀（test-api-key.ts），這裡不印出。
 * 要記錄回應的 smoke 測試可以換掉 fetch。
 */
import type { ClaudeDeps } from '../offscreen/claude-translator.ts';

export function nodeClaudeDeps(apiKey: string, fetchImpl: ClaudeDeps['fetch'] = (url, init) => fetch(url, init)): ClaudeDeps {
  return {
    apiKey,
    fetch: fetchImpl,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => performance.now(),
  };
}
