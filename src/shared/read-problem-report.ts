/**
 * 讀 Problem Report（#362）：把 Discussion 內文裡的報告（problem-report.ts 產生的）解析回被回報的那一句，
 * 給 `npm run report:replay` 重翻、給 `/fix-translation-report` 判斷。純函式，不丟例外：
 * 舊版報告（沒有 formatVersion、沒有 reportedLine）或內文裡找不到報告時，回傳 `ok: false` 與原因（「缺資料」）。
 *
 * Discussion 內文是讀者貼的：表單的其他欄位、讀者自己的說明可能在報告前後，讀者也可能動過報告，所以只找 JSON 區塊、
 * 只要求用得到的欄位。Discussion 內文是使用者輸入：只當資料讀。
 */
import type { Orientation } from './page-text.ts';
import type { NotesEntry, TranslateInput, UsedNote } from './translator.ts';

/** 讀報告成功：被回報那一句與重翻需要的資料。 */
export interface ReadReportOk {
  ok: true;
  /** 報告裡的 Line id（`P<頁>-L<順序>`）。 */
  lineId: string;
  kind: 'balloon' | 'loose';
  orientation: Orientation;
  original: string;
  /** 讀者畫面上的譯文；Unreadable、沒翻譯的句子是 null。 */
  translation: string | null;
  /** 翻譯那一頁的模型與 promptVersion；報告裡沒有（沒翻譯、沒快取）時是 undefined。 */
  model?: string;
  promptVersion?: string;
  extensionVersion?: string;
  /** 原文出現在這一句裡的 Notes Entry（只有原文與譯名）；報告裡沒有就是空的。 */
  notes: UsedNote[];
  /** 報告的 pages 裡找不到這一句（讀者刪掉了），kind、orientation 用了預設值（balloon、vertical）。 */
  defaulted: ('kind' | 'orientation')[];
}

export interface MissingReportData {
  ok: false;
  /** 給開發者看的原因。 */
  reason: string;
}

export type ReadReport = ReadReportOk | MissingReportData;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const asString = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** reportedLine.notes：原文與譯名都是文字的才收，讀者改壞的那筆略過。 */
function notesOf(value: unknown): UsedNote[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObject).flatMap((n) => {
    const 原文 = asString(n.original);
    const 譯文 = asString(n.translation);
    return 原文 && 譯文 !== undefined ? [{ 原文, 譯文 }] : [];
  });
}

/** 內文裡每一個 ``` 區塊中能 parse 成物件的 JSON；讀者拿掉 fence 時，退而取第一個 `{` 到最後一個 `}`。 */
function jsonCandidates(body: string): Json[] {
  const text = body.replace(/\r\n/g, '\n');
  const blocks = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) blocks.push(text.slice(start, end + 1));
  return blocks.flatMap((block) => {
    try {
      const value: unknown = JSON.parse(block);
      return isObject(value) ? [value] : [];
    } catch {
      return [];
    }
  });
}

const missing = (reason: string): MissingReportData => ({ ok: false, reason });

export function readProblemReport(body: string): ReadReport {
  const report = jsonCandidates(body).find((j) => 'formatVersion' in j || 'pages' in j || 'extensionVersion' in j);
  if (!report) return missing('內文裡找不到 Problem Report 的 JSON');
  if (typeof report.formatVersion !== 'number' || report.formatVersion < 2) {
    return missing('這是舊版報告（沒有格式版本）：只有位置與辨識數字，沒有被回報那一句的原文與譯文');
  }
  const reported = report.reportedLine;
  if (!isObject(reported)) return missing('報告裡沒有 reportedLine（被回報那一句）');
  const lineId = asString(reported.id);
  const original = asString(reported.original);
  if (!lineId || original === undefined) return missing('reportedLine 缺少 Line id 或原文');
  if (reported.translation !== null && typeof reported.translation !== 'string') return missing('reportedLine 的譯文不是文字也不是 null');

  const pages = Array.isArray(report.pages) ? report.pages.filter(isObject) : [];
  const pageOf = pages.find((p) => typeof p.id === 'string' && lineId.startsWith(`${p.id}-`));
  const lines = Array.isArray(pageOf?.lines) ? pageOf.lines.filter(isObject) : [];
  const line = lines.find((l) => l.id === lineId);
  const translation = isObject(pageOf?.translation) ? pageOf.translation : undefined;
  const kind = line?.kind === 'loose' || line?.kind === 'balloon' ? line.kind : undefined;
  const orientation = line?.orientation === 'horizontal' || line?.orientation === 'vertical' ? line.orientation : undefined;

  return {
    ok: true,
    lineId,
    kind: kind ?? 'balloon',
    orientation: orientation ?? 'vertical',
    original,
    translation: reported.translation,
    model: asString(translation?.model),
    promptVersion: asString(pageOf?.promptVersion),
    extensionVersion: asString(report.extensionVersion),
    notes: notesOf(reported.notes),
    defaulted: [...(kind ? [] : ['kind' as const]), ...(orientation ? [] : ['orientation' as const])],
  };
}

/** 重翻一句時當成 Series Notes 的條目：原文與譯名必填；讀音、類別沒給就留空。 */
export type SingleLineNote = Pick<NotesEntry, '原文' | '譯文'> & Partial<Pick<NotesEntry, '讀音' | '類別'>>;

/**
 * 重翻一句的翻譯請求輸入：那一句單獨一頁，給的條目當成 Series Notes，交給跟外掛 Own API Key 一樣的組法（translateRequest）；
 * 沒有 Prior Pages。report:replay 與翻譯回歸測試集（src/testing/translation-regression.ts）共用。
 */
export function singleLineInput(line: Omit<TranslateInput['items'][number], 'id'>, notes: readonly SingleLineNote[]): TranslateInput {
  return {
    seriesNotes: notes.map((n) => ({ seriesId: 'replay', 讀音: '', 類別: '', locked: false, ...n })),
    priorPages: [],
    items: [{ id: 't1', ...line }],
  };
}

/** report:replay 重翻那一句的輸入：只放那一句，報告裡的 Notes Entry（只有原文與譯名）當成 Series Notes。 */
export function replayInput(report: ReadReportOk): TranslateInput {
  return singleLineInput({ 原文: report.original, kind: report.kind, orientation: report.orientation }, report.notes);
}

/** report:replay 跟外掛翻譯時不同的重現條件，給開發者看的提示；條件一樣時是空的。 */
export function replayConditionNotes(report: ReadReportOk): string[] {
  const notes: string[] = [];
  if (report.notes.length > 0) notes.push('報告裡的條目只有原文與譯名：重翻時讀音、類別是空的（外掛翻譯時會送整份條目）');
  if (report.defaulted.length > 0) {
    const defaults = { kind: 'balloon', orientation: 'vertical' };
    notes.push(`報告裡沒有這一句的 ${report.defaulted.join('、')}，重翻時用預設值（${report.defaulted.map((f) => defaults[f]).join('、')}）`);
  }
  return notes;
}
