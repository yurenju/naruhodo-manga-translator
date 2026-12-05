/**
 * 在 CI 上跑 browser test（ADR 0016：browser test 以 CI 為主，本機只用來除錯）。
 *
 *   npm run ci:browser
 *
 * 1. push 目前的分支（沒有 upstream 就設好）；CI 跑的是 push 上去的 commit，還沒 commit 的改動不算。
 * 2. 用 workflow_dispatch 觸發 .github/workflows/ci.yml，只跑 browser job（only=browser）。
 * 3. 等它跑完，印出每份 shard 的結果。
 * 4. 有失敗就下載 browser-test-results-* artifact 到 test-results/ci/<run id>/，印出失敗的測試、錯誤訊息，
 *    以及 Playwright 的 error-context.md（失敗當下的頁面快照）路徑與內容。
 * 5. 全過結束碼 0，否則 1。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { JSONReport, JSONReportSuite } from '@playwright/test/reporter';

export interface RunSummary {
  databaseId: number;
  headSha: string;
}

/** 觸發之前還不存在、跑在這個 commit 上的 run（gh workflow run 不回傳 run id，只能事後找）。 */
export function pickRun(runs: RunSummary[], sha: string, existing: Set<number>): number | undefined {
  return runs.find((run) => run.headSha === sha && !existing.has(run.databaseId))?.databaseId;
}

export interface FailedTest {
  /** `檔案:行 › describe › 標題`，跟 Playwright list reporter 的寫法一樣。 */
  title: string;
  error: string;
  /** 失敗當下的頁面快照（Playwright 的 error-context.md），換成下載到本機的路徑。 */
  errorContext?: string;
}

/** CI 上的錯誤訊息帶 ANSI 顏色碼。 */
// oxlint-disable-next-line no-control-regex -- 要比對的就是 ANSI 跳脫字元
const ANSI = /\u001b\[[0-9;]*m/g;

/**
 * 一份 shard 的 JSON report 裡失敗的測試。artifactDir：那份 shard 的 artifact 下載到的資料夾，裡面是 CI 上的
 * test-results/（report 裡的路徑是 CI 機器上的絕對路徑，取 test-results/ 之後那段接到本機）。
 */
export function failedTests(report: JSONReport, artifactDir: string): FailedTest[] {
  const failed: FailedTest[] = [];
  const visit = (suite: JSONReportSuite, titles: string[]) => {
    for (const spec of suite.specs) {
      for (const test of spec.tests) {
        if (test.status !== 'unexpected') continue;
        const result = test.results.at(-1);
        const path = result?.attachments.find((a) => a.name === 'error-context')?.path;
        const relative = path?.replaceAll('\\', '/').split('/test-results/')[1];
        failed.push({
          title: [`${spec.file}:${spec.line}`, ...titles, spec.title].join(' › '),
          error: (result?.errors ?? []).map((e) => e.message.replace(ANSI, '')).join('\n'),
          ...(relative && { errorContext: `${artifactDir}/test-results/${relative}` }),
        });
      }
    }
    for (const child of suite.suites ?? []) visit(child, [...titles, child.title]);
  };
  // 最外層的 suite 是檔案本身，標題已經在 `檔案:行` 裡
  for (const fileSuite of report.suites) visit(fileSuite, []);
  return failed;
}

export interface Job {
  name: string;
  conclusion: string;
}

/** CI 的 browser job 切成 4 份，每份是一個名為 `browser (n)` 的 job。 */
export function shardResults(jobs: Job[]): { lines: string[]; passed: boolean } {
  const shards = jobs.filter((job) => job.name.startsWith('browser'));
  return {
    lines: shards.map((job) => `${job.name}：${job.conclusion}`),
    passed: shards.length > 0 && shards.every((job) => job.conclusion === 'success'),
  };
}

const WORKFLOW = 'ci.yml';
const POLL_MS = 15_000;

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 查詢 GitHub 的 gh 指令：GitHub API 偶爾回 502 之類的暫時錯誤，等一下再試，連續失敗 5 次才放棄。 */
async function query(args: string[]): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return run('gh', args);
    } catch (e) {
      if (attempt >= 5) throw e;
      console.log(`gh 失敗（第 ${attempt} 次），10 秒後再試…`);
      await sleep(10_000);
    }
  }
}

async function listRuns(branch: string): Promise<RunSummary[]> {
  return JSON.parse(await query(['run', 'list', '--workflow', WORKFLOW, '--branch', branch, '--event', 'workflow_dispatch', '--limit', '20', '--json', 'databaseId,headSha']));
}

/** 印出每個失敗的測試與它的 error-context.md。 */
function printFailures(runId: number): void {
  const dir = join('test-results', 'ci', String(runId));
  // 同一個 run 再跑一次時，gh 不會覆蓋已經在的檔案
  rmSync(dir, { recursive: true, force: true });
  try {
    run('gh', ['run', 'download', String(runId), '--pattern', 'browser-test-results-*', '--dir', dir]);
  } catch {
    console.log('下載 artifact 失敗（可能是 build 或安裝那一步就失敗了，沒有測試結果）。看 log：');
    console.log(`  gh run view ${runId} --log-failed`);
    return;
  }
  for (const shard of readdirSync(dir).sort()) {
    const artifactDir = join(dir, shard).replaceAll('\\', '/');
    const reportPath = join(artifactDir, 'playwright-report', 'report.json');
    if (!existsSync(reportPath)) {
      console.log(`\n── ${shard}：沒有 report.json（測試沒跑完？）看 log：gh run view ${runId} --log-failed`);
      continue;
    }
    for (const test of failedTests(JSON.parse(readFileSync(reportPath, 'utf8')), artifactDir)) {
      console.log(`\n── ✘ ${test.title}（${shard}）\n${test.error}`);
      if (test.errorContext && existsSync(test.errorContext)) {
        console.log(`\nerror-context：${test.errorContext}\n${readFileSync(test.errorContext, 'utf8')}`);
      }
    }
  }
}

async function main(): Promise<number> {
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  // push main 會觸發部署（ADR 0008）；detached HEAD 沒有分支可以 dispatch
  if (branch === 'HEAD' || branch === 'main') {
    console.error(`要在 main 以外的分支上跑（目前：${branch}）`);
    return 1;
  }
  if (run('git', ['status', '--porcelain'])) console.log('注意：有還沒 commit 的改動，CI 只跑已經 commit 的部分。');

  let hasUpstream = true;
  try {
    // 沒有 upstream 時 git 會印 fatal，那是預期的，不顯示
    execFileSync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { stdio: 'ignore' });
  } catch {
    hasUpstream = false;
  }
  execFileSync('git', hasUpstream ? ['push'] : ['push', '-u', 'origin', branch], { stdio: 'inherit' });
  const sha = run('git', ['rev-parse', 'HEAD']);

  const existing = new Set((await listRuns(branch)).map((r) => r.databaseId));
  run('gh', ['workflow', 'run', WORKFLOW, '--ref', branch, '-f', 'only=browser']);
  let runId: number | undefined;
  for (let i = 0; i < 20 && runId === undefined; i++) {
    await sleep(3_000);
    runId = pickRun(await listRuns(branch), sha, existing);
  }
  if (runId === undefined) {
    console.error('觸發了，但一分鐘內找不到這次的 run；到 GitHub Actions 頁面看看');
    return 1;
  }
  const url = await query(['run', 'view', String(runId), '--json', 'url', '--jq', '.url']);
  console.log(`CI 跑起來了：${url}\n等它跑完（約 3～4 分鐘）…`);

  let view: { status: string; jobs: Job[] };
  for (;;) {
    view = JSON.parse(await query(['run', 'view', String(runId), '--json', 'status,jobs']));
    if (view.status === 'completed') break;
    await sleep(POLL_MS);
  }
  const { lines, passed } = shardResults(view.jobs);
  console.log(lines.join('\n'));
  if (passed) {
    console.log('browser test 全過');
    return 0;
  }
  printFailures(runId);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
