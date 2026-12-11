import { describe, expect, it } from 'vitest';
import { balloon, box, loose, page, reportInput as input, reportText } from '../testing/problem-report-fixtures.ts';
import { findReportedLine, problemReport, REMEMBERED_CONTEXT_PAGES, rememberContext, type CachedPageInfo, type ProblemReportContext } from './problem-report.ts';

/** 報告裡的 JSON 區塊（一行一行的原樣）。 */
function jsonBlock(report: string): string {
  const json = /```json\n([\s\S]*?)\n```/.exec(report)?.[1];
  if (json === undefined) throw new Error('報告裡沒有 JSON 區塊');
  return json;
}
const reportJson = (report: string) => JSON.parse(jsonBlock(report));

describe('被回報的那一句', () => {
  it('報告帶格式版本，被回報那一句的 Line id、原文、讀者看到的譯文放在 JSON 裡', () => {
    const report = reportText(
      input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍'), balloon(2, 'かぜがつよい', '風好大')], looseText: [] })], {
        reported: { pageHash: 'h1', lineId: 'b2' },
      }),
    );

    const json = reportJson(report);
    expect(json.formatVersion).toBe(2);
    expect(json.reportedLine).toEqual({ id: 'P1-L2', original: 'かぜがつよい', translation: '風好大', notes: [] });
    expect(report).toContain('以下文字由回報者選擇公開');
  });

  it('Unreadable 的句子也能回報：原文照附，畫面上沒有譯文就寫 null', () => {
    const json = reportJson(
      reportText(
        input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [loose(2, 'ぁぃぅ', '', { unreadable: true })] })], {
          reported: { pageHash: 'h1', lineId: 'l2' },
        }),
      ),
    );

    expect(json.reportedLine).toEqual({ id: 'P1-L2', original: 'ぁぃぅ', translation: null, notes: [] });
  });

  it('原文出現在這一句裡的 Notes Entry 附上原文與譯名；讀音、類別、說話方式與這一句沒用到的條目都不附', () => {
    const report = reportText(
      input([page('h1', { balloons: [balloon(1, 'ミナセさんはどこ', '水瀨小姐在哪'), balloon(2, 'ホシノがきた', '星野來了')], looseText: [] })], {
        context: {
          pages: [],
          notes: [
            { seriesId: 's1', 原文: 'ミナセ', 讀音: 'みなせ', 譯文: '水瀨', 類別: '人名', locked: false, 自稱: '我', 語氣: '冷淡', 稱呼: '學姊' },
            { seriesId: 's1', 原文: 'ホシノ', 讀音: 'ほしの', 譯文: '星野', 類別: '人名', locked: false },
            { seriesId: 's1', 原文: 'ツキヨ町', 讀音: 'つきよちょう', 譯文: '月夜町', 類別: '地名', locked: true },
          ],
        },
      }),
    );

    expect(reportJson(report).reportedLine.notes).toEqual([{ original: 'ミナセ', translation: '水瀨' }]);
    expect(report).not.toMatch(/みなせ|ホシノ|星野|ツキヨ町|月夜町|人名|冷淡|學姊/);
  });

  it('這一句沒有用到任何 Notes Entry：notes 是空的', () => {
    const json = reportJson(reportText(input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [] })])));

    expect(json.reportedLine.notes).toEqual([]);
  });

  it('還沒翻譯的頁：讀者畫面上沒有譯文，譯文寫 null', () => {
    const notTranslated = page('h1', { balloons: [balloon(1, 'そらがあおい', '')], looseText: [] }, {
      transcript: { state: 'done', text: { balloons: [balloon(1, 'そらがあおい', '')], looseText: [] }, translated: false },
    });

    expect(reportJson(reportText(input([notTranslated]))).reportedLine).toEqual({ id: 'P1-L1', original: 'そらがあおい', translation: null, notes: [] });
  });

  it('第二頁的句子：Line id 用它在畫面上的頁序', () => {
    const json = reportJson(
      reportText(
        input([page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [] }), page('h2', { balloons: [balloon(1, 'あめがふる', '下雨了')], looseText: [] })], {
          reported: { pageHash: 'h2', lineId: 'b1' },
        }),
      ),
    );

    expect(json.reportedLine).toEqual({ id: 'P2-L1', original: 'あめがふる', translation: '下雨了', notes: [] });
  });

  it('那一句已經不在畫面上（翻了頁、重新翻譯過）：不產生報告，回傳 lineGone 讓讀者回逐字稿重選', () => {
    const pages = [page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [] })];

    expect(problemReport(input(pages, { reported: { pageHash: 'h9', lineId: 'b1' } }))).toEqual({ ok: false, reason: 'lineGone' });
    expect(problemReport(input(pages, { reported: { pageHash: 'h1', lineId: 'b7' } }))).toEqual({ ok: false, reason: 'lineGone' });
  });

  it('findReportedLine：找回旗子點的那一句在畫面上的頁序、閱讀順序、原文與讀者看到的譯文（側邊欄 toast 的「右頁第 2 句」也用它）', () => {
    const pages = [
      page('h1', { balloons: [balloon(1, 'そらがあおい', '天空好藍')], looseText: [] }),
      page('h2', { balloons: [balloon(1, 'あめがふる', '下雨了')], looseText: [loose(2, 'ざあざあ', '嘩啦嘩啦')] }),
    ];

    expect(findReportedLine(pages, { pageHash: 'h2', lineId: 'l2' })).toEqual({ found: true, pageIndex: 1, order: 2, original: 'ざあざあ', translation: '嘩啦嘩啦' });
    expect(findReportedLine(pages, { pageHash: 'h3', lineId: 'b1' })).toEqual({ found: false });
  });
});

describe('報告裡的文字只有被回報那一句（會貼到公開的 Discussion）', () => {
  it('同一頁其他句子、其他頁的原文與譯文、讀音、羅馬拼音、被丟掉的辨識文字都不在報告裡', () => {
    const report = reportText(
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
    const report = reportText(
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
    const report = reportText(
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
      reportedLine: { id: 'P1-L1', original: 'おはよう', translation: '早安', notes: [] },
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
      reportText(
        input([
          page('h1', { balloons: [balloon(1, 'おはよう', '早安'), balloon(2, 'またね', '再見')], looseText: [] }),
          page('h2', { balloons: [], looseText: [] }, { transcript: { state: 'analyzing' } }),
        ]),
      ),
    ).split('\n');

    expect(rows).toHaveLength(9);
    expect(rows[0]).toMatch(/^\{"formatVersion":2,"extensionVersion":"0\.2\.5",.*\},$/);
    expect(rows[1]).toBe('"reportedLine":{"id":"P1-L1","original":"おはよう","translation":"早安","notes":[]},');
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
      reportText(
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

describe('預先拿好的 context（rememberContext）', () => {
  const cached = (pageHash: string, promptVersion = 'v1'): CachedPageInfo => ({ pageHash, promptVersion, translatedAt: 0, usedNoteCount: 0 });
  const context = (pages: CachedPageInfo[], scrollY = 0): ProblemReportContext => ({ pages, view: { viewport: { width: 1, height: 1 }, devicePixelRatio: 1, scroll: { y: scrollY, height: 1 } } });

  it('畫面上的每一頁都記著最新的一份；之後不在畫面上的頁留著它最後一份，不被新的蓋掉', () => {
    let store = rememberContext(new Map(), ['h1', 'h2'], context([cached('h1'), cached('h2')], 10));
    store = rememberContext(store, ['h3'], context([cached('h3')], 20));

    expect(store.get('h1')?.view?.scroll.y).toBe(10);
    expect(store.get('h3')?.view?.scroll.y).toBe(20);
  });

  it('新的一份沒列到的快取紀錄（那一頁被網站蓋掉、SW 不認得了）沿用舊的', () => {
    let store = rememberContext(new Map(), ['h1', 'h2'], context([cached('h1'), cached('h2')]));
    store = rememberContext(store, ['h1', 'h2'], context([cached('h2', 'v2')]));

    expect(store.get('h1')?.pages).toEqual([cached('h2', 'v2'), cached('h1')]);
  });

  it('最多留 REMEMBERED_CONTEXT_PAGES 頁，丟掉最久沒更新的', () => {
    let store: ReadonlyMap<string, ProblemReportContext> = new Map();
    for (let i = 0; i <= REMEMBERED_CONTEXT_PAGES; i++) store = rememberContext(store, [`h${i}`], context([]));

    expect(store.size).toBe(REMEMBERED_CONTEXT_PAGES);
    expect(store.has('h0')).toBe(false);
    expect(store.has(`h${REMEMBERED_CONTEXT_PAGES}`)).toBe(true);
  });
});
