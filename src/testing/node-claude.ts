/**
 * 在 Node 直接呼叫 Claude 的 ClaudeDeps（`npm run report:replay`、smoke 測試共用）：全域 fetch、setTimeout、performance.now()。
 * 一律經 AI Gateway（ADR 0019），Anthropic key 由 gateway 保管（ADR 0020），這裡不需要：沒設好 NARUHODO_ANTHROPIC_BASE_URL、NARUHODO_AIG_TOKEN 就丟出說明，不直接打 api.anthropic.com。
 * 要記錄回應的 smoke 測試可以換掉 fetch。
 */
import type { ClaudeDeps } from '../offscreen/claude-translator.ts';
import { anthropicEndpoint } from './test-api-key.ts';

export function nodeClaudeDeps(fetchImpl: ClaudeDeps['fetch'] = (url, init) => fetch(url, init)): ClaudeDeps {
  return {
    endpoint: anthropicEndpoint(process.env),
    fetch: fetchImpl,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => performance.now(),
  };
}
