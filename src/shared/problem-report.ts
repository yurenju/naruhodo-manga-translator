import type { DisplaySettings } from './display-settings.ts';
import type { LineRef, ModelStatus, PageView, ProblemReportView } from './messages.ts';
import type { PageMode } from './page-mode.ts';
import type { BalloonText, LooseText, RatioRect } from './page-text.ts';
import { usedNotes } from './series-notes.ts';
import type { TranslationMode } from './translation-mode.ts';
import type { NotesEntry, UsedNote } from './translator.ts';

/**
 * Problem Report（問題回報，GLOSSARY）：讀者在 side panel 逐字稿的某一句按旗子，把畫面上的 Page 寫成一份給開發者除錯的 JSON，
 * 讀者自己貼到公開的 Discussions。
 *
 * 報告裡的文字只有被回報的那一句（reportedLine）：它的 Line id、原文、讀者畫面上的譯文，以及原文出現在這一句裡的
 * Notes Entry（只有原文與譯名），由回報者選擇公開（PRIVACY.md「Reporting a problem」）。其他都只有數字：同一頁其他句子、
 * 其他 Page 只記位置、字數與辨識數字，沒有它們的原文、譯文，也沒有讀音、這一句沒用到的 Notes Entry、條目的其他欄位、
 * 作品名稱和圖片（縮圖、擦除小圖都是截圖切出來的）。
 * 貼到公開的地方，整頁的對白加上翻譯就是在散布別人的作品；只帶一句，相當於引用一小句當證據。
 * 所以每句的欄位是一個一個挑出來的，不展開整個物件；之後 PageText 多了欄位也不會自己跑進報告。
 * 讀報告的一方靠 formatVersion 分辨舊版（PROBLEM_REPORT_FORMAT_VERSION）。
 *
 * 找回讀者看的那一頁：在 debug Chrome 打開 pageUrl、捲到 scroll.y，再用 findSamePage 比 pageHash。
 * pageHash 是 perceptual hash，視窗大小不同算出來會差幾個 bit，不能用 === 比。
 */
export interface ProblemReportInput {
  extensionVersion: string;
  userAgent: string;
  translationMode: TranslationMode;
  pageMode: PageMode;
  /** ⚙ 設定頁「顯示」的兩個開關：tooltip 與逐字稿的版面跟著變，回報版面問題時要知道。 */
  displaySettings: DisplaySettings;
  modelStatus: ModelStatus;
  /** side panel 手上的畫面上的 Page（依閱讀順序）。 */
  pages: PageView[];
  /** SW 補上 side panel 拿不到的（ProblemReportContext）。 */
  context: ProblemReportContext;
  /** 讀者按旗子回報的那一句：報告只附上這一句的文字。 */
  reported: LineRef;
}

/**
 * 報告的格式版本（JSON 的 formatVersion）。讀報告的一方靠它分辨舊版：沒有這個欄位的是第 1 版，只有數字、沒有任何文字。
 * 第 2 版加上 reportedLine（被回報那一句的 Line id、原文、讀者看到的譯文，以及 notes：這一句用到的 Notes Entry 的原文與譯名）。
 */
export const PROBLEM_REPORT_FORMAT_VERSION = 2;

/** panel:problemReport 的回應：SW 與 content script 才知道的。 */
export interface ProblemReportContext {
  /** 頁面網址只留 origin＋path（跟網址模式一樣，`?`、`#` 之後可能有登入 token）。 */
  pageUrl?: string;
  /** 瀏覽器縮放比例（1＝100%）。 */
  zoom?: number;
  view?: ProblemReportView;
  /** 翻譯快取裡這幾頁的紀錄；沒有快取的頁不列。 */
  pages: CachedPageInfo[];
  /**
   * 這個 tab 的作品目前的 Series Notes；沒啟動、沒有作品就沒有。整份送給 side panel，
   * 報告只挑原文出現在那一句裡的、只留原文與譯名（reportedNotes）。
   */
  notes?: readonly NotesEntry[];
}

/** side panel 預先拿好的 ProblemReportContext 最多留幾頁：讀很久也不會一直長大。 */
export const REMEMBERED_CONTEXT_PAGES = 32;

/**
 * side panel 在逐字稿更新時預先跟 SW 拿的 ProblemReportContext，依 pageHash 累積（#380）：每一頁記著它還在畫面上時拿到的那一份。
 * 按旗子時直接用被回報那一頁的，不用當場 await SW：有些網站在漫畫頁失去焦點時把頁面蓋掉，等 SW 回應時那一頁可能已經不在了。
 * 新的一份沒列到的快取紀錄（那一頁剛好被蓋掉、SW 已經不認得）沿用舊的一份。
 */
export function rememberContext(
  store: ReadonlyMap<string, ProblemReportContext>,
  onScreen: readonly string[],
  context: ProblemReportContext,
): Map<string, ProblemReportContext> {
  const next = new Map(store);
  const listed = new Set(context.pages.map((c) => c.pageHash));
  for (const pageHash of onScreen) {
    const kept = next.get(pageHash)?.pages.filter((c) => !listed.has(c.pageHash)) ?? [];
    // 刪掉再放回去：Map 照放入的順序，最久沒更新的在最前面，超過上限就從前面丟
    next.delete(pageHash);
    next.set(pageHash, { ...context, pages: [...context.pages, ...kept] });
  }
  for (const pageHash of next.keys()) {
    if (next.size <= REMEMBERED_CONTEXT_PAGES) break;
    next.delete(pageHash);
  }
  return next;
}

/**
 * 被回報那一句用到的 Notes Entry：原文出現在這一句的原文裡的（跟外掛翻譯時記 usedNotes 用同一套比對），只留原文與譯名。
 * 讀音、類別、說話方式都不放：報告是公開的，只附修這一句需要的最少文字。
 */
export function reportedNotes(notes: readonly UsedNote[] | undefined, original: string): UsedNote[] {
  return usedNotes(notes ?? [], [original]);
}

export interface CachedPageInfo {
  pageHash: string;
  promptVersion: string;
  translatedAt: number;
  /** 翻譯這頁時用了幾筆 Series Notes（內容是角色名之類的專有名詞，不放）。 */
  usedNoteCount: number;
}

type ReportLine = { kind: 'balloon'; text: BalloonText } | { kind: 'loose'; text: LooseText };

/** 一頁的句子照閱讀順序（Balloon 與 Loose Text 共用一串 order）。 */
function linesOf(page: PageView): ReportLine[] {
  if (page.transcript.state !== 'done') return [];
  const { balloons, looseText } = page.transcript.text;
  return [
    ...balloons.map((text): ReportLine => ({ kind: 'balloon', text })),
    ...looseText.map((text): ReportLine => ({ kind: 'loose', text })),
  ].sort((a, b) => a.text.order - b.text.order);
}

/** P1 是畫面上第 1 頁，P1-L3 是它閱讀順序第 3 句。 */
const pageId = (pageIndex: number) => `P${pageIndex + 1}`;
const reportLineId = (pageIndex: number, order: number) => `${pageId(pageIndex)}-L${order}`;

/** 比例座標留三位小數就夠看出框歪在哪，報告短一點（Discussion 內文上限約 65 KB）。 */
const round = (n: number) => Math.round(n * 1000) / 1000;
const ratioBox = (r: RatioRect) => [round(r.x), round(r.y), round(r.w), round(r.h)];

function lineJson(pageIndex: number, line: ReportLine) {
  const t = line.text;
  const boxes = line.kind === 'balloon' ? { balloonBbox: ratioBox(line.text.balloonBbox), textBbox: ratioBox(line.text.textBbox) } : { bbox: ratioBox(line.text.bbox) };
  return {
    id: reportLineId(pageIndex, t.order),
    kind: line.kind,
    orientation: t.orientation,
    ...boxes,
    chars: [...t.原文].length,
    translated: t.譯文 !== '',
    unreadable: t.unreadable,
    ocrConfidence: t.ocrConfidence === undefined ? undefined : round(t.ocrConfidence),
    ocrDroppedChars: t.ocrDropped === undefined ? undefined : [...t.ocrDropped].length,
    sfx: t.sfx,
    eraseLuminance: t.eraseLuminance,
  };
}

function pageJson(page: PageView, pageIndex: number, cached: CachedPageInfo | undefined) {
  const { transcript } = page;
  const done = transcript.state === 'done' ? transcript : undefined;
  return {
    id: pageId(pageIndex),
    pageHash: page.pageHash,
    rect: page.rect,
    subRect: page.subRect && ratioBox(page.subRect),
    long: page.stripes ? true : undefined,
    state: transcript.state,
    error: transcript.state === 'error' ? transcript.message : undefined,
    translation: done?.translation && { source: done.translation.source, model: done.translation.model, latencyMs: done.translation.latencyMs },
    translateError: done?.translateError,
    stale: done?.stale,
    promptVersion: cached?.promptVersion,
    translatedAt: cached && new Date(cached.translatedAt).toISOString(),
    usedNotes: cached?.usedNoteCount,
  };
}

/**
 * 把 `obj` 寫成一行 JSON，`encodedEntries` 的每個欄位（已編好的 `"key":value`）各一行，最後加上陣列 `key`，陣列每個元素各一行（元素已是 JSON 字串）。
 * 報告的 JSON 一句一行：不縮排會擠成一長行，整份縮排又會把 bbox 拆成一個數字一行、長度翻倍。
 */
function withRows(obj: object, key: string, rows: string[], encodedEntries: string[] = []): string {
  const head = JSON.stringify(obj);
  const open = head === '{}' ? '{' : `${head.slice(0, -1)},`;
  const lead = encodedEntries.length ? `\n${encodedEntries.join(',\n')},\n` : '';
  return `${open}${lead}${JSON.stringify(key)}:[${rows.length ? `\n${rows.join(',\n')}\n` : ''}]}`;
}

function pageRows(page: PageView, pageIndex: number, cached: CachedPageInfo | undefined): string {
  const info = pageJson(page, pageIndex, cached);
  if (page.transcript.state !== 'done') return JSON.stringify(info);
  return withRows(info, 'lines', linesOf(page).map((line) => JSON.stringify(lineJson(pageIndex, line))));
}

/**
 * 讀者畫面上那一句的譯文：沒翻譯、Unreadable（逐字稿不顯示譯文）或譯文是空的都是 null，報告明確寫「沒有」。
 * 學習模式收起來的譯文也算看得到（點開就有）。
 */
export function seenTranslation(translated: boolean, text: BalloonText | LooseText): string | null {
  if (!translated || text.unreadable || text.譯文 === '') return null;
  return text.譯文;
}

/** 旗子點的那一句在畫面上的哪裡（findReportedLine）；翻了頁、重新翻譯後那一句不在了就是 found: false。 */
export type ReportedLineLookup = { found: true; pageIndex: number; order: number; original: string; translation: string | null } | { found: false };

/** 從畫面上的 Page 找回被回報那一句：頁序（Line id 的 P）、閱讀順序、原文與讀者看到的譯文。報告與側邊欄 toast 的「右頁第 2 句」共用。 */
export function findReportedLine(pages: readonly PageView[], { pageHash, lineId }: LineRef): ReportedLineLookup {
  const pageIndex = pages.findIndex((p) => p.pageHash === pageHash);
  const page = pages[pageIndex];
  const line = page && linesOf(page).find((l) => l.text.id === lineId);
  if (!page || page.transcript.state !== 'done' || !line) return { found: false };
  return { found: true, pageIndex, order: line.text.order, original: line.text.原文, translation: seenTranslation(page.transcript.translated, line.text) };
}

/** problemReport 的結果：那一句已經不在畫面上（lineGone）是預期中會發生的，toast 請讀者再按一次那一句的旗子。 */
export type ProblemReportResult = { ok: true; text: string } | { ok: false; reason: 'lineGone' };

export function problemReport(input: ProblemReportInput): ProblemReportResult {
  const { context } = input;
  const found = findReportedLine(input.pages, input.reported);
  if (!found.found) return { ok: false, reason: 'lineGone' };
  // 被回報那一句：只有它的原文與譯文進報告
  const reported = {
    id: reportLineId(found.pageIndex, found.order),
    original: found.original,
    translation: found.translation,
    notes: reportedNotes(context.notes, found.original).map((n) => ({ original: n.原文, translation: n.譯文 })),
  };
  const data = {
    formatVersion: PROBLEM_REPORT_FORMAT_VERSION,
    extensionVersion: input.extensionVersion,
    userAgent: input.userAgent,
    translationMode: input.translationMode,
    pageMode: input.pageMode,
    displaySettings: input.displaySettings,
    ocr: input.modelStatus,
    pageUrl: context.pageUrl,
    zoom: context.zoom,
    viewport: context.view?.viewport,
    devicePixelRatio: context.view?.devicePixelRatio,
    scroll: context.view?.scroll,
  };
  const pages = input.pages.map((page, i) => pageRows(page, i, context.pages.find((c) => c.pageHash === page.pageHash)));
  const json = withRows(data, 'pages', pages, [`"reportedLine":${JSON.stringify(reported)}`]);
  const text = [
    `給開發者除錯用：畫面上每一頁、每一句的位置和辨識數字，以及回報的那一句（${reported.id}）的原文、譯文與用到的角色與用語。沒有圖片，也沒有其他句子的文字。`,
    `以下文字由回報者選擇公開：${reported.id} 的原文、回報者看到的譯文與這一句用到的角色與用語（JSON 的 reportedLine）。`,
    '```json\n' + json + '\n```',
  ].join('\n\n');
  return { ok: true, text };
}
