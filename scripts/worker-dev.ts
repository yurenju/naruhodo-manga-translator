/**
 * `npm run worker:dev`：本機跑 Hosted Translation 的 Worker（env.dev），經 AI Gateway 打真的 Anthropic（ADR 0019），Paddle 用 sandbox（#175）。
 * 由 scripts/with-op.ts 啟動：Claude key 與 gateway 設定已經在環境裡（Docker Sandbox）就直接用，不然在 op run 底下從 1Password 放進 NARUHODO_ANTHROPIC_KEY、NARUHODO_AIG_TOKEN、
 * NARUHODO_ANTHROPIC_BASE_URL，這裡改名成 Worker 要的 CLAUDE_API_KEY、CLAUDE_AIG_TOKEN、CLAUDE_API_BASE_URL 放進 wrangler 子行程的 env
 * （wrangler.jsonc 的 env.dev 宣告了 secrets.required），不寫進檔案。CLAUDE_API_BASE_URL 指向本機的轉送器（src/testing/gateway-forwarder.ts），
 * 由它用 Node 的 fetch 送到 gateway：workerd 不走 HTTPS_PROXY，Docker Sandbox 裡直連會拿到 401。
 * Paddle 的三個值由 --env-file 直接讀 ~/.config/naruhodo/paddle-sandbox.env（scripts/paddle-sandbox-wizard.sh 寫的）。
 * --env-file 指向不存在的檔案時 wrangler 會直接失敗，所以沒有那個檔案就不給；這時 wrangler 只要看到 worker/.dev.vars
 * 就只讀它、不看 env，key 會進不去，所以要求先刪掉它。
 * 啟動前先對本機 D1 套用 migrations（#373）：新的 worktree 或清掉 worker/.wrangler 之後，資料庫裡還沒有表。
 * 其他參數原樣交給 wrangler dev，例如 `npm run worker:dev -- --port 8788`；其中只有 --persist-to 也交給 migrations apply。
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localWorkerGateway } from '../src/testing/gateway-forwarder.ts';
import { gatewayProblem, readTestApiKey, TEST_API_KEY_ENV } from '../src/testing/test-api-key.ts';
import { applyLocalMigrations, persistToDir, WORKER_CONFIG, WRANGLER } from './local-d1.ts';
import { PADDLE_SANDBOX_ENV_FILE } from './paddle-tunnel.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

const apiKey = readTestApiKey();
if (!apiKey) {
  console.error(`沒有 ${TEST_API_KEY_ENV}：用 npm run worker:dev 啟動（經過 op run 從 1Password 取得 key）`);
  process.exit(1);
}
const gateway = gatewayProblem(process.env);
if (gateway) {
  console.error(gateway);
  process.exit(1);
}
const DEV_VARS = join(root, 'worker', '.dev.vars');
let envFileArgs: string[] = ['--env-file', PADDLE_SANDBOX_ENV_FILE];
if (!existsSync(PADDLE_SANDBOX_ENV_FILE)) {
  if (existsSync(DEV_VARS)) {
    console.error(`${DEV_VARS} 會蓋掉從 1Password 來的 key：刪掉它（Paddle 的值改放 ${PADDLE_SANDBOX_ENV_FILE}）`);
    process.exit(1);
  }
  console.warn(`沒有 ${PADDLE_SANDBOX_ENV_FILE}：Paddle 相關端點不能用（scripts/paddle-sandbox-wizard.sh 會建立它）`);
  envFileArgs = [];
}
try {
  applyLocalMigrations({ env: 'dev', persistTo: persistToDir(process.argv.slice(2)) });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
console.log('本機 D1 migrations 已是最新');
const args = [WRANGLER, 'dev', '-c', WORKER_CONFIG, '--env', 'dev', ...envFileArgs, ...process.argv.slice(2)];
const gatewayForwarder = await localWorkerGateway(process.env);
const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, CLAUDE_API_KEY: apiKey, ...gatewayForwarder.secrets } });
child.on('exit', (code, signal) => void gatewayForwarder.close().then(() => process.exit(code ?? (signal ? 1 : 0))));
