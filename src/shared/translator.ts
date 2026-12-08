/**
 * 可替換的 LLM 呼叫介面（spec #27 第 5 節）。v1 的正式實作是 Claude（#31）；
 * e2e 用 FakeTranslator（spec 第 12 節）。LLM 只看文字，永遠不提供座標、不改閱讀順序（ADR 0001）。
 * 一頁分兩次呼叫（ADR 0005）：① translatePage 只回譯文；② proposeNotes 在背景整理 Series Notes。
 */
import type { Result } from './failure.ts';
import type { Orientation } from './page-text.ts';

/** Series Notes 的一個條目（spec 第 4.2 節）。 */
export interface NotesEntry {
  seriesId: string;
  原文: string;
  讀音: string;
  譯文: string;
  類別: string;
  備註?: string;
  locked: boolean;
  /** 自稱、語氣、稱呼只由人在 side panel 填（ADR 0005：LLM 只看文字，會填到錯的角色身上）。 */
  自稱?: string;
  語氣?: string;
  稱呼?: string;
}

/** 一頁翻譯時用到的條目：當時的原文與譯文（快取的 usedNotes，#38 判斷過時用）。 */
export type UsedNote = Pick<NotesEntry, '原文' | '譯文'>;

/** Prior Pages 裡的一句（GLOSSARY）：不送讀音，unreadable 的不送。 */
export interface TranslatedLine {
  kind: 'balloon' | 'loose';
  原文: string;
  譯文: string;
}

/** 這部 Series 在目前這批之前最近看過、已經翻好的頁，依讀者看過的順序（舊的在前）。 */
export type PriorPage = TranslatedLine[];

export interface TranslateInput extends UsageObservations {
  /** 作品名：Series 的 Original Title（#186），沒有就是讀者取的名稱；未命名的 Provisional Series 不送。 */
  seriesName?: string;
  /**
   * 中文作品名：作品卡的大字（猜的中文譯名，讀者改過名就是讀者的名稱）。原文出現作品名時譯文用它，
   * 不照抄原名的假名。沒有作品名、或跟作品名一樣時不送。
   */
  seriesZhTitle?: string;
  /** v1 整份送。 */
  seriesNotes: NotesEntry[];
  /** 只用來理解前後文，不翻譯（ADR 0005）。 */
  priorPages: PriorPage[];
  /** 依閱讀順序。 */
  items: {
    id: string;
    kind: 'balloon' | 'loose';
    原文: string;
    orientation: Orientation;
  }[];
  /**
   * 只有 Hosted Translation 的長 Page 接續請求有（spec #142「計費」）：同一個 Page 前一次 ① 的 TranslateOutput.usageRecordId，
   * Worker 在條件內只記用量、不扣頁（不進 prompt）。
   */
  pageUsageRecordId?: number;
  /**
   * 只有 Hosted Translation 的 Strip（條漫，#282）有：Worker 照句數計頁（不進 prompt）。stripUsageRecordId 是同一串
   * 第一次翻譯的 TranslateOutput.usageRecordId，接著那一串累計；這一串的第一次不帶。
   */
  strip?: true;
  stripUsageRecordId?: number;
}

/**
 * Hosted Translation 的用量紀錄要記的觀察欄位（#341）：只有數字、旗標與外掛產生的隨機作品 ID，**不進 prompt**。
 * 只有新版外掛會送，Worker 沒收到就存 NULL（讀者可能只同意過舊版，ADR 0015）。Own API Key 也帶著，但 claude-request.ts 不放進 request body，不會送到 Anthropic。
 */
export interface UsageObservations {
  /** 外掛產生的隨機作品 ID（Series.id，UUID），看不出是哪部作品。Worker 只存這個欄位，不從 Notes 條目拿。 */
  seriesId?: string;
  /** 這部作品目前 Series Notes 一共幾條（不是這次送了幾條）；① 與 ② 填同一個數字。 */
  notesEntries?: number;
  /** 讀者要求的 Retranslation（側邊欄的「重新翻譯」、過時提示只重翻一頁）；翻譯失敗後的「重試」不算。 */
  retranslation?: boolean;
}

/** ② 的輸入：這一頁的原文與 ① 的譯文（unreadable 的不送）。 */
export interface NotesInput extends UsageObservations {
  seriesNotes: NotesEntry[];
  /** 依閱讀順序。 */
  items: TranslatedLine[];
  /** 只有 Hosted Translation 有：同一頁 ① 的 TranslateOutput.usageRecordId，Worker 用它把 Notes 的用量歸到這一頁（不進 prompt）。 */
  pageUsageRecordId?: number;
}

/** LLM 對 Series Notes 的變更：新增／補空欄位／建議修改。套用規則在 series-notes.ts（SW 執行）。 */
export interface NotesChanges {
  added: Omit<NotesEntry, 'seriesId' | 'locked'>[];
  /** 補既有條目的空欄位。 */
  filled: { 原文: string; fields: Partial<NotesEntry> }[];
  /** 想改既有條目的譯文。 */
  suggestions: { 原文: string; 建議譯文: string; 理由?: string }[];
}

export interface Usage {
  /** 一般 input＋cache write＋cache read 的總和。 */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /**
   * 寫進 prompt cache 的 input（價格跟一般 input 不同），已經算在 inputTokens 裡（#238）。claude-request.ts 一定會給；
   * 部署中的舊版 Worker 不回、本機快取的舊翻譯也沒有，所以是 optional。
   */
  cacheWriteTokens?: number;
  costUsd: number;
}

/** 一次 LLM 呼叫的花費與模型。 */
export interface CallInfo {
  usage: Usage;
  model: string;
  latencyMs: number;
}

export interface TranslateOutput extends CallInfo {
  /** sfx：LLM 判斷是 Sound Effect（#151）。部署中的舊版 Worker 不回，當成不知道（Loose Text 不覆蓋）。 */
  items: { id: string; 譯文: string; unreadable: boolean; sfx?: boolean }[];
  /**
   * 只有 Hosted Translation 有：這一頁扣頁的那次翻譯的用量紀錄 id（接續請求回的是被接續的那筆）。同一頁的 Notes 請求、
   * 長 Page 的接續請求帶回去（NotesInput／TranslateInput 的 pageUsageRecordId）。
   */
  usageRecordId?: number;
  /**
   * 這一頁有句子沒照規則（空的、留著假名、多出英文）而補翻過才有：asked 是再問了幾句，replaced 是換成補翻答案的有幾句。
   * usage 與 latencyMs 已經是兩次呼叫的總和。補翻失敗時 replaced 是 0、譯文是第一次的。
   */
  recheck?: { asked: number; replaced: number };
  /** 只有 Hosted Translation 的 Strip 請求有（#282）：這一串到這次為止累計翻了幾句、計了幾個 Translated Page。 */
  strip?: { lines: number; pages: number };
}

export interface NotesOutput extends CallInfo {
  notes_changes: NotesChanges;
}

/**
 * 頁面上看得到作品名的文字（#186）：document.title、og:title、前幾個 h1～h3。**不含網址與 hostname**
 * （「不會送出網址」），也不含讀者已有的作品清單（ADR 0010）。
 */
export interface TitleSignals {
  title: string;
  ogTitle: string;
  headings: string[];
}

/** 從 TitleSignals 猜出的作品：work＝猜得出原名；unknown（首頁、列表、登入頁、雜誌合集等）時原名與中文譯名是空字串。 */
export interface SeriesGuessOutput extends CallInfo {
  status: 'work' | 'unknown';
  原名: string;
  /** 只當顯示用的副標（同一部作品每次猜的譯名不一定一樣）。 */
  中文譯名: string;
}

/** 一次已經計費的呼叫：用量（四種 token 都有）與模型。 */
export type BilledCall = { usage: Required<Usage>; model: string };

/**
 * 這時不能翻（#370）：自備金鑰沒有 key、內建翻譯沒登入，或額度用完（三種 reason 同 Worker 402 的 HostedErrorReason）。
 * 不是翻譯失敗：pipeline 跟沒有 Translator 時一樣只顯示原文與讀音，要設定、登入或額度的提示在 side panel。
 */
export type UnavailableReason = 'noApiKey' | 'signedOut' | QuotaReason;

/** 額度用完的三種 reason（Worker 402 帶的 HostedErrorReason 裡的這三種）；只在這裡列一次。 */
export const QUOTA_REASONS = ['freePagesExhausted', 'freePagesPausedToday', 'monthlyLimitReached'] as const;
export type QuotaReason = (typeof QUOTA_REASONS)[number];

export const isQuotaReason = (reason: string): reason is QuotaReason => (QUOTA_REASONS as readonly string[]).includes(reason);
export type Unavailable = { kind: 'unavailable'; reason: UnavailableReason };

/**
 * Claude 回了答案、Anthropic 已經計費，但答案不能用：stop_reason 不是 end_turn（reason 是它的值），或不符合 schema（reason 是 'schema'）。
 * 帶著這次呼叫的用量，Worker 把花掉的錢記進 log（#238）。message 給讀者看，不含 Claude 回答的任何文字。
 */
export type BilledFailure = { kind: 'billed'; message: string; reason: string; call: BilledCall };

/** Translator 預期中的失敗（#370）。重試後仍失敗的 HTTP 錯誤、網路錯誤等非預期的錯誤照樣 throw。 */
export type TranslatorFailure = Unavailable | BilledFailure;
export type TranslatorResult<T, F extends TranslatorFailure = TranslatorFailure> = Result<T, F>;

/** F 是這個實作會回的失敗：Claude 直連只有 BilledFailure，Hosted Translation 只有 Unavailable，FakeTranslator 沒有。 */
export interface Translator<F extends TranslatorFailure = TranslatorFailure> {
  /** ①：只回譯文。 */
  translatePage(input: TranslateInput, signal?: AbortSignal): Promise<TranslatorResult<TranslateOutput, F>>;
  /** ②：只回 notes_changes；條目的譯名照抄這頁譯文裡用的。 */
  proposeNotes(input: NotesInput, signal?: AbortSignal): Promise<TranslatorResult<NotesOutput, F>>;
  /** 從頁面標題猜作品原名，自動歸類 Series（#186）。不算 Translated Page。 */
  guessSeries(input: TitleSignals, signal?: AbortSignal): Promise<TranslatorResult<SeriesGuessOutput, F>>;
}
