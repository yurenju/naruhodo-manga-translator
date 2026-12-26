/**
 * 翻譯回歸測試集的框架（#364）：一份修好的翻譯回報留下一筆案例，`translation-regressions.smoke.ts` 用真的 Claude API
 * 把案例的句子重翻 N 次，數幾次通過檢查。LLM 每次結果不同，所以門檻是「N 次至少 M 次」（預設 10 次至少 9 次）。
 *
 * 案例的句子一律是改寫過的、名字是虛構的（docs/agents/public-repo.md 的 Test strings），不用回報裡的原句。
 * 這裡只管「重翻幾次、怎麼判斷、算不算通過」；呼叫 API 的部分由呼叫端以 `translate`、`judge` 傳進來。
 */
import type { Orientation } from '../shared/page-text.ts';
import { singleLineInput, type SingleLineNote } from '../shared/read-problem-report.ts';
import type { TranslateInput } from '../shared/translator.ts';

export type RegressionCheck =
  /** 優先用：譯文要包含 mustInclude 的每一個、不能包含 mustExclude 的任何一個。 */
  | { kind: 'keywords'; mustInclude?: string[]; mustExclude?: string[] }
  /** 關鍵字寫不出來時才用：交給 LLM 判斷譯文是否符合 criterion（一句話寫清楚對的譯文要做到什麼）。 */
  | { kind: 'llm'; criterion: string };

export interface RegressionCase {
  /** 這筆擋的是哪一類錯，一句話。 */
  name: string;
  /** 來源回報，例如 `Discussion #123`；虛構的範例案例沒有。 */
  source?: string;
  line: { 原文: string; kind: 'balloon' | 'loose'; orientation: Orientation };
  /** 案例需要的 Notes Entry：原文與譯名必填，讀音、類別可以補。 */
  notes: SingleLineNote[];
  /**
   * 有給時，① 的第一次回答固定成這句，只有補翻是真的呼叫 Claude：用在「第一次偶爾翻壞、補翻又修不好」的錯，
   * 第一次翻壞的機率低，不固定就很難重現。id 是那一句的代號，要給是因為模型會不會照抄也跟代號有關。
   */
  firstAnswer?: { id: string; 譯文: string };
  check: RegressionCheck;
  /** 重翻次數，預設 10。 */
  times?: number;
  /** 至少幾次通過，預設 9。 */
  minPass?: number;
}

export type ReplayTranslate = (input: TranslateInput) => Promise<{ 譯文: string; unreadable: boolean }>;
export type ReplayJudge = (question: { criterion: string; original: string; translation: string }) => Promise<boolean>;

export interface RegressionRun {
  譯文: string;
  passed: boolean;
  /** 沒通過的原因。 */
  reason?: string;
}

export interface RegressionResult {
  runs: RegressionRun[];
  passCount: number;
  times: number;
  minPass: number;
  passed: boolean;
}

export const DEFAULT_TIMES = 10;
export const DEFAULT_MIN_PASS = 9;

export async function runRegressionCase(regressionCase: RegressionCase, deps: { translate: ReplayTranslate; judge?: ReplayJudge }): Promise<RegressionResult> {
  const times = regressionCase.times ?? DEFAULT_TIMES;
  const minPass = regressionCase.minPass ?? DEFAULT_MIN_PASS;
  if (regressionCase.check.kind === 'llm' && !deps.judge) throw new Error(`「${regressionCase.name}」用 LLM 判斷，但沒有給 judge`);
  const runs: RegressionRun[] = [];
  for (let i = 0; i < times; i++) {
    let output: Awaited<ReturnType<ReplayTranslate>>;
    try {
      output = await deps.translate(singleLineInput(regressionCase.line, regressionCase.notes));
    } catch (error) {
      runs.push({ 譯文: '', passed: false, reason: `失敗：${(error as Error).message}` });
      continue;
    }
    if (output.unreadable) runs.push({ 譯文: output.譯文, passed: false, reason: 'unreadable' });
    else runs.push(await check(regressionCase, output.譯文, deps.judge));
  }
  const passCount = runs.filter((r) => r.passed).length;
  return { runs, passCount, times, minPass, passed: passCount >= minPass };
}

/** 給人看的結果：每次的譯文一行，最後一行是通過次數。 */
export function formatRegressionResult(regressionCase: RegressionCase, result: RegressionResult): string {
  return [
    regressionCase.source ? `${regressionCase.name}（${regressionCase.source}）` : regressionCase.name,
    `原文：${regressionCase.line.原文}`,
    ...result.runs.map((r, i) => `${String(i + 1).padStart(2)}. ${r.passed ? '✓' : '✗'} ${r.譯文}${r.reason ? `（${r.reason}）` : ''}`),
    `通過 ${result.passCount}／${result.times} 次（門檻 ${result.minPass}）：${result.passed ? '通過' : '沒通過'}`,
  ].join('\n');
}

async function check(regressionCase: RegressionCase, translation: string, judge: ReplayJudge | undefined): Promise<RegressionRun> {
  if (regressionCase.check.kind === 'llm') {
    const ok = await judge!({ criterion: regressionCase.check.criterion, original: regressionCase.line.原文, translation });
    return ok ? { 譯文: translation, passed: true } : { 譯文: translation, passed: false, reason: 'LLM 判斷不符' };
  }
  const missing = (regressionCase.check.mustInclude ?? []).filter((k) => !translation.includes(k));
  if (missing.length > 0) return { 譯文: translation, passed: false, reason: `少了 ${missing.join('、')}` };
  const unwanted = (regressionCase.check.mustExclude ?? []).filter((k) => translation.includes(k));
  if (unwanted.length > 0) return { 譯文: translation, passed: false, reason: `不該有 ${unwanted.join('、')}` };
  return { 譯文: translation, passed: true };
}
