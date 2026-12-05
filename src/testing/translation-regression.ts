/**
 * 翻譯回歸測試集的框架（#364）：一份修好的翻譯回報留下一筆案例，`translation-regressions.smoke.ts` 用真的 Claude API
 * 把案例的句子重翻 N 次，數幾次通過檢查。LLM 每次結果不同，所以門檻是「N 次至少 M 次」（預設 10 次至少 9 次）。
 *
 * 案例的句子一律是改寫過的、名字是虛構的（docs/agents/public-repo.md 的 Test strings），不用回報裡的原句。
 * 這裡只管「重翻幾次、怎麼判斷、算不算通過」；呼叫 API 的部分由呼叫端以 `translate`、`judge` 傳進來。
 */
import type { Orientation } from '../shared/page-text.ts';
import type { NotesEntry, TranslateInput } from '../shared/translator.ts';

/** 案例需要的 Notes Entry：原文與譯名必填，其他欄位照 Series Notes 的樣子可以補。 */
export type RegressionNote = Pick<NotesEntry, '原文' | '譯文'> & Partial<Pick<NotesEntry, '讀音' | '類別' | '備註' | '自稱' | '語氣' | '稱呼'>>;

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
  notes: RegressionNote[];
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

export async function runRegressionCase(c: RegressionCase, deps: { translate: ReplayTranslate; judge?: ReplayJudge }): Promise<RegressionResult> {
  const times = c.times ?? DEFAULT_TIMES;
  const minPass = c.minPass ?? DEFAULT_MIN_PASS;
  if (c.check.kind === 'llm' && !deps.judge) throw new Error(`「${c.name}」用 LLM 判斷，但沒有給 judge`);
  const runs: RegressionRun[] = [];
  for (let i = 0; i < times; i++) {
    let output: Awaited<ReturnType<ReplayTranslate>>;
    try {
      output = await deps.translate(regressionInput(c));
    } catch (error) {
      runs.push({ 譯文: '', passed: false, reason: `失敗：${(error as Error).message}` });
      continue;
    }
    if (output.unreadable) runs.push({ 譯文: output.譯文, passed: false, reason: 'unreadable' });
    else runs.push(await check(c, output.譯文, deps.judge));
  }
  const passCount = runs.filter((r) => r.passed).length;
  return { runs, passCount, times, minPass, passed: passCount >= minPass };
}

/** 給人看的結果：每次的譯文一行，最後一行是通過次數。 */
export function formatRegressionResult(c: RegressionCase, result: RegressionResult): string {
  return [
    c.source ? `${c.name}（${c.source}）` : c.name,
    `原文：${c.line.原文}`,
    ...result.runs.map((r, i) => `${String(i + 1).padStart(2)}. ${r.passed ? '✓' : '✗'} ${r.譯文}${r.reason ? `（${r.reason}）` : ''}`),
    `通過 ${result.passCount}／${result.times} 次（門檻 ${result.minPass}）：${result.passed ? '通過' : '沒通過'}`,
  ].join('\n');
}

/** 跟外掛翻譯時的組法一致：那一句單獨一頁，案例的 Notes Entry 當 Series Notes。 */
function regressionInput(c: RegressionCase): TranslateInput {
  return {
    seriesNotes: c.notes.map((n) => ({ seriesId: 'regression', 讀音: '', 類別: '', locked: false, ...n })),
    priorPages: [],
    items: [{ id: 't1', ...c.line }],
  };
}

async function check(c: RegressionCase, translation: string, judge: ReplayJudge | undefined): Promise<RegressionRun> {
  if (c.check.kind === 'llm') {
    const ok = await judge!({ criterion: c.check.criterion, original: c.line.原文, translation });
    return ok ? { 譯文: translation, passed: true } : { 譯文: translation, passed: false, reason: 'LLM 判斷不符' };
  }
  const missing = (c.check.mustInclude ?? []).filter((k) => !translation.includes(k));
  if (missing.length > 0) return { 譯文: translation, passed: false, reason: `少了 ${missing.join('、')}` };
  const unwanted = (c.check.mustExclude ?? []).filter((k) => translation.includes(k));
  if (unwanted.length > 0) return { 譯文: translation, passed: false, reason: `不該有 ${unwanted.join('、')}` };
  return { 譯文: translation, passed: true };
}
