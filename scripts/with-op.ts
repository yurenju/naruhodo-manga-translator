/**
 * 用 1Password CLI 提供開發用的 Claude key 跑一個指令（#175）：
 *   node scripts/with-op.ts <指令…>   →   op run --env-file ~/.config/naruhodo/op.env -- <指令…>
 *
 * op run 開始時向 1Password 要一次 key 與 AI Gateway token（跳一次授權，開發者因此知道 key 被用了），放進環境變數
 * NARUHODO_ANTHROPIC_KEY、NARUHODO_AIG_TOKEN 交給整棵子行程，指令結束就沒了；值不寫進任何檔案。
 * op.env 在 repo 外，放指向 1Password 的參照（不是值本身）與 gateway 網址（本地的 Claude 呼叫一律經 gateway，ADR 0019），
 * 開發者自己建立；只找這一個路徑。
 * 不分作業系統：三個值都已經在環境裡（Docker Sandbox：sbx custom secret 的佔位值，核准在 host 上，docs/agents/sbx-setup.md）
 * 就不經 op，直接跑指令；少任何一個才走 op run。
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GATEWAY_TOKEN_ENV, GATEWAY_URL_ENV, localClaudeMissing, TEST_API_KEY_ENV } from '../src/testing/test-api-key.ts';
import { parseEnvFile } from './env-file.ts';

export const OP_ENV_FILE = join(homedir(), '.config', 'naruhodo', 'op.env');

const FORMAT = `請建立 ${OP_ENV_FILE}，內容是 1Password 裡測試用 Claude key 與 AI Gateway token 的參照（不是值本身），以及 gateway 的網址（ADR 0019）：
  ${TEST_API_KEY_ENV}=op://<vault>/<item>/<field>
  ${GATEWAY_TOKEN_ENV}=op://<vault>/<item>/<field>
  ${GATEWAY_URL_ENV}=https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/anthropic
或者三個都直接放在環境變數裡（Docker Sandbox 的做法，docs/agents/sbx-setup.md）。`;

/** op.env 的內容（undefined＝檔案不存在）能不能用；不能用時回傳給開發者看的說明。 */
export function opEnvProblem(text: string | undefined): string | undefined {
  if (text === undefined) return `找不到 ${OP_ENV_FILE}。\n${FORMAT}`;
  const env = parseEnvFile(text);
  for (const name of [TEST_API_KEY_ENV, GATEWAY_TOKEN_ENV]) {
    if (!env[name]?.startsWith('op://')) return `${OP_ENV_FILE} 裡沒有 ${name} 的 op:// 參照。\n${FORMAT}`;
  }
  if (!env[GATEWAY_URL_ENV]?.startsWith('https://')) return `${OP_ENV_FILE} 裡沒有 ${GATEWAY_URL_ENV}（https:// 網址）。\n${FORMAT}`;
  return undefined;
}

/** runWithOp 給子行程的標記：已經在 op run 底下還是缺值，就報錯，不再重跑一次。 */
export const UNDER_OP_ENV = 'NARUHODO_UNDER_OP';

/** 用 op run 帶 envFile 跑 command：開始時跳一次 1Password 授權，值只在子行程的環境變數裡；結束時用子行程的 exit code 結束。 */
export function runWithOp(envFile: string, command: string[]): void {
  const child = spawn('op', ['run', '--env-file', envFile, '--', ...command], { stdio: 'inherit', env: { ...process.env, [UNDER_OP_ENV]: '1' } });
  child.on('error', (error: NodeJS.ErrnoException) => {
    console.error(error.code === 'ENOENT' ? '找不到 op（1Password CLI）：https://developer.1password.com/docs/cli/get-started/' : error.message);
    process.exit(1);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

/**
 * 需要的值都已經在環境裡（missing 是 undefined）就回傳 true。不然在 op run 底下重跑 command（跳一次 1Password 授權），回傳 false＝已經交給子行程；
 * 已經在 op run 底下還是缺（op.env 少了東西），或沒有可用的 op.env，就丟出給開發者看的說明，不無限重跑。missing 說明缺了什麼。
 */
export function readyOrRerunUnderOp(missing: string | undefined, command: string[]): boolean {
  if (missing === undefined) return true;
  if (process.env[UNDER_OP_ENV]) throw new Error(missing);
  const problem = opEnvProblem(existsSync(OP_ENV_FILE) ? readFileSync(OP_ENV_FILE, 'utf8') : undefined);
  if (problem) throw new Error(problem);
  runWithOp(OP_ENV_FILE, command);
  return false;
}

/** 不經 op 直接跑 command（key 已經在環境變數裡）；結束時用子行程的 exit code 結束。 */
function runDirect(command: string[]): void {
  const child = spawn(command[0]!, command.slice(1), { stdio: 'inherit', shell: process.platform === 'win32' });
  child.on('error', (error) => {
    console.error(error.message);
    process.exit(1);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

function main(command: string[]): void {
  if (command.length === 0) {
    console.error('用法：node scripts/with-op.ts <指令…>');
    process.exit(2);
  }
  try {
    if (readyOrRerunUnderOp(localClaudeMissing(process.env), command)) runDirect(command);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
