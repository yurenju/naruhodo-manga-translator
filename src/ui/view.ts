import { FREE_PAGES, MONTHLY_PAGES, REFUND_WINDOW_DAYS, STRIP_LINES_PER_PAGE, lowQuota, pageCount, type BillingPeriod, type Quota, type RefundInfo } from '../shared/hosted-api.ts';
import type { ConsentState } from '../shared/data-consent.ts';
import type { ModelStatus, PageView } from '../shared/messages.ts';
import type { SeriesOption } from '../shared/series.ts';
import { readingOrder, type SpreadSide } from '../shared/spread-order.ts';
import type { TranslationMode } from '../shared/translation-mode.ts';
import type { BadgeTone } from './components.tsx';
import { CONTACT_EMAIL } from './links.ts';
import { billingPeriodOffer, SUBSCRIPTION_OFFERS, subscriptionHeadline, usd, type BillingPeriodOffer } from './pricing.ts';


/** 頁首：單頁是「第 N 頁」；Spread 是「右頁」＋「先讀」。 */
export interface PageHeading {
  title: string;
  order?: string;
}

/** side panel 列出的一個 Page。 */
export interface PageEntry {
  page: PageView;
  side: SpreadSide | undefined;
  heading: PageHeading;
  /** 頁首右側的翻譯狀態；undefined＝不顯示。 */
  translationStatus: string | undefined;
  /** 頁首右側的進度（跟翻譯狀態同一個位置）：同一件事只在這裡說一次，固定列不再重複；undefined＝沒在跑。 */
  progress: '辨識中' | '翻譯中' | undefined;
}

/** 底部狀態列：翻譯中、或已翻譯的摘要；undefined＝沒有譯文，不顯示。 */
export type OverallStatus = { kind: 'translating' } | { kind: 'summary'; text: string } | undefined;

/** side panel 該顯示什麼（元件只負責畫出來）。 */
export interface SidePanelView {
  pages: PageEntry[];
  status: OverallStatus;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;

function heading(side: SpreadSide | undefined, number: number): PageHeading {
  if (side === undefined) return { title: `第 ${number} 頁` };
  return side === 'right' ? { title: '右頁', order: '先讀' } : { title: '左頁', order: '後讀' };
}

/**
 * 「已翻譯」或「快取」・模型・秒數・費用（spec #27 第 8 節）；快取時是當初翻譯的模型與數字。翻好、沒在重翻也沒失敗才顯示。
 * 內建翻譯不顯示模型與費用（#92 畫面定案），只有秒數。
 */
function translationStatus({ transcript }: PageView, mode: TranslationMode): string | undefined {
  if (transcript.state !== 'done' || !transcript.translation || transcript.translating || transcript.translateError) return undefined;
  const { source, model, latencyMs, usage } = transcript.translation;
  const label = source === 'cache' ? '快取' : '已翻譯';
  if (mode === 'hosted') return `${label}・${seconds(latencyMs)}`;
  return `${label}・${model}・${seconds(latencyMs)}・$${usage.costUsd.toFixed(4)}`;
}

function progress({ transcript }: PageView): PageEntry['progress'] {
  if (transcript.state === 'analyzing') return '辨識中';
  return transcript.state === 'done' && transcript.translating ? '翻譯中' : undefined;
}

const dollars = (usd: number) => (Number.isNaN(usd) ? '費用未知' : `$${usd.toFixed(5)}`);

/** 底部狀態列（spec #27 第 8 節）：已翻譯・模型・秒數・費用。多個 Page 時加總。內建翻譯不顯示模型與費用。 */
function overallStatus(pages: PageView[], mode: TranslationMode): OverallStatus {
  const done = pages.flatMap((p) => (p.transcript.state === 'done' ? [p.transcript] : []));
  if (done.some((t) => t.translating)) return { kind: 'translating' };
  const infos = done.flatMap((t) => (t.translated && t.translation ? [t.translation] : []));
  if (infos.length === 0) return undefined;
  // 這頁的提示在逐字稿上方；狀態列只說有更新（#38）
  const notesUpdated = done.some((t) => t.stale === 'notes');
  const models = [...new Set(infos.map((i) => i.model))].join('、');
  const latency = infos.reduce((sum, i) => sum + i.latencyMs, 0);
  const cost = infos.reduce((sum, i) => sum + i.usage.costUsd, 0);
  const prefix = `${notesUpdated ? '角色與用語已更新 · ' : ''}已翻譯 ${infos.length} 頁`;
  const text = mode === 'hosted' ? `${prefix} · ${seconds(latency)}` : `${prefix} · ${models} · ${seconds(latency)} · ${dollars(cost)}`;
  return { kind: 'summary', text };
}

export function sidePanelView(pages: PageView[], mode: TranslationMode): SidePanelView {
  return {
    pages: readingOrder(pages).map(({ page, side }, i) => ({
      page,
      side,
      heading: heading(side, i + 1),
      translationStatus: translationStatus(page, mode),
      progress: progress(page),
    })),
    status: overallStatus(pages, mode),
  };
}

/** 能不能翻譯取決於翻譯模式（spec #86）：內建翻譯看有沒有登入，自備金鑰看有沒有 key。 */
export type TranslationAccess = { mode: 'hosted'; signedIn: boolean } | { mode: 'ownKey'; hasKey: boolean };

/** 現在送得出翻譯嗎：目前翻譯模式已登入／有 key，而且同意了。不能時「翻譯此頁」按了也沒用，改由設定提示帶路。 */
export function canTranslate(access: TranslationAccess, consented: boolean | undefined): boolean {
  return consented === true && (access.mode === 'hosted' ? access.signedIn : access.hasKey);
}

/**
 * 底部的翻譯按鈕：translate＝「翻譯此頁」，只翻還沒翻譯的頁（沒有 key、翻譯失敗），翻好的不重翻；
 * retranslate＝「重新翻譯」，畫面上的頁都翻好了（含快取）時整個畫面重來（Retranslation，從辨識開始）。
 * 還有頁在辨識或翻譯時不放「重新翻譯」，避免連按重複扣頁；送不出翻譯時都不放，由設定提示帶路。
 */
export function translateAction(pages: PageView[], translatable: boolean): 'translate' | 'retranslate' | undefined {
  if (!translatable || pages.length === 0) return undefined;
  if (hasUntranslated(pages)) return 'translate';
  if (pages.every(({ transcript: t }) => t.state === 'done' && !t.translating)) return 'retranslate';
  return undefined;
}

/** 有辨識完、還沒翻譯的頁（沒有 key、翻譯失敗、額度用完）。 */
export function hasUntranslated(pages: PageView[]): boolean {
  return pages.some(isUntranslated);
}

const isUntranslated = ({ transcript: t }: PageView): boolean => t.state === 'done' && !t.translated;

/**
 * 逐字稿上方的提示：signedOut＝「尚未登入」（內建翻譯），noKey＝「尚未設定 API key」（自備金鑰），
 * hostedHint＝「現在也可以改用內建翻譯」（從舊版更新、仍用自備金鑰，只出現一次，#93）。
 */
export type SetupNotice = 'signedOut' | 'noKey' | 'hostedHint' | undefined;

/** 資料使用說明卡（Data Use Consent）：first＝沒同意過，「翻譯前請先確認資料怎麼使用」；updated＝同意過舊版，「資料使用說明更新了」。 */
export type ConsentCard = 'first' | 'updated' | undefined;

/**
 * 翻譯前的設定提示（#91）。同意依翻譯模式各自記（shared/data-consent.ts），consent 是目前模式的。
 * 沒同意就顯示說明卡；內建翻譯沒登入時同意在登入時取得（按「同意並寄送驗證碼」），所以只顯示「尚未登入」。
 * 還登入著、只是說明改版了：只補同意，不用重新登入。consent 還在讀（undefined）時什麼都不顯示。
 */
export function setupNotices({
  access,
  consent,
  untranslated,
  hostedHint = false,
}: {
  access: TranslationAccess;
  consent: ConsentState | undefined;
  /** 有沒翻譯的頁（自備金鑰的提示只在這時出現）。 */
  untranslated: boolean;
  /** 內建翻譯提示還沒關掉。 */
  hostedHint?: boolean;
}): { consentCard: ConsentCard; notice: SetupNotice } {
  if (consent === undefined) return { consentCard: undefined, notice: undefined };
  if (access.mode === 'hosted' && !access.signedIn) return { consentCard: undefined, notice: 'signedOut' };
  const consentCard = consent === 'agreed' ? undefined : consent === 'outdated' ? 'updated' : 'first';
  if (access.mode === 'hosted') return { consentCard, notice: undefined };
  const notice = untranslated && !access.hasKey ? 'noKey' : hostedHint ? 'hostedHint' : undefined;
  return { consentCard, notice };
}

/** 逐字稿上方提示位置裡的一則（U14）。 */
export type PanelNotice = 'modelError' | 'consent' | 'signedOut' | 'noKey' | 'quotaExhausted' | 'seriesAsk' | 'subscribed' | 'strip' | 'hostedHint';

/**
 * 由要緊到不要緊：什麼都翻不了（辨識模型壞了、還沒同意、沒登入或沒 key）→ 新的頁翻不了（額度用完）
 * →「已訂閱」（讀者剛付完款，是那個動作的回應，不能被藏起來）→ 要回答但不擋翻譯（作品確認）→ 看過就好（條漫說明、改用內建翻譯）。
 */
const NOTICE_ORDER: readonly PanelNotice[] = ['modelError', 'consent', 'signedOut', 'noKey', 'quotaExhausted', 'subscribed', 'seriesAsk', 'strip', 'hostedHint'];

/** 「還有 N 則提示」後面寫的名稱。 */
const NOTICE_NAMES: Record<PanelNotice, string> = {
  modelError: '辨識模型',
  consent: '資料使用說明',
  signedOut: '尚未登入',
  noKey: '尚未設定 API key',
  quotaExhausted: '額度用完',
  seriesAsk: '確認作品',
  subscribed: '已訂閱',
  strip: '條漫計頁',
  hostedHint: '內建翻譯',
};

/**
 * 逐字稿上方只留一個提示位置（U14）：只顯示最要緊的一張（shown），其他照順序收成「還有 N 則提示」（more），展開才看得到（rest）。
 * 處理掉一張，下一張自動補上。下載模型是進度不是提示，在底部固定列（panelLayout）；每一頁自己的提示（過時、翻譯失敗）留在那一頁。
 */
export function panelNotices(present: {
  modelError: boolean;
  consent: boolean;
  /** setupNotices 的 notice。 */
  setup: SetupNotice;
  quotaExhausted: boolean;
  seriesAsk: boolean;
  subscribed: boolean;
  strip: boolean;
}): { shown: PanelNotice | undefined; rest: PanelNotice[]; more: { count: number; names: string } | undefined } {
  const on = (n: PanelNotice) => (n === 'signedOut' || n === 'noKey' || n === 'hostedHint' ? present.setup === n : present[n]);
  const [shown, ...rest] = NOTICE_ORDER.filter(on);
  return { shown, rest, more: rest.length > 0 ? { count: rest.length, names: rest.map((n) => NOTICE_NAMES[n]).join('、') } : undefined };
}

/** 畫面上 Page 的 pageHash 與目前翻到第幾次頁；turn 變了，「還有 N 則提示」就收起來。 */
export interface PageTurn {
  hashes: readonly string[];
  turn: number;
}

/**
 * 翻頁了沒：畫面上的 Page 全換成新的才算。剛啟動時 Page 陸續出現（第一個 Page 也會換人）、條漫往下捲多出或少掉幾頁都不算；
 * 翻頁途中 Page 暫時一個都沒有時記著上一批。讀者剛啟動就展開提示，不會因為後面才出現的 Page 又收起來。
 */
export function pageTurn(prev: PageTurn, hashes: readonly string[]): PageTurn {
  if (hashes.length === 0) return prev;
  const turned = prev.hashes.length > 0 && !hashes.some((h) => prev.hashes.includes(h));
  return { hashes, turn: turned ? prev.turn + 1 : prev.turn };
}

/**
 * 整個取代 side panel 內容的一頁（頂部是「← 返回」＋標題，#93）：設定按 ⚙ 打開；
 * 作品頁（作品身分＋Series Notes，#191）從標題列的作品名稱打開，換一部作品從作品頁（或作品確認的「換一部」）打開；
 * 刪除帳號在帳號與訂閱頁（#213），不在 side panel。
 */
export type PanelPage = 'settings' | 'series' | 'seriesPick';

const PARENT_PAGES: Partial<Record<PanelPage, PanelPage>> = { seriesPick: 'series' };

/** 這一頁的「←」回到哪一頁；undefined＝回到逐字稿。 */
export const parentPage = (page: PanelPage): PanelPage | undefined => PARENT_PAGES[page];

/** side panel 這時顯示哪一個畫面：沒做完 onboarding 時只有「完成設定」（沒有頂部的狀態與 ⚙）。 */
export function sidePanelScreen({ setupComplete, page }: { setupComplete: boolean; page: PanelPage | undefined }): 'finishSetup' | 'transcript' | PanelPage {
  if (!setupComplete) return 'finishSetup';
  return page ?? 'transcript';
}

/** Provisional Series 要問什麼：confirm＝猜到原名，問「這是正確的作品嗎？」；name＝猜不出來，請讀者取名字。 */
export type SeriesAsk = 'confirm' | 'name';

/** 作品頁與側邊欄的作品確認上，目前這部作品可以做的事（#191）。 */
export interface SeriesActions {
  /**
   * Provisional Series 的問句列（側邊欄的提示位置與作品頁都有，U14）：confirm＝猜到原名，「這是正確的作品嗎？［是］［換一部］」；
   * name＝猜不出來，「看不出是哪部作品［取名字］［選一部］」；undefined＝確認過了，沒有問句列，作品頁改由「不是這部作品？」進換一部作品。
   */
  ask: SeriesAsk | undefined;
  /** 名稱旁的按鈕：未命名的 Provisional Series 是「取名字」。 */
  rename: '改名' | '取名字';
  /** 「合併進…」的目標：只有 Provisional Series 能當合併的來源，目標是其他確認過的作品。 */
  mergeTargets: SeriesOption[];
}

export function seriesActions(current: SeriesOption, options: SeriesOption[]): SeriesActions {
  if (!current.provisional) return { ask: undefined, rename: '改名', mergeTargets: [] };
  const guessed = (current.originalTitles?.length ?? 0) > 0;
  return {
    ask: guessed ? 'confirm' : 'name',
    rename: guessed ? '改名' : '取名字',
    mergeTargets: options.filter((o) => !o.provisional && o.id !== current.id),
  };
}


/** 「11 月 15 日」：重置日期，依讀者的時區。 */
const monthDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
};

/** 「2027 年 10 月 15 日」：續訂日與訂閱結束日。 */
const fullDate = (ms: number) => `${new Date(ms).getFullYear()} 年 ${monthDay(ms)}`;

/**
 * 內建翻譯的額度在 side panel 上怎麼顯示（#92、#94 畫面定案；spec #254 的購買流程設計稿）。
 * 購買入口都叫「查看方案」、打開帳號頁（跟 Page 上的紅色標籤一致），side panel 自己不建立 checkout。
 */
/** Strip（條漫，#282）改照句數計頁時 side panel 多顯示的東西。 */
export interface StripView {
  /** 譯文列表上方的說明，離開這部作品之前一直在。 */
  notice: string;
  /** 底部狀態列多的一行：這一話（同一串圖）到目前計了幾頁；還沒計過頁時 undefined。 */
  line: string | undefined;
}

/**
 * 只在內建翻譯、已登入、而且這個分頁正在讀 Strip 時才有：自備金鑰沒有頁數可計，真的頁疊成直式的照舊一頁計一頁。
 * 文案用「條漫」不用「直式漫畫」：真的頁疊成直式時不會出現這則說明。
 */
export function stripView(access: TranslationAccess, strip: { lines: number; pages: number } | undefined): StripView | undefined {
  if (!strip || access.mode !== 'hosted' || !access.signedIn) return undefined;
  return {
    notice: `偵測到條漫（一長條切成多張圖）。這類作品改為每翻譯 ${STRIP_LINES_PER_PAGE} 句計 1 頁，留白不計。`,
    line: strip.lines > 0 ? `本話已計 ${pageCount(strip.pages)} 頁（${pageCount(strip.lines)} 句）` : undefined,
  };
}

export interface QuotaView {
  /** 底部狀態列（系列與翻譯狀態之間）多的那一行；plansLink＝右邊的「查看方案」小字連結。undefined＝不顯示。 */
  line: { text: string; warn: boolean; plansLink: boolean } | undefined;
  /**
   * 額度用完：逐字稿上方的 warn Callout（粗體標題、說明，「使用自備金鑰」一定有）。offers＝年繳、季繳兩行價格與「查看方案」，
   * undefined＝沒有（本月額度用完，等重置）。exhausted 是 undefined＝還能翻。
   */
  exhausted: { title: string; body: string; offers: readonly BillingPeriodOffer[] | undefined } | undefined;
  /** 底部狀態列右邊的按鈕：translate＝「翻譯此頁」（還要有沒翻譯的頁、送得出翻譯才出現），plans＝primary「查看方案」，none＝不放（本月額度用完，等重置）。 */
  footerButton: 'translate' | 'plans' | 'none';
}

/**
 * 依翻譯模式、登入與 Worker 回傳的額度（GET /v1/account）算出要顯示什麼。只有內建翻譯、已登入、讀到額度時才有東西；
 * 數字一律是 Worker 給的，這裡不自己扣。訂閱者不顯示免費額度；扣款失敗、排定取消照常可以翻，side panel 不提示。
 */
export function quotaView(access: TranslationAccess, quota: Quota | undefined): QuotaView {
  if (access.mode !== 'hosted' || !access.signedIn || !quota) return { line: undefined, exhausted: undefined, footerButton: 'translate' };
  if (quota.plan === 'subscribed') {
    const reset = monthDay(quota.resetsAt);
    if (quota.remaining === 0) {
      const title = `本月額度已用完，${reset}重置`;
      return {
        line: { text: title, warn: true, plansLink: false },
        exhausted: { title, body: '已翻過的頁面照常顯示譯文；新的頁面先顯示原文與讀音，重置後就能繼續翻。', offers: undefined },
        footerButton: 'none',
      };
    }
    return {
      line: { text: `本月剩 ${pageCount(quota.remaining)} 頁・${reset}重置`, warn: lowQuota(quota), plansLink: false },
      exhausted: undefined,
      footerButton: 'translate',
    };
  }
  // 沒有訂閱、免費額度是 0（包含訂閱結束後也用完的讀者）就是用完
  if (quota.remaining === 0)
    return {
      line: { text: '免費額度已用完', warn: true, plansLink: false },
      exhausted: {
        title: '免費額度已用完',
        body: `已翻過的頁面照常顯示譯文；新的頁面先顯示原文與讀音。訂閱後每月可翻 ${pageCount(MONTHLY_PAGES)} 頁。`,
        offers: SUBSCRIPTION_OFFERS,
      },
      footerButton: 'plans',
    };
  return {
    line: { text: `免費額度剩 ${quota.remaining} 頁`, warn: lowQuota(quota), plansLink: true },
    exhausted: undefined,
    footerButton: 'translate',
  };
}

/**
 * 重翻要花什麼：按鈕下面的小字，不另外確認（按鈕放置方案）。enough＝false 是內建翻譯的額度不夠重翻 pages 頁，按鈕停用：
 * 重翻會先拿掉目前的譯文，翻到一半額度用完的話原本好好的譯文也沒了。
 * stripBilling＝這個分頁的條漫依句數計頁，事先算不出要扣幾頁，只說會重新計。
 */
export function chargeNote(
  access: TranslationAccess,
  quota: Quota | undefined,
  stripBilling: boolean,
  pages: number,
): { text: string; enough: boolean } | undefined {
  if (access.mode === 'ownKey') return { text: '會再呼叫一次 API，費用另計', enough: true };
  if (!access.signedIn) return undefined;
  if (stripBilling) return { text: '條漫依句數重新計頁', enough: true };
  if (!quota) return { text: `會再扣 ${pageCount(pages)} 頁`, enough: true };
  if (quota.remaining < pages) return { text: `額度剩 ${pageCount(quota.remaining)} 頁，不夠重新翻譯這 ${pageCount(pages)} 頁`, enough: false };
  const left = pageCount(quota.remaining);
  return {
    text: quota.plan === 'subscribed' ? `會再扣 ${pageCount(pages)} 頁（本月剩 ${left} 頁）` : `會再用掉 ${pageCount(pages)} 頁免費額度（剩 ${left} 頁）`,
    enough: true,
  };
}

/** 剩餘頁數那一行（quotaView 的 line）。 */
export type QuotaLineView = NonNullable<QuotaView['line']>;

/**
 * 底部固定列（按鈕放置方案）：有事才出現，最多一顆按鈕（額度那行的「查看方案」小字連結不算）。
 * quota 只在快用完、用完（warn）時上來，plans＝同一行右邊的 primary「查看方案」；row＝「N 頁還沒翻譯」＋「翻譯此頁」。
 * 辨識中、翻譯中不在這裡：各頁的頁首已經說了（PageEntry 的 progress），這裡再說一次看起來像多了一頁。
 */
export interface FooterView {
  quota: QuotaLineView | undefined;
  plans: boolean;
  /** 辨識模型的下載進度（bytes），loading＝下載好了、正在載入（U14：進度不是提示，不佔逐字稿上方）。 */
  model: { loaded: number; total: number } | 'loading' | undefined;
  row: { kind: 'translate'; untranslated: number } | undefined;
}

/** 逐字稿最下面的「這個畫面」區塊：秒數、平常的剩餘額度、條漫計頁、重新翻譯（回報翻譯問題改在每一句的旗子）。 */
export interface EndView {
  summary: string | undefined;
  quota: QuotaLineView | undefined;
  strip: string | undefined;
  /** 整個畫面的「重新翻譯」；note 是按鈕下面的小字。 */
  retranslate: { note: string | undefined; disabled: boolean } | undefined;
}

/**
 * 側邊欄的按鈕放哪裡（按鈕放置方案）：固定列只放當下唯一要做的事，其他收到最下面。
 * end 是 undefined＝最下面沒有東西可放；畫面上還沒有辨識好的頁時也不放，等有結果再一起出現。
 */
export function panelLayout({
  pages,
  access,
  translatable,
  quota,
  strip,
  modelStatus,
}: {
  pages: PageView[];
  access: TranslationAccess;
  /** canTranslate 的結果。 */
  translatable: boolean;
  quota: Quota | undefined;
  strip: StripView | undefined;
  modelStatus: ModelStatus;
}): { footer: FooterView | undefined; end: EndView | undefined } {
  const q = quotaView(access, quota);
  const status = overallStatus(pages, access.mode);
  const action = q.footerButton === 'translate' ? translateAction(pages, translatable) : undefined;
  // 翻譯中不放「翻譯此頁」，免得連按重複扣頁；辨識中別的頁已經可以翻時照樣放
  const row: FooterView['row'] =
    status?.kind !== 'translating' && action === 'translate' ? { kind: 'translate', untranslated: pages.filter(isUntranslated).length } : undefined;
  const footerQuota = q.line?.warn ? q.line : undefined;
  const plans = q.footerButton === 'plans';
  const model: FooterView['model'] =
    modelStatus.state === 'downloading'
      ? { loaded: modelStatus.loaded, total: modelStatus.total }
      : modelStatus.state === 'loading'
        ? 'loading'
        : undefined;
  const footer = footerQuota || plans || model || row ? { quota: footerQuota, plans, model, row } : undefined;

  const charge = action === 'retranslate' ? chargeNote(access, quota, strip !== undefined, pages.length) : undefined;
  const end: EndView = {
    summary: status?.kind === 'summary' ? status.text : undefined,
    quota: q.line && !q.line.warn ? q.line : undefined,
    strip: strip?.line,
    retranslate:
      action === 'retranslate'
        ? // 整個畫面從辨識重來，所以小字要先說清楚；過時提示的單頁重翻沿用辨識結果，只寫扣多少
          { note: charge && (charge.enough ? `從辨識開始重來、不用快取；${charge.text}` : charge.text), disabled: charge?.enough === false }
        : undefined,
  };
  const nothingYet = !pages.some((p) => p.transcript.state === 'done');
  const empty = nothingYet || (!end.summary && !end.quota && !end.strip && !end.retranslate);
  return { footer, end: empty ? undefined : end };
}

/** 付款確認後 side panel 顯示一次的「已訂閱」，帶讀者付的扣款週期。 */
export const subscribedNoticeText = (billingPeriod: BillingPeriod): string =>
  `✓ 已訂閱（${billingPeriodOffer(billingPeriod).name}），每月可翻 ${pageCount(MONTHLY_PAGES)} 頁。`;

/** 設定頁「內建翻譯」卡片裡的方案：email 旁的 Badge、剩餘說明（一行一個），subscribed＝動作是「管理訂閱」而不是「訂閱」。 */
export interface AccountPlanView {
  badge: { text: string; tone: BadgeTone };
  lines: string[];
  subscribed: boolean;
}

export type SubscribedQuota = Extract<Quota, { plan: 'subscribed' }>;

/** 訂閱的狀態：扣款失敗重試中（照常可以用）、排定取消、訂閱中。設定頁與帳號頁的方案卡片共用。 */
type SubscriptionState = 'pastDue' | 'cancelScheduled' | 'active';

const subscriptionState = (quota: SubscribedQuota): SubscriptionState =>
  quota.status === 'pastDue' ? 'pastDue' : quota.cancelScheduled ? 'cancelScheduled' : 'active';

const SUBSCRIPTION_BADGE: Record<SubscriptionState, { text: string; tone: BadgeTone }> = {
  pastDue: { text: '扣款失敗，重試中', tone: 'warn' },
  cancelScheduled: { text: '訂閱中・不會續訂', tone: 'warn' },
  active: { text: '訂閱中', tone: 'ok' },
};

const PAST_DUE_TEXT = 'Paddle 會再嘗試扣款，這段期間照常可以使用；請到「管理訂閱」更新付款方式';

/** 設定頁的方案（#94 畫面定案）：免費、訂閱中、排定取消、扣款失敗重試中。 */
export function accountPlanView(quota: Quota): AccountPlanView {
  if (quota.plan === 'free') return { badge: { text: '免費', tone: 'neutral' }, lines: [`免費額度剩 ${quota.remaining} / ${FREE_PAGES} 頁`], subscribed: false };
  const month = `本月剩 ${pageCount(quota.remaining)} / ${pageCount(quota.limit)} 頁，${monthDay(quota.resetsAt)}重置`;
  const state = subscriptionState(quota);
  const line = { pastDue: PAST_DUE_TEXT, cancelScheduled: `訂閱在 ${fullDate(quota.periodEndsAt)}結束`, active: `下次續訂：${fullDate(quota.periodEndsAt)}` }[state];
  return { badge: SUBSCRIPTION_BADGE[state], lines: [month, line], subscribed: true };
}

/** 帳號頁方案卡片裡額度上面的一列（設計稿 B 版）：左邊是 label，warn＝值用警告色。 */
export interface PlanRow {
  label: string;
  value: string;
  warn: boolean;
}

/**
 * 訂閱者的方案卡片的列（設計稿 B 版）：扣款週期，再來看狀態：
 * 訂閱中是「下次續訂」的日期與金額、排定取消是「訂閱結束」的日期（不會再扣款）、扣款失敗重試中是「扣款」的說明。
 */
function subscriptionRows(quota: SubscribedQuota): PlanRow[] {
  const period: PlanRow = { label: '扣款週期', value: billingPeriodOffer(quota.billingPeriod).name, warn: false };
  const next: Record<SubscriptionState, PlanRow> = {
    pastDue: { label: '扣款', value: PAST_DUE_TEXT, warn: true },
    cancelScheduled: { label: '訂閱結束', value: fullDate(quota.periodEndsAt), warn: false },
    active: { label: '下次續訂', value: `${fullDate(quota.periodEndsAt)}・${usd(quota.renewalPriceUsd)}`, warn: false },
  };
  return [period, next[subscriptionState(quota)]];
}

/**
 * 帳號與訂閱頁（#213）的輸入：翻譯模式、有沒有登入、Worker 給的額度（讀不到是 undefined）；
 * payment＝這一頁發起、還在等的付款（SW 記的付款狀態；checkoutClosed＝付款分頁被關掉了），
 * justPaid＝在這頁付完款的扣款週期，justSignedIn＝在這頁登入，hasOrigin＝從漫畫分頁卡住來的（才有「回到漫畫」）。
 */
export interface AccountPageInput {
  mode: TranslationMode;
  signedIn: boolean;
  quota: Quota | undefined;
  payment: { billingPeriod: BillingPeriod; checkoutClosed: boolean } | undefined;
  justPaid: BillingPeriod | undefined;
  justSignedIn: boolean;
  hasOrigin: boolean;
  /** Worker 給的最近一次扣款的退款資訊（GET /v1/account 的 refund）；沒有扣款紀錄是 undefined。 */
  refund?: RefundInfo;
  /** 現在時間（算退款期還剩幾天）。 */
  now: number;
}

/**
 * 方案卡片底部的退款區塊（#260，設計稿 B 版）：offer＝在 Refund Window 內可以申請（右邊是「申請退款」），
 * byEmail＝在 Refund Window 內，但這個 email 退款過（ADR 0012），右邊不是按鈕、改請讀者寫信（不寫原因），
 * pending＝已經申請、等 Paddle 核准，rejected＝Paddle 沒有核准（#261；都在同一個位置，沒有按鈕）。
 */
export type RefundBlock =
  | { kind: 'offer'; title: string; detail: string }
  | { kind: 'byEmail'; title: string; detail: string; body: string }
  | { kind: 'pending'; title: string; body: string }
  | { kind: 'rejected'; title: string; body: string };

const DAY_MS = 24 * 60 * 60_000;

/**
 * 訂閱者的退款區塊：能不能申請一律看 Worker 的 eligible（Refund Window、US$0、扣款失敗重試中、申請過都由 Worker 判斷），
 * 這裡只算「還剩幾天」：不到一天也算 1 天。處理中不看退款期，到 Paddle 有結果前都顯示；被拒只在那次扣款的退款期內顯示。
 */
function refundBlock(refund: RefundInfo | undefined, now: number): RefundBlock | undefined {
  if (!refund) return undefined;
  const charge = `${monthDay(refund.billedAt)}扣款的 ${usd(refund.amountUsd)}`;
  if (refund.status === 'pending') return { kind: 'pending', title: '退款處理中', body: `已向 Paddle 申請退回 ${charge}。核准前照常可以翻譯；核准後訂閱就會結束。` };
  if (refund.status === 'rejected') {
    if (!refund.inWindow) return undefined;
    return {
      kind: 'rejected',
      title: '退款申請沒有通過',
      body: `Paddle 沒有核准 ${monthDay(refund.billedAt)}這筆 ${usd(refund.amountUsd)} 的退款，訂閱照常繼續。請寫信到 ${CONTACT_EMAIL}，我們會協助處理。`,
    };
  }
  if (!refund.eligible && !refund.byEmail) return undefined;
  const days = Math.max(1, Math.ceil((refund.windowEndsAt - now) / DAY_MS));
  const windowText = {
    title: `扣款後 ${REFUND_WINDOW_DAYS} 天內可以申請全額退款`,
    detail: `${monthDay(refund.billedAt)}已扣款 ${usd(refund.amountUsd)}・還剩 ${days} 天（到 ${monthDay(refund.windowEndsAt)}）`,
  };
  if (refund.byEmail) return { kind: 'byEmail', ...windowText, body: `這次的退款請寫信到 ${CONTACT_EMAIL}，我們會盡快處理。` };
  return { kind: 'offer', ...windowText };
}

/** 按「申請退款」後的確認對話框（設計稿 B 版）：確定退款是 danger 按鈕。 */
export interface RefundDialogView {
  title: string;
  points: string[];
  cancel: string;
  confirm: string;
}

export function refundDialogView(quota: SubscribedQuota, refund: RefundInfo): RefundDialogView {
  const amount = usd(refund.amountUsd);
  const freePages = quota.freePages ?? 0;
  return {
    title: `退款 ${amount}，並結束訂閱？`,
    points: [
      `${monthDay(refund.billedAt)}扣款的 ${amount} 會全額退回原本的付款方式，由 Paddle 處理。`,
      `Paddle 核准退款後，訂閱就會結束，不再有每月 ${pageCount(quota.limit)} 頁。`,
      freePages > 0 ? `訂閱前剩下的 ${freePages} 頁免費額度會恢復可用。` : '訂閱前的免費額度已經用完，訂閱結束後就不能再翻新的頁。',
      '核准之前照常可以翻譯。',
    ],
    cancel: '先不要',
    confirm: '確定退款',
  };
}

/** 帳號與訂閱頁要顯示什麼（#213，prototype/account-status 的方案 B）。 */
export interface AccountPageView {
  /** 頂部的說明；backToManga＝有「回到漫畫」。 */
  notice: { tone: 'info' | 'warn'; title: string; body: string; backToManga: boolean } | undefined;
  /**
   * 「目前方案」（設計稿 B 版）：方案名旁邊是訂閱的狀態 Badge（免費方案是 note），manage＝標題右邊有「管理訂閱」；
   * rows＝額度上面的幾列；額度那一列：left＝剩餘文字、reset＝重置日（只有訂閱）、fraction＝進度條畫的剩餘比例（用完是 0）。
   * 讀不到額度時 undefined。
   */
  plan:
    | {
        name: string;
        badge: { text: string; tone: BadgeTone } | undefined;
        note: string | undefined;
        manage: boolean;
        rows: PlanRow[];
        quotaLabel: string;
        left: string;
        reset: string | undefined;
        fraction: number;
        warn: boolean;
        /** 方案卡片底部的退款區塊（只有訂閱者）；undefined＝不顯示。 */
        refund: RefundBlock | undefined;
      }
    | undefined;
  /**
   * 付款中的說明（設計稿「付款中」）：chosen＝「你選的是 …」（付款分頁還開著時），button 打開 billingPeriod 的付款頁
   * （還開著就切過去，關掉了就重新建一個）。
   */
  payment: { title: string; chosen: BillingPeriodOffer | undefined; body: string; button: string; billingPeriod: BillingPeriod } | undefined;
  /** 「訂閱」那一段（只有免費方案；付款分頁開著時收起，免得付兩次）：設計稿 A 版的兩張並排卡片。 */
  subscribe: { headline: string; offers: readonly BillingPeriodOffer[]; note: string } | undefined;
  /** 自備金鑰模式但帳號還登入著：說明不會用到這個帳號的頁數。 */
  ownKeyNote: boolean;
  /** 沒登入：「登入」上面的說明。 */
  signedOut: string | undefined;
}

const REFUNDED = '訂閱已經結束，訂閱前剩下的免費額度可以繼續用。退款會回到原本的付款方式，入帳時間依發卡銀行而定。';

const UNTRANSLATED_PAGES_KEEP_ORIGINAL = '已翻過的頁面照常顯示譯文；新的頁面先顯示原文與讀音';

/** 帳號頁沒登入時「登入」上面的說明：正在用自備金鑰的話說不需要登入。 */
export const signedOutText = (mode: TranslationMode): string =>
  mode === 'ownKey'
    ? `目前用自備金鑰翻譯，不需要登入。想改用內建翻譯的話可以登入，新帳號有 ${FREE_PAGES} 頁免費額度。`
    : `尚未登入。登入後就能用內建翻譯，新帳號有 ${FREE_PAGES} 頁免費額度。`;

/** 付款中（付款分頁開著）或付款頁已經關閉（SW 還在查有沒有付款）。 */
function paymentView({ billingPeriod, checkoutClosed }: NonNullable<AccountPageInput['payment']>): NonNullable<AccountPageView['payment']> {
  const offer = billingPeriodOffer(billingPeriod);
  return checkoutClosed
    ? {
        title: '付款頁已經關閉',
        chosen: undefined,
        body: '還沒付款的話，可以重新打開付款頁，或在下面改選另一種扣款週期。如果你已經付款，確認後這裡會自動更新。',
        button: `重新打開付款頁（${offer.name}）`,
        billingPeriod,
      }
    : {
        title: '在付款分頁完成付款',
        chosen: offer,
        body: '付款頁已經在另一個分頁打開（由 Paddle 處理付款）。付款完成後，會自動帶你回到這裡。',
        button: '回到付款頁',
        billingPeriod,
      };
}

const SUBSCRIBE_SECTION: NonNullable<AccountPageView['subscribe']> = {
  headline: subscriptionHeadline(),
  offers: SUBSCRIPTION_OFFERS,
  note: '從訂閱那天起每月同一天重置，隨時可以取消。付款頁會在新分頁打開（由 Paddle 處理付款）。',
};

export function accountPageView({ mode, signedIn, quota, payment, justPaid, justSignedIn, hasOrigin, refund, now }: AccountPageInput): AccountPageView {
  const empty = { notice: undefined, plan: undefined, payment: undefined, subscribe: undefined, ownKeyNote: false, signedOut: undefined };
  if (!signedIn) return { ...empty, signedOut: signedOutText(mode) };
  if (!quota) return { ...empty, payment: payment && paymentView(payment), ownKeyNote: mode === 'ownKey' };
  const usedUp = quota.remaining === 0;
  // 自備金鑰不會用到帳號的頁數：用完了也不必說明
  const usesAccount = mode === 'hosted';
  const meter = (total: number, usedUpText: string) => ({
    left: usedUp ? usedUpText : `剩 ${pageCount(quota.remaining)} / ${pageCount(total)} 頁`,
    fraction: quota.remaining / total,
    warn: lowQuota(quota),
  });
  const signedInNotice: AccountPageView['notice'] =
    justSignedIn && hasOrigin && !usedUp ? { tone: 'info', title: '✓ 已登入', body: '回到漫畫後會接著翻譯。', backToManga: true } : undefined;
  if (quota.plan === 'free') {
    // 付款中只說付款的事：免費額度用完的說明等付款有了結果再說。
    // 退款核准、訂閱結束（#261）：在那次扣款的退款期內說明已退款，之後就是一般的免費方案
    const notice: AccountPageView['notice'] = payment
      ? undefined
      : usesAccount && usedUp
        ? { tone: 'warn', title: '免費額度已用完', body: `${UNTRANSLATED_PAGES_KEEP_ORIGINAL}。`, backToManga: false }
        : refund?.status === 'refunded' && refund.inWindow
          ? { tone: 'info', title: `✓ 已退款 ${usd(refund.amountUsd)}`, body: REFUNDED, backToManga: false }
          : signedInNotice;
    return {
      ...empty,
      notice,
      plan: {
        name: '免費',
        badge: undefined,
        note: `新帳號一次 ${FREE_PAGES} 頁，不會過期`,
        manage: false,
        rows: [],
        quotaLabel: '免費額度',
        ...meter(FREE_PAGES, '已用完'),
        reset: undefined,
        refund: undefined,
      },
      payment: payment && paymentView(payment),
      subscribe: payment && !payment.checkoutClosed ? undefined : SUBSCRIBE_SECTION,
      ownKeyNote: !usesAccount,
    };
  }
  const resumes = hasOrigin ? '回到漫畫後會自動接著翻還沒翻的頁。' : '';
  const notice: AccountPageView['notice'] = justPaid
    ? { tone: 'info', title: '✓ 訂閱完成', body: `${billingPeriodOffer(justPaid).name}，每月可翻 ${pageCount(quota.limit)} 頁。${resumes}`, backToManga: hasOrigin }
    : usesAccount && usedUp
      ? { tone: 'warn', title: `本月額度已用完，${monthDay(quota.resetsAt)}重置`, body: `${UNTRANSLATED_PAGES_KEEP_ORIGINAL}，重置後就會繼續翻。`, backToManga: hasOrigin }
      : signedInNotice;
  return {
    ...empty,
    notice,
    plan: {
      name: '訂閱',
      badge: SUBSCRIPTION_BADGE[subscriptionState(quota)],
      note: undefined,
      manage: true,
      rows: subscriptionRows(quota),
      quotaLabel: '本月額度',
      ...meter(quota.limit, '本月已用完'),
      reset: `${monthDay(quota.resetsAt)}重置`,
      refund: refundBlock(refund, now),
    },
    ownKeyNote: !usesAccount,
  };
}
