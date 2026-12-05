/** Problem Report 測試用的假頁面（problem-report.test.ts 與 read-problem-report.test.ts 共用）。字串都是虛構的。 */
import type { PageView } from '../shared/messages.ts';
import type { BalloonText, LooseText, PageText } from '../shared/page-text.ts';
import { problemReport, type ProblemReportInput } from '../shared/problem-report.ts';

export const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };

export function balloon(order: number, 原文: string, 譯文: string, more: Partial<BalloonText> = {}): BalloonText {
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

export function loose(order: number, 原文: string, 譯文: string, more: Partial<LooseText> = {}): LooseText {
  return { id: `l${order}`, order, bbox: box, orientation: 'horizontal', 原文, 讀音: '', 讀音來源: 'kuromoji', 譯文, unreadable: false, ...more };
}

export function page(pageHash: string, text: PageText, more: Partial<PageView> = {}): PageView {
  return {
    anchorId: 'a1',
    pageHash,
    rect: { x: 0, y: 0, width: 800, height: 1200 },
    thumbnail: 'data:image/jpeg;base64,THUMB',
    transcript: { state: 'done', text, translated: true, translation: { source: 'translated', model: 'claude-test', latencyMs: 1200, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, costUsd: 0.001 } } },
    ...more,
  };
}

export const reportInput = (pages: PageView[], more: Partial<ProblemReportInput> = {}): ProblemReportInput => ({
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

/** 產生報告的全文；那一句不在畫面上（problemReport 回 ok: false）時讓測試失敗。 */
export function reportText(input: ProblemReportInput): string {
  const result = problemReport(input);
  if (!result.ok) throw new Error(`沒有產生報告：${result.reason}`);
  return result.text;
}
