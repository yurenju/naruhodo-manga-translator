/**
 * CPU 負載：開 N 條 thread 跑空迴圈，模擬另一個 worktree 同時跑測試（#347）。最多 20 分鐘自己結束。
 *
 *   npm run cpu-load            12 條（16 執行緒的機器約 78% CPU）
 *   npm run cpu-load -- 8       8 條
 *
 * 重現：開著負載，另一個終端機跑 `npx playwright test browser/ebook-reader.spec.ts --workers=4`。
 * 這裡刻意用 4 個 worker 把機器壓滿，是重現用的壓力條件；平常本機跑 browser test 照 docs/agents/testing.md 用 1 個。
 * 跑完記得結束它（Ctrl+C）；Windows 上確認沒有殘留的 node 行程。
 */
import { isMainThread, Worker } from 'node:worker_threads';

if (isMainThread) {
  const n = Number(process.argv[2] ?? 12);
  for (let i = 0; i < n; i++) new Worker(new URL(import.meta.url));
  console.log(`${n} 條空迴圈跑著（最多 20 分鐘）`);
  setTimeout(() => process.exit(0), 20 * 60 * 1000);
} else {
  let x = 0;
  for (;;) x = (x + Math.sqrt(x + 1)) % 1e9;
}
