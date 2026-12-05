import { describe, expect, it } from 'vitest';
import type { TranslateInput } from '../shared/translator.ts';
import { formatRegressionResult, runRegressionCase, type RegressionCase, type ReplayTranslate } from './translation-regression.ts';

// 虛構的句子與名字（docs/agents/public-repo.md）
const umbrella: RegressionCase = {
  name: '人名照 Notes Entry 的譯名',
  line: { 原文: 'ナギサワ先輩、傘を忘れてますよ！', kind: 'balloon', orientation: 'vertical' },
  notes: [{ 原文: 'ナギサワ', 譯文: '凪澤' }],
  check: { kind: 'keywords', mustInclude: ['凪澤', '傘'] },
};

/** 依序回傳給定的譯文。 */
function scripted(translations: string[]): ReplayTranslate {
  let i = 0;
  return async () => ({ 譯文: translations[i++]!, unreadable: false });
}

describe('runRegressionCase', () => {
  it('預設重翻 10 次，9 次通過就算通過', async () => {
    const result = await runRegressionCase(umbrella, { translate: scripted([...Array(9).fill('凪澤學長，你忘了帶傘喔！'), '渚澤學長，你忘了帶傘喔！']) });
    expect(result.runs).toHaveLength(10);
    expect(result.passCount).toBe(9);
    expect(result.passed).toBe(true);
  });

  it('8 次通過不夠；沒通過的那幾次寫出少了哪個關鍵字', async () => {
    const result = await runRegressionCase(umbrella, {
      translate: scripted([...Array(8).fill('凪澤學長，你忘了帶傘喔！'), '渚澤學長，你忘了帶傘喔！', '凪澤學長，你忘了東西喔！']),
    });
    expect(result.passCount).toBe(8);
    expect(result.passed).toBe(false);
    expect(result.runs.slice(8).map((r) => r.reason)).toEqual(['少了 凪澤', '少了 傘']);
  });

  it('案例可以改次數與門檻；mustExclude 出現就不通過', async () => {
    const c: RegressionCase = { ...umbrella, times: 3, minPass: 2, check: { kind: 'keywords', mustExclude: ['ナギサワ'] } };
    const result = await runRegressionCase(c, { translate: scripted(['ナギサワ學長，你忘了帶傘喔！', '凪澤學長，你忘了帶傘喔！', '凪澤學長！']) });
    expect(result.runs.map((r) => r.passed)).toEqual([false, true, true]);
    expect(result.runs[0]!.reason).toBe('不該有 ナギサワ');
    expect(result).toMatchObject({ times: 3, minPass: 2, passCount: 2, passed: true });
  });

  it('回成 unreadable 或那次呼叫失敗都算沒通過，繼續跑完', async () => {
    let i = 0;
    const translate: ReplayTranslate = async () => {
      i++;
      if (i === 1) return { 譯文: '', unreadable: true };
      if (i === 2) throw new Error('overloaded');
      return { 譯文: '凪澤學長，你忘了帶傘喔！', unreadable: false };
    };
    const result = await runRegressionCase(umbrella, { translate });
    expect(result.runs.slice(0, 2)).toEqual([
      { 譯文: '', passed: false, reason: 'unreadable' },
      { 譯文: '', passed: false, reason: '失敗：overloaded' },
    ]);
    expect(result.passCount).toBe(8);
  });

  it('送出的是那一句單獨一頁，案例的 Notes Entry 當 Series Notes', async () => {
    const inputs: TranslateInput[] = [];
    await runRegressionCase({ ...umbrella, times: 1, minPass: 1 }, {
      translate: async (input) => {
        inputs.push(input);
        return { 譯文: '凪澤學長，你忘了帶傘喔！', unreadable: false };
      },
    });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]!.items).toEqual([{ id: 't1', 原文: 'ナギサワ先輩、傘を忘れてますよ！', kind: 'balloon', orientation: 'vertical' }]);
    expect(inputs[0]!.priorPages).toEqual([]);
    expect(inputs[0]!.seriesNotes.map(({ 原文, 譯文 }) => ({ 原文, 譯文 }))).toEqual([{ 原文: 'ナギサワ', 譯文: '凪澤' }]);
  });

  it('LLM 判斷的檢查：把標準、原文、譯文交給 judge，judge 說不符就沒通過', async () => {
    const c: RegressionCase = { ...umbrella, times: 2, minPass: 2, check: { kind: 'llm', criterion: '譯文說的是對方忘了帶傘，不是自己' } };
    const questions: unknown[] = [];
    const result = await runRegressionCase(c, {
      translate: scripted(['凪澤學長，你忘了帶傘喔！', '凪澤學長，我忘了帶傘！']),
      judge: async (q) => {
        questions.push(q);
        return q.translation.includes('你');
      },
    });
    expect(questions[0]).toEqual({ criterion: '譯文說的是對方忘了帶傘，不是自己', original: 'ナギサワ先輩、傘を忘れてますよ！', translation: '凪澤學長，你忘了帶傘喔！' });
    expect(result.runs.map((r) => r.reason)).toEqual([undefined, 'LLM 判斷不符']);
    expect(result.passed).toBe(false);
  });

  it('LLM 判斷的案例沒給 judge 時，一次都不翻就丟錯（不花錢）', async () => {
    let called = 0;
    const c: RegressionCase = { ...umbrella, check: { kind: 'llm', criterion: '任何標準' } };
    await expect(
      runRegressionCase(c, {
        translate: async () => {
          called++;
          return { 譯文: '', unreadable: false };
        },
      }),
    ).rejects.toThrow('judge');
    expect(called).toBe(0);
  });
});

describe('formatRegressionResult', () => {
  it('每次的譯文一行、沒通過的標出原因，最後一行是通過次數與門檻', () => {
    const text = formatRegressionResult(umbrella, {
      runs: [
        { 譯文: '凪澤學長，你忘了帶傘喔！', passed: true },
        { 譯文: '渚澤學長，你忘了帶傘喔！', passed: false, reason: '少了 凪澤' },
      ],
      passCount: 1,
      times: 2,
      minPass: 2,
      passed: false,
    });
    expect(text).toBe(
      [
        '人名照 Notes Entry 的譯名',
        '原文：ナギサワ先輩、傘を忘れてますよ！',
        ' 1. ✓ 凪澤學長，你忘了帶傘喔！',
        ' 2. ✗ 渚澤學長，你忘了帶傘喔！（少了 凪澤）',
        '通過 1／2 次（門檻 2）：沒通過',
      ].join('\n'),
    );
  });
});
