/**
 * 真實 API smoke test 用的 key（spec #27 第 12 節第 4 層）：只看環境變數 NARUHODO_ANTHROPIC_KEY，
 * 由 `npm run smoke` 經過 `op run`（scripts/with-op.ts）從 1Password 放進來，硬碟上沒有（#175）。
 * Docker Sandbox 裡則是 sbx custom secret 的佔位值，sbx proxy 在送往 AI Gateway 時換成真的 key（docs/agents/sbx-setup.md）。
 * 跟它一起用的 gateway 設定（anthropicEndpoint）兩邊都是同一組環境變數。
 * 不用 ANTHROPIC_API_KEY（Claude Code 自己用它登入）。
 * key 只在測試程序裡用，不印出、不寫進 log 與報告。
 */
import { gatewayEndpoint, type ClaudeEndpoint } from '../offscreen/claude-translator.ts';

export const TEST_API_KEY_ENV = 'NARUHODO_ANTHROPIC_KEY';

type Env = Record<string, string | undefined>;

export function readTestApiKey(): string | undefined {
  return process.env[TEST_API_KEY_ENV]?.trim() || undefined;
}

export const GATEWAY_URL_ENV = 'NARUHODO_ANTHROPIC_BASE_URL';
export const GATEWAY_TOKEN_ENV = 'NARUHODO_AIG_TOKEN';

/**
 * 本地開發與測試的 Claude 呼叫一律經 AI Gateway（ADR 0019）：缺了哪個變數就回傳給開發者看的說明，設好了是 undefined。
 *   NARUHODO_ANTHROPIC_BASE_URL   gateway 的 Anthropic 前綴（https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic）
 *   NARUHODO_AIG_TOKEN            gateway token，送成 cf-aig-authorization: Bearer <它>
 */
export function gatewayProblem(env: Env): string | undefined {
  const missing = [GATEWAY_URL_ENV, GATEWAY_TOKEN_ENV].filter((name) => !env[name]?.trim());
  if (missing.length === 0) return undefined;
  return `沒有 ${missing.join('、')}：本地開發與測試的 Claude 呼叫一律經 AI Gateway，不直接打 api.anthropic.com（ADR 0019）。設定方式見 docs/agents/testing.md。`;
}

/**
 * 本地呼叫 Claude 要的三個值（key、gateway 網址、gateway token）缺了什麼（給開發者看的說明）；三個都在是 undefined。
 * 不分作業系統：都在就直接用（Docker Sandbox：sbx 的佔位值），少一個就改在 op run 底下從 ~/.config/naruhodo/op.env 拿（scripts/with-op.ts）。
 */
export function localClaudeMissing(env: Env): string | undefined {
  return env[TEST_API_KEY_ENV]?.trim() ? gatewayProblem(env) : `沒有 ${TEST_API_KEY_ENV}（Claude key）。${gatewayProblem(env) ?? ''}`;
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
