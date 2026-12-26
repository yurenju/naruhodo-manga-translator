/**
 * 本地開發與測試（debug build、e2e build 的 browser smoke、worker:dev、report:replay、smoke）呼叫 Claude 的設定：
 * 只看 NARUHODO_ANTHROPIC_BASE_URL 與 NARUHODO_AIG_TOKEN 這兩個環境變數。Anthropic key 存在 AI Gateway（ADR 0020），本地沒有。
 * token 由 `op run`（scripts/with-op.ts）從 1Password 放進來；Docker Sandbox 與雲端環境裡是佔位值，
 * 它們的 proxy 在送往 gateway 時換成真的（docs/agents/sbx-setup.md、docs/agents/cloud-setup.md）。
 * token 不印出、不寫進 log 與報告。
 */
import { gatewayEndpoint, type ClaudeEndpoint } from '../offscreen/claude-translator.ts';

type Env = Record<string, string | undefined>;

/**
 * 外掛的 Own API Key 模式要有一把 key 才會翻譯，經 gateway 時填這個（debug:chrome 的自動設定、browser smoke）。
 * 它不會送出去（claude-translator.ts：有 endpoint 就不送 x-api-key）。
 */
export const KEY_HELD_BY_GATEWAY = 'key-is-in-ai-gateway';

export const GATEWAY_URL_ENV = 'NARUHODO_ANTHROPIC_BASE_URL';
export const GATEWAY_TOKEN_ENV = 'NARUHODO_AIG_TOKEN';

/**
 * 本地開發與測試的 Claude 呼叫一律經 AI Gateway（ADR 0019）：缺了哪個變數就回傳給開發者看的說明，設好了是 undefined。
 * 不分作業系統：都在環境裡就直接用，少一個就改在 op run 底下從 ~/.config/naruhodo/op.env 拿（scripts/with-op.ts）。
 *   NARUHODO_ANTHROPIC_BASE_URL   gateway 的 Anthropic 前綴（https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic）
 *   NARUHODO_AIG_TOKEN            gateway token，送成 cf-aig-authorization: Bearer <它>
 */
export function gatewayProblem(env: Env): string | undefined {
  const missing = [GATEWAY_URL_ENV, GATEWAY_TOKEN_ENV].filter((name) => !env[name]?.trim());
  if (missing.length === 0) return undefined;
  return `沒有 ${missing.join('、')}：本地開發與測試的 Claude 呼叫一律經 AI Gateway，不直接打 api.anthropic.com（ADR 0019）。設定方式見 docs/agents/testing.md。`;
}

/** gateway 的網址與 token（已去空白）；沒設好就丟出 gatewayProblem 的說明。 */
function readGateway(env: Env): { baseUrl: string; token: string } {
  const problem = gatewayProblem(env);
  if (problem) throw new Error(problem);
  return { baseUrl: env[GATEWAY_URL_ENV]!.trim(), token: env[GATEWAY_TOKEN_ENV]!.trim() };
}

/** 本地工具（debug build、e2e build、report:replay、smoke、worker:dev）的 Claude endpoint；沒設好 gateway 就丟出 gatewayProblem 的說明。 */
export function anthropicEndpoint(env: Env): ClaudeEndpoint {
  const { baseUrl, token } = readGateway(env);
  return gatewayEndpoint(baseUrl, token);
}

/** 本機 Worker（env.dev）要的 gateway 設定：同一組值改成 Worker 的名字（worker/wrangler.jsonc 的 secrets.required）。沒設好 gateway 就丟出說明。 */
export function workerGatewaySecrets(env: Env): { CLAUDE_API_BASE_URL: string; CLAUDE_AIG_TOKEN: string } {
  const { baseUrl, token } = readGateway(env);
  return { CLAUDE_API_BASE_URL: baseUrl, CLAUDE_AIG_TOKEN: token };
}
