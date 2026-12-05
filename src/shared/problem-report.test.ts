import { describe, expect, it } from 'vitest';
import type { PageView } from './messages.ts';
import type { BalloonText, LooseText, PageText } from './page-text.ts';
import { problemReport, type ProblemReportInput } from './problem-report.ts';

const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };

function balloon(order: number, 原文: string, 譯文: string, more: Partial<BalloonText> = {}): BalloonText {
  return {
    id: `b${order}`,
    order,
    balloonBbox: box,
    textBbox: box,
    orientation: 'vertical',
    原文,
    讀音: '',
    讀音來源: 'kuromoji',
    譯文,
    unreadable: false,
    ...more,
  };
}

function loose(order: number, 原文: string, 譯文: string, more: Partial<LooseText> = {}): LooseText {
  return { id: `l${order}`, order, bbox: box, orientation: 'horizontal', 原文, 讀音: '', 讀音來源: 'kuromoji', 譯文, unreadable: false, ...more };
}

function page(pageHash: string, text: PageText, more: Partial<PageView> = {}): PageView {
  return {
    anchorId: 'a1',
    pageHash,
    rect: { x: 0, y: 0, width: 800, height: 1200 },
    thumbnail: 'data:image/jpeg;base64,THUMB',
    transcript: { state: 'done', text, translated: true, translation: { source: 'translated', model: 'claude-test', latencyMs: 1200, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, costUsd: 0.001 } } },
    ...more,
  };
}

const input = (pages: PageView[], more: Partial<ProblemReportInput> = {}): ProblemReportInput => ({
  extensionVersion: '0.2.5',
  userAgent: 'Mozilla/5.0 Test',
  translationMode: 'hosted',
  pageMode: 'read',
  displaySettings: { learnShowsTranslation: false, romaji: true },
  modelStatus: { state: 'ready', executionProvider: 'webgpu', threads: 4 },
  pages,
  context: { pages: [] },
  reported: { pageHash: 'h1', lineId: 'b1' },
  ...more,
});

/** 報告裡的 JSON 區塊（一行一行的原樣）。 */
function jsonBlock(report: string): string {
  const json = /```json\n([\s\S]*?)\n```/.exec(report)?.[1];
  if (json === undefined) throw new Error('報告裡沒有 JSON 區塊');
  return json;
}
const reportJson = (report: string) => JSON.parse(jsonBlock(report));

describe('被回報的那一句', () => {
  it('報告帶格式版本，被回報那一句的 Line id、原文、讀者看到的譯文放在 JSON 裡', () => {
    const report = problemReport(
      input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍'), balloon(2, 'かぜがつよい', '風好大')], looseText: [] })], {
        reported: { pageHash: 'h1', lineId: 'b2' },
      }),
    );

    const json = reportJson(report);
    expect(json.formatVersion).toBe(2);
    expect(json.reportedLine).toEqual({ id: 'P1-L2', original: 'かぜがつよい', translation: '風好大' });
    expect(report).toContain('以下文字由回報者選擇公開');
  });

  it('Unreadable 的句子也能回報：原文照附，畫面上沒有譯文就寫 null', () => {
    const json = reportJson(
      problemReport(
        input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [loose(2, 'ぁぃぅ', '', { unreadable: true })] })], {
          reported: { pageHash: 'h1', lineId: 'l2' },
        }),
      ),
    );

    expect(json.reportedLine).toEqual({ id: 'P1-L2', original: 'ぁぃぅ', translation: null });
  });

  it('還沒翻譯的頁：讀者畫面上沒有譯文，譯文寫 null', () => {
    const notTranslated = page('h1', { balloons: [balloon(1, 'そらがあおい', '')], looseText: [] }, {
      transcript: { state: 'done', text: { balloons: [balloon(1, 'そらがあおい', '')], looseText: [] }, translated: false },
    });

    expect(reportJson(problemReport(input([notTranslated]))).reportedLine).toEqual({ id: 'P1-L1', original: 'そらがあおい', translation: null });
  });

  it('第二頁的句子：Line id 用它在畫面上的頁序', () => {
    const json = reportJson(
      problemReport(
        input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [] }), page('h2', { balloons: [balloon(1, 'あめがふる', '下雨了')], looseText: [] })], {
          reported: { pageHash: 'h2', lineId: 'b1' },
        }),
      ),
    );

    expect(json.reportedLine).toEqual({ id: 'P2-L1', original: 'あめがふる', translation: '下雨了' });
  });

  it('那一句已經不在畫面上（翻了頁、重新翻譯過）：不產生報告', () => {
    expect(() => problemReport(input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [] })], { reported: { pageHash: 'h9', lineId: 'b1' } }))).toThrow();
  });
});

describe('報告裡的文字只有被回報那一句（會貼到公開的 Discussion）', () => {
  it('同一頁其他句子、其他頁的原文與譯文、讀音、羅馬拼音、被丟掉的辨識文字都不在報告裡', () => {
    const report = problemReport(
      input(
        [
          page('h1', {
            balloons: [
              balloon(1, 'そらがあおい', '天空好藍', { 讀音: 'ソラガアオイ', 羅馬拼音: 'sora ga aoi', ocrDropped: 'ザワ' }),
              balloon(2, 'かぜがつよい', '風好大', { 讀音: 'カゼガツヨイ' }),
            ],
            looseText: [loose(3, 'ドン', '咚')],
          }),
          page('h2', { balloons: [balloon(1, 'あめがふる', '下雨了')], looseText: [] }),
        ],
        {
          reported: { pageHash: 'h1', lineId: 'b1' },
          context: { pages: [{ pageHash: 'h1', promptVersion: 'p7', translatedAt: 0, usedNoteCount: 1 }] },
        },
      ),
    );

    expect(report).toContain('そらがあおい');
    expect(report).toContain('天空好藍');
    expect(report).not.toMatch(/かぜがつよい|風好大|ドン|咚|あめがふる|下雨了|ソラガアオイ|カゼガツヨイ|sora ga aoi|ザワ/);
  });

  it('沒有任何圖片：Page 縮圖、擦除小圖都是截圖切出來的', () => {
    const erase = { box, image: 'data:image/png;base64,ERASE', fit: box };
    const report = problemReport(
      input([
        page('h1', {
          balloons: [balloon(1, 'おはよう', '早安', { erase })],
          looseText: [loose(2, 'ドン', '咚', { erase: { box, image: 'data:image/png;base64,LOOSE' } })],
        }),
      ]),
    );

    expect(report).not.toMatch(/data:image|THUMB|ERASE|LOOSE/);
  });
});

describe('給 agent 的 JSON', () => {
  it('環境、找得到這一頁的線索（網址、捲動位置、pageHash）、翻譯紀錄、每句的位置與辨識數字', () => {
    const report = problemReport(
      input(
        [
          page('h1', {
            balloons: [balloon(1, 'おはよう', '早安', { ocrConfidence: 0.91234, ocrDropped: 'ザワ', textBbox: { x: 0.12345, y: 0.2, w: 0.1, h: 0.05 } })],
            looseText: [loose(2, 'ドン', '', { sfx: true, eraseLuminance: 240 }), loose(3, 'ぁぃ', '', { unreadable: true })],
          }),
        ],
        {
          context: {
            pageUrl: 'https://manga.example/read/1',
            zoom: 1.25,
            view: { viewport: { width: 1280, height: 720 }, devicePixelRatio: 1.5, scroll: { y: 3000, height: 24000 } },
            pages: [{ pageHash: 'h1', promptVersion: 'p7', translatedAt: Date.UTC(2026, 10, 15, 3, 4, 5), usedNoteCount: 2 }],
          },
        },
      ),
    );

    expect(reportJson(report)).toEqual({
      formatVersion: 2,
      extensionVersion: '0.2.5',
      userAgent: 'Mozilla/5.0 Test',
      translationMode: 'hosted',
      pageMode: 'read',
      displaySettings: { learnShowsTranslation: false, romaji: true },
      ocr: { state: 'ready', executionProvider: 'webgpu', threads: 4 },
      pageUrl: 'https://manga.example/read/1',
      zoom: 1.25,
      viewport: { width: 1280, height: 720 },
      devicePixelRatio: 1.5,
      scroll: { y: 3000, height: 24000 },
      reportedLine: { id: 'P1-L1', original: 'おはよう', translation: '早安' },
      pages: [
        {
          id: 'P1',
          pageHash: 'h1',
          rect: { x: 0, y: 0, width: 800, height: 1200 },
          state: 'done',
          translation: { source: 'translated', model: 'claude-test', latencyMs: 1200 },
          promptVersion: 'p7',
          translatedAt: '2026-11-15T03:04:05.000Z',
          usedNotes: 2,
          lines: [
            {
              id: 'P1-L1',
              kind: 'balloon',
              orientation: 'vertical',
              balloonBbox: [0.1, 0.2, 0.3, 0.1],
              textBbox: [0.123, 0.2, 0.1, 0.05],
              chars: 4,
              translated: true,
              unreadable: false,
              ocrConfidence: 0.912,
              ocrDroppedChars: 2,
            },
            { id: 'P1-L2', kind: 'loose', orientation: 'horizontal', bbox: [0.1, 0.2, 0.3, 0.1], chars: 2, translated: false, unreadable: false, sfx: true, eraseLuminance: 240 },
            { id: 'P1-L3', kind: 'loose', orientation: 'horizontal', bbox: [0.1, 0.2, 0.3, 0.1], chars: 2, translated: false, unreadable: true },
          ],
        },
      ],
    });
  });

  it('一句一行：在 GitHub 上往下掃就找得到某一句，又不像整份縮排那樣把 bbox 拆成一個數字一行', () => {
    const rows = jsonBlock(
      problemReport(
        input([
          page('h1', { balloons: [balloon(1, 'おはよう', '早安'), balloon(2, 'またね', '再見')], looseText: [] }),
          page('h2', { balloons: [], looseText: [] }, { transcript: { state: 'analyzing' } }),
        ]),
      ),
    ).split('\n');

    expect(rows).toHaveLength(9);
    expect(rows[0]).toMatch(/^\{"formatVersion":2,"extensionVersion":"0\.2\.5",.*\},$/);
    expect(rows[1]).toBe('"reportedLine":{"id":"P1-L1","original":"おはよう","translation":"早安"},');
    expect(rows[2]).toBe('"pages":[');
    expect(rows[3]).toMatch(/^\{"id":"P1","pageHash":"h1",.*"lines":\[$/);
    expect(rows[4]).toMatch(/^\{"id":"P1-L1",.*\},$/);
    expect(rows[5]).toMatch(/^\{"id":"P1-L2",.*\}$/);
    expect(rows[6]).toBe(']},');
    expect(rows[7]).toMatch(/^\{"id":"P2","pageHash":"h2","rect":.*"state":"analyzing"\}$/);
    expect(rows[8]).toBe(']}');
  });

  it('還在辨識、出錯的頁也列出來，只有狀態', () => {
    const json = reportJson(
      problemReport(
        input(
          [
            page('h1', { balloons: [], looseText: [] }, { transcript: { state: 'error', message: 'OCR 失敗' } }),
            page('h2', { balloons: [], looseText: [] }, { transcript: { state: 'analyzing' } }),
            page('h3', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [] }),
          ],
          { reported: { pageHash: 'h3', lineId: 'b1' } },
        ),
      ),
    );

    expect(json.pages.map((p: { id: string; state: string; error?: string }) => [p.id, p.state, p.error])).toEqual([
      ['P1', 'error', 'OCR 失敗'],
      ['P2', 'analyzing', undefined],
      ['P3', 'done', undefined],
    ]);
  });
});
