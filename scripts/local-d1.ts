/** 本機 D1：`wrangler dev` 啟動前先套用 migrations（worker/migrations），`npm run worker:dev` 與 browser test 共用（#373）。 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const WRANGLER = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
export const WORKER_CONFIG = join(root, 'worker', 'wrangler.jsonc');

/**
 * 對本機 D1 套用還沒套過的 migrations；都套過了就什麼也不做。失敗時丟出帶 wrangler 輸出的錯誤。
 * persistTo 要跟 wrangler dev 的 --persist-to 一樣，沒給就是 wrangler 的預設位置（worker/.wrangler/state）。
 * stdio 用 pipe：wrangler 看到不是 TTY 就不問「要不要套用」、直接套，在 Terminal 跑 worker:dev 也不會卡住。
 */
export function applyLocalMigrations({ env, persistTo }: { env: 'test' | 'dev'; persistTo?: string }): void {
  const args = [WRANGLER, 'd1', 'migrations', 'apply', 'DB', '--local', '-c', WORKER_CONFIG, '--env', env];
  if (persistTo) args.push('--persist-to', persistTo);
  const applied = spawnSync(process.execPath, args, { encoding: 'utf8' });
  if (applied.error) throw new Error(`本機 D1 migrations 沒有跑起來：${applied.error.message}`);
  if (applied.status !== 0) throw new Error(`本機 D1 migrations 失敗：\n${applied.stdout}\n${applied.stderr}`);
}

/** 交給 wrangler dev 的參數裡的 --persist-to 目錄：migrations apply 要套到同一個資料庫。其他參數不轉。 */
export function persistToDir(argv: string[]): string | undefined {
  const i = argv.indexOf('--persist-to');
  if (i !== -1) return argv[i + 1];
  return argv.find((arg) => arg.startsWith('--persist-to='))?.slice('--persist-to='.length);
}
