import { describe, expect, it } from 'vitest';
import { balloon, loose, page, reportInput } from '../testing/problem-report-fixtures.ts';
import { problemReport } from './problem-report.ts';
import { readProblemReport } from './read-problem-report.ts';

const cached = (pageHash: string, promptVersion: string) => ({ pageHash, promptVersion, translatedAt: Date.UTC(2026, 10, 1), usedNoteCount: 0 });

describe('讀 Problem Report：來回', () => {
  it('產生的報告解析回來：被回報那一句的 Line id、原文、譯文、模型、promptVersion、外掛版本都一致', () => {
    const report = problemReport(
      reportInput(
        [
          page('h1', { balloons: [balloon(1, 'あさがきた', '早上了')], looseText: [] }),
          page('h2', { balloons: [balloon(1, 'ねこがねる', '貓在睡'), balloon(2, 'いぬがはしる', '狗在跑')], looseText: [] }),
        ],
        { reported: { pageHash: 'h2', lineId: 'b2' }, context: { pages: [cached('h1', 'p-old'), cached('h2', 'p-test')] } },
      ),
    );

    expect(readProblemReport(report)).toEqual({
      ok: true,
      lineId: 'P2-L2',
      kind: 'balloon',
      orientation: 'vertical',
      original: 'いぬがはしる',
      translation: '狗在跑',
      model: 'claude-test',
      promptVersion: 'p-test',
      extensionVersion: '0.2.5',
    });
  });

  it('Unreadable 的 Loose Text：沒有譯文是 null，句子的種類與方向跟報告一致', () => {
    const report = problemReport(
      reportInput([page('h1', { balloons: [balloon(1, 'あさがきた', '早上了')], looseText: [loose(2, 'ぉゎゅ', '', { unreadable: true })] })], {
        reported: { pageHash: 'h1', lineId: 'l2' },
      }),
    );

    expect(readProblemReport(report)).toMatchObject({ ok: true, lineId: 'P1-L2', kind: 'loose', orientation: 'horizontal', original: 'ぉゎゅ', translation: null });
  });

  it('沒有翻譯快取的頁：promptVersion 是 undefined，其他照樣讀得到', () => {
    const result = readProblemReport(problemReport(reportInput([page('h1', { balloons: [balloon(1, 'あさがきた', '早上了')], looseText: [] })])));

    expect(result).toMatchObject({ ok: true, lineId: 'P1-L1', model: 'claude-test', promptVersion: undefined });
  });
});

const report = problemReport(reportInput([page('h1', { balloons: [balloon(1, 'あさがきた', '早上了')], looseText: [] })]));

describe('讀 Problem Report：讀者貼到 Discussion 之後', () => {
  it('表單的其他欄位與讀者的說明在報告前後：照樣解析', () => {
    const body = `### 哪裡翻得不對\n\n主角說的是「天亮了」，不是早上了\n\n### 報告\n\n${report}\n\n補充：第二次看也一樣`;

    expect(readProblemReport(body)).toMatchObject({ ok: true, lineId: 'P1-L1', original: 'あさがきた', translation: '早上了' });
  });

  it('Windows 換行（CRLF）：照樣解析', () => {
    expect(readProblemReport(report.replace(/\n/g, '\r\n'))).toMatchObject({ ok: true, lineId: 'P1-L1' });
  });

  it('讀者把 code fence 刪掉了：只剩 JSON 也解析得到', () => {
    const bare = /```json\n([\s\S]*?)\n```/.exec(report)![1]!;

    expect(readProblemReport(`報告：\n${bare}\n謝謝`)).toMatchObject({ ok: true, lineId: 'P1-L1' });
  });
});

describe('讀 Problem Report：缺資料', () => {
  it('舊版報告（沒有格式版本，只有數字）：回傳缺資料與原因，不丟例外', () => {
    const legacy = '給開發者除錯用。\n\n```json\n{"extensionVersion":"0.2.1","pages":[\n{"id":"P1","pageHash":"h1","lines":[\n{"id":"P1-L1","chars":5}\n]}\n]}\n```';

    const result = readProblemReport(`### 報告\n\n${legacy}`);

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain('舊版報告');
  });

  it('內文裡沒有報告：回傳缺資料', () => {
    expect(readProblemReport('翻譯不對，請修正')).toEqual({ ok: false, reason: expect.stringContaining('找不到') });
  });

  it('JSON 被讀者改壞了：回傳缺資料', () => {
    expect(readProblemReport(report.replace('"reportedLine":{', '"reportedLine":{{')).ok).toBe(false);
  });
});
