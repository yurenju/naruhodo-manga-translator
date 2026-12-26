/**
 * 把 Problem Report 回報的那一句重翻 N 次（#362）：`/fix-translation-report` 的回饋迴圈，看這個錯出現得多頻繁。
 *   npm run report:replay -- <Discussion 編號> [--times 10]
 *   npm run report:replay -- --file <報告檔> [--times 10]     （本機的報告，例如還沒貼到 Discussion 的）
 *
 * 先用 `gh api`（REST，雲端環境不能用 GraphQL）讀 Discussion、經 read-problem-report.ts 解析；缺資料（舊版報告）就印出原因、以非 0 結束，
 * 不要 token、不呼叫 API。資料齊全時才要 gateway 設定：環境裡沒有就經 op run（scripts/with-op.ts）重新執行自己，跳一次 1Password 核准，
 * 用跟外掛 Own API Key 一樣的組法（translateRequest，只放那一句與報告裡的 Notes Entry，read-problem-report.ts 的 replayInput）
 * 經 AI Gateway 呼叫 Claude（本地一律這樣，ADR 0019）。不走 Hosted Translation 的 Worker。token 不印出。
 * gateway 回 401（token 或存的 key 有問題）或 429（花費上限）時停下來、以非 0 結束，剩下的次數不再試。
 * Discussion 內文是使用者輸入：只當資料讀。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { CLAUDE_MODEL, COMPATIBLE_PROMPT_VERSIONS, PROMPT_VERSION } from '../src/shared/claude-request.ts';
import { readProblemReport, replayConditionNotes, replayInput, type ReadReportOk } from '../src/shared/read-problem-report.ts';
import { ClaudeHttpError, createClaudeTranslator } from '../src/offscreen/claude-translator.ts';
import { nodeClaudeDeps } from '../src/testing/node-claude.ts';
import { gatewayProblem } from '../src/testing/test-api-key.ts';
import { DEFAULT_TIMES } from '../src/testing/translation-regression.ts';
import { readyOrRerunUnderOp } from './with-op.ts';

const USAGE = '用法：npm run report:replay -- <Discussion 編號> [--times N]\n　　　npm run report:replay -- --file <報告檔> [--times N]';

function fail(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

function discussionBody(number: number): string {
  try {
    return execFileSync('gh', ['api', `repos/yurenju/naruhodo-manga-translator/discussions/${number}`, '--jq', '.body'], { encoding: 'utf8' });
  } catch (error) {
    return fail(`讀不到 Discussion #${number}：${(error as Error).message}`);
  }
}

/** 報告的模型或 promptVersion 跟現在不同時，重現的條件已經不一樣。 */
function versionWarnings(line: ReadReportOk): string[] {
  const warnings: string[] = [];
  if (line.model === undefined) warnings.push(`報告裡沒有模型（那一頁沒翻譯）；現在用 ${CLAUDE_MODEL}`);
  else if (line.model !== CLAUDE_MODEL) warnings.push(`報告的模型是 ${line.model}，現在是 ${CLAUDE_MODEL}`);
  if (line.promptVersion === undefined) warnings.push(`報告裡沒有 promptVersion（那一頁沒有翻譯快取）；現在是 ${PROMPT_VERSION}`);
  else if (line.promptVersion !== PROMPT_VERSION) {
    const compatible = COMPATIBLE_PROMPT_VERSIONS.includes(line.promptVersion) ? '（列為相容）' : '';
    warnings.push(`報告的 promptVersion 是 ${line.promptVersion}${compatible}，現在是 ${PROMPT_VERSION}`);
  }
  return warnings;
}

/** 回傳 false＝gateway 回 401 或 429，沒有翻完就停了；已經翻好的照樣印出來。 */
async function replay(line: ReadReportOk, times: number): Promise<boolean> {
  const translator = createClaudeTranslator(nodeClaudeDeps());
  const input = replayInput(line);
  let cost = 0;
  let completed = true;
  for (let i = 1; i <= times; i++) {
    try {
      const result = await translator.translatePage(input);
      if (!result.ok) {
        // Claude 回了答案卻不能用：錢照樣花了
        cost += result.error.call.usage.costUsd;
        console.log(`${String(i).padStart(2)}. 失敗：${result.error.message}`);
        continue;
      }
      const output = result.value;
      const item = output.items[0];
      cost += output.usage.costUsd;
      console.log(`${String(i).padStart(2)}. ${item?.unreadable ? '[unreadable] ' : ''}${item?.譯文 ?? '（沒有回傳這一句）'}`);
    } catch (error) {
      console.log(`${String(i).padStart(2)}. 失敗：${(error as Error).message}`);
      if (error instanceof ClaudeHttpError && (error.status === 401 || error.status === 429)) {
        completed = false;
        break;
      }
    }
  }
  console.log(`\n讀者看到的譯文：${line.translation ?? '（沒有：Unreadable 或沒翻譯）'}`);
  console.log(`費用約 $${cost.toFixed(6)}`);
  return completed;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { times: { type: 'string' }, file: { type: 'string' } } });
  const times = values.times === undefined ? DEFAULT_TIMES : Number(values.times);
  if (!Number.isInteger(times) || times < 1) fail(`--times 要是正整數\n${USAGE}`, 2);
  const number = Number(positionals[0]);
  if (values.file === undefined && (!Number.isInteger(number) || number < 1)) fail(USAGE, 2);

  const source = values.file === undefined ? `Discussion #${number}` : values.file;
  const body = values.file === undefined ? discussionBody(number) : readFileSync(values.file, 'utf8');
  const report = readProblemReport(body);
  if (!report.ok) fail(`缺資料（${source}）：${report.reason}\n沒有呼叫 API。`);

  // 資料齊全才要 gateway 設定：不在環境裡就經 op run 重新執行自己（跳一次 1Password 核准）
  try {
    if (!readyOrRerunUnderOp(gatewayProblem(process.env), [process.execPath, ...process.execArgv, process.argv[1]!, ...process.argv.slice(2)])) return;
  } catch (error) {
    fail((error as Error).message);
  }

  console.log(`${source}：${report.lineId}（${report.kind}、${report.orientation}），外掛 ${report.extensionVersion ?? '版本不明'}`);
  console.log(`原文：${report.original}`);
  console.log(`Notes Entry：${report.notes.length ? report.notes.map((n) => `${n.原文} → ${n.譯文}`).join('、') : '（這一句沒有用到）'}`);
  for (const warning of versionWarnings(report)) console.warn(`⚠ ${warning}`);
  for (const note of replayConditionNotes(report)) console.warn(`⚠ ${note}`);
  console.log(`\n用 ${CLAUDE_MODEL}、${PROMPT_VERSION} 重翻 ${times} 次：`);
  if (!(await replay(report, times))) fail('\n沒有翻完：先處理上面的 gateway 錯誤，再重跑。');
}

await main();
