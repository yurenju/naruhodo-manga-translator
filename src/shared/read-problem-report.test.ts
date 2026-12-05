import { describe, expect, it } from 'vitest';
import { balloon, loose, page, reportInput, reportText } from '../testing/problem-report-fixtures.ts';
import { translateRequest } from './claude-request.ts';
import { readProblemReport, replayConditionNotes, replayInput } from './read-problem-report.ts';

const cached = (pageHash: string, promptVersion: string) => ({ pageHash, promptVersion, translatedAt: Date.UTC(2026, 10, 1), usedNoteCount: 0 });

describe('讀 Problem Report：來回', () => {
  it('產生的報告解析回來：被回報那一句的 Line id、原文、譯文、模型、promptVersion、外掛版本都一致', () => {
    const report = reportText(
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
      notes: [],
      defaulted: [],
    });
  });

  it('這一句用到的 Notes Entry 解析回來：原文與譯名一致', () => {
    const report = reportText(
      reportInput([page('h1', { balloons: [balloon(1, 'クロエとカナタ', '克蘿伊和彼方')], looseText: [] })], {
        context: {
          pages: [],
          notes: [
            { seriesId: 's1', 原文: 'クロエ', 讀音: 'くろえ', 譯文: '克蘿伊', 類別: '人名', locked: false },
            { seriesId: 's1', 原文: 'カナタ', 讀音: 'かなた', 譯文: '彼方', 類別: '人名', locked: false },
            { seriesId: 's1', 原文: 'ユズハ', 讀音: 'ゆずは', 譯文: '柚葉', 類別: '人名', locked: false },
          ],
        },
      }),
    );

    expect(readProblemReport(report)).toMatchObject({
      ok: true,
      notes: [
        { 原文: 'クロエ', 譯文: '克蘿伊' },
        { 原文: 'カナタ', 譯文: '彼方' },
      ],
    });
  });

  it('Unreadable 的 Loose Text：沒有譯文是 null，句子的種類與方向跟報告一致', () => {
    const report = reportText(
      reportInput([page('h1', { balloons: [balloon(1, 'あさがきた', '早上了')], looseText: [loose(2, 'ぉゎゅ', '', { unreadable: true })] })], {
        reported: { pageHash: 'h1', lineId: 'l2' },
      }),
    );

    expect(readProblemReport(report)).toMatchObject({ ok: true, lineId: 'P1-L2', kind: 'loose', orientation: 'horizontal', original: 'ぉゎゅ', translation: null });
  });

  it('沒有翻譯快取的頁：promptVersion 是 undefined，其他照樣讀得到', () => {
    const result = readProblemReport(reportText(reportInput([page('h1', { balloons: [balloon(1, 'あさがきた', '早上了')], looseText: [] })])));

    expect(result).toMatchObject({ ok: true, lineId: 'P1-L1', model: 'claude-test', promptVersion: undefined });
  });
});

const report = reportText(reportInput([page('h1', { balloons: [balloon(1, 'あさがきた', '早上了')], looseText: [] })]));

describe('讀 Problem Report：讀者貼到 Discussion 之後', () => {
  it('表單的其他欄位與讀者的說明在報告前後：照樣解析', () => {
    const body = `### 哪裡翻得不對\n\n主角說的是「天亮了」，不是早上了\n\n### 報告\n\n${report}\n\n補充：第二次看也一樣`;

    expect(readProblemReport(body)).toMatchObject({ ok: true, lineId: 'P1-L1', original: 'あさがきた', translation: '早上了' });
  });

  it('reportedLine 裡沒有 notes（讀者刪掉了）：照樣解析，沒有條目', () => {
    const body = report.replace(',"notes":[]', '');

    expect(body).not.toContain('"notes"');
    expect(readProblemReport(body)).toMatchObject({ ok: true, lineId: 'P1-L1', notes: [] });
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

/** request 的 system 裡 Series Notes 那一段的條目；沒有那一段是 undefined。 */
function sentNotes(input: Parameters<typeof translateRequest>[0]): unknown {
  const block = translateRequest(input).system.find((b) => b.text.startsWith('以下是這部作品的 Series Notes'));
  return block && JSON.parse(block.text.slice(block.text.indexOf('\n') + 1));
}

describe('report:replay 的翻譯請求', () => {
  it('只放被回報那一句，這一句用到的 Notes Entry 當成 Series Notes 一起送出', () => {
    const read = readProblemReport(
      reportText(
        reportInput([page('h1', { balloons: [balloon(1, 'あさがきた', '早上了'), balloon(2, 'シオンのぼうし', '紫苑的帽子')], looseText: [] })], {
          reported: { pageHash: 'h1', lineId: 'b2' },
          context: { pages: [], notes: [{ seriesId: 's1', 原文: 'シオン', 讀音: 'しおん', 譯文: '紫苑', 類別: '人名', locked: false }] },
        }),
      ),
    );
    if (!read.ok) throw new Error(read.reason);

    const input = replayInput(read);

    expect(sentNotes(input)).toEqual([expect.objectContaining({ 原文: 'シオン', 譯文: '紫苑' })]);
    const request = JSON.stringify(translateRequest(input).messages);
    expect(request).toContain('シオンのぼうし');
    expect(request).not.toContain('あさがきた');
  });

  it('這一句沒有用到條目：請求裡沒有 Series Notes 那一段', () => {
    const read = readProblemReport(report);
    if (!read.ok) throw new Error(read.reason);

    expect(sentNotes(replayInput(read))).toBeUndefined();
  });
});

describe('report:replay 跟外掛翻譯時不同的重現條件', () => {
  it('報告裡有 kind 與 orientation、這一句沒用到條目：條件一樣，沒有提示', () => {
    const read = readProblemReport(report);
    if (!read.ok) throw new Error(read.reason);

    expect(read.defaulted).toEqual([]);
    expect(replayConditionNotes(read)).toEqual([]);
  });

  it('讀者把那一句在 pages 裡的那行刪掉了：kind、orientation 用預設值，提示說出來', () => {
    const body = report.replace(/\n\{"id":"P1-L1"[^\n]*\n/, '\n');
    expect(body).toContain('"reportedLine":{"id":"P1-L1"');
    expect(body).not.toContain('"kind"');
    const read = readProblemReport(body);
    if (!read.ok) throw new Error(read.reason);

    expect(read).toMatchObject({ kind: 'balloon', orientation: 'vertical', defaulted: ['kind', 'orientation'] });
    expect(replayConditionNotes(read)).toEqual(['報告裡沒有這一句的 kind、orientation，重翻時用預設值（balloon、vertical）']);
  });

  it('這一句用到條目：提示重翻時條目的讀音與類別是空的', () => {
    const read = readProblemReport(
      reportText(
        reportInput([page('h1', { balloons: [balloon(1, 'シオンのぼうし', '紫苑的帽子')], looseText: [] })], {
          context: { pages: [], notes: [{ seriesId: 's1', 原文: 'シオン', 讀音: 'しおん', 譯文: '紫苑', 類別: '人名', locked: false }] },
        }),
      ),
    );
    if (!read.ok) throw new Error(read.reason);

    expect(replayConditionNotes(read)).toEqual(['報告裡的條目只有原文與譯名：重翻時讀音、類別是空的（外掛翻譯時會送整份條目）']);
  });
});
