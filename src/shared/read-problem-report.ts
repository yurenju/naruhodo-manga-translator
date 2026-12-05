/**
 * 讀 Problem Report（#362）：把 Discussion 內文裡的報告（problem-report.ts 產生的）解析回被回報的那一句，
 * 給 `npm run report:replay` 重翻、給 `/fix-translation-report` 判斷。純函式，不丟例外：
 * 舊版報告（沒有 formatVersion、沒有 reportedLine）或內文裡找不到報告時，回傳 `ok: false` 與原因（「缺資料」）。
 *
 * Discussion 內文是讀者貼的：表單的其他欄位、讀者自己的說明可能在報告前後，讀者也可能動過報告，所以只找 JSON 區塊、
 * 只要求用得到的欄位。Discussion 內文是使用者輸入：只當資料讀。
 */
import type { Orientation } from './page-text.ts';

export interface ReportedLine {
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
}

export interface MissingReportData {
  ok: false;
  /** 給開發者看的原因。 */
  reason: string;
}

export type ReadReport = ReportedLine | MissingReportData;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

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
  const lineId = str(reported.id);
  const original = str(reported.original);
  if (!lineId || original === undefined) return missing('reportedLine 缺少 Line id 或原文');
  if (reported.translation !== null && typeof reported.translation !== 'string') return missing('reportedLine 的譯文不是文字也不是 null');

  const pages = Array.isArray(report.pages) ? report.pages.filter(isObject) : [];
  const pageOf = pages.find((p) => typeof p.id === 'string' && lineId.startsWith(`${p.id}-`));
  const lines = Array.isArray(pageOf?.lines) ? pageOf.lines.filter(isObject) : [];
  const line = lines.find((l) => l.id === lineId);
  const translation = isObject(pageOf?.translation) ? pageOf.translation : undefined;

  return {
    ok: true,
    lineId,
    kind: line?.kind === 'loose' ? 'loose' : 'balloon',
    orientation: line?.orientation === 'horizontal' ? 'horizontal' : 'vertical',
    original,
    translation: reported.translation,
    model: str(translation?.model),
    promptVersion: str(pageOf?.promptVersion),
    extensionVersion: str(report.extensionVersion),
  };
}
