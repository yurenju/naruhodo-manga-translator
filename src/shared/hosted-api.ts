/**
 * 外掛與 Worker 之間的 API 契約（spec #86「Worker API」）：路徑、請求與回應的形狀、錯誤。外掛的 Hosted Translation Translator、
 * 登入畫面與 Worker 都 import 這一份。
 *
 * 翻譯與 Notes：body 是 TranslateInput／NotesInput 原樣（結構化輸入，不是 prompt）；回應是 TranslateOutput／NotesOutput
 * （latencyMs 只算 Worker 到 Anthropic，外掛換成自己量的）。翻譯回應帶 usageRecordId，同一頁的 Notes 請求放在 pageUsageRecordId 帶回來，
 * Notes 的用量就歸到這一頁。直式捲動的長 Page（spec #142）的接續翻譯也用 pageUsageRecordId 帶回來：Worker 在條件內
 * （同一個 Account、1 小時內、接續 ≤ 10 次）只記用量、不扣頁，回應的 usageRecordId 還是那一筆；條件不符就扣一頁、回新的。
 * Strip（條漫，#282）的翻譯：body 多帶 `strip: true`，接續同一串時再帶 `stripUsageRecordId`（這一串第一次翻譯回的 usageRecordId）。
 * Worker 照句數計頁（每 STRIP_LINES_PER_PAGE 句 Line 一個 Translated Page，無條件進位），累計記在那一串的第一筆用量紀錄底下；
 * 回應的 usageRecordId 是那一筆，另外帶 `strip`（這一串累計的句數與頁數）。stripUsageRecordId 不是這個 Account 的、
 * 或超過 STRIP_WINDOW_MS 時當成新的一串，從頭計。
 * 要帶 `Authorization: Bearer <session token>`。
 *
 * 錯誤回應一律是 HostedError：401 沒登入（reason signedOut）、400 輸入格式不符或驗證碼不對、402 額度用完、
 * 403 不再開放的服務（serviceEnding）、413 body 超過 256 KiB、429 寄送、驗證或猜作品原名太頻繁、404 沒有這個端點、502 Anthropic 重試後仍失敗。
 */
import { ignoreFailure } from './errors.ts';

export const TRANSLATE_PATH = '/v1/translate';
export const NOTES_PATH = '/v1/notes';
/**
 * POST TitleSignals（帶 token）：從頁面標題猜作品原名（#186），回應 SeriesGuessOutput。不看也不扣額度（不算 Translated Page），
 * 依 Account 限制頻率（429 rateLimited）；每段文字最多 500 字、標題列最多 5 個。
 */
export const SERIES_GUESS_PATH = '/v1/series-guess';

/** POST { email }：寄出 6 位數驗證碼，204。 */
export const SEND_CODE_PATH = '/v1/auth/send-code';
/**
 * POST { email, code }：驗證成功回 VerifyCodeResponse。不再建立 Account（#411）：驗證碼正確但這個 email 沒有 Account 時回 403 serviceEnding。
 * 確認過驗證碼才說，沒有收信能力的人看不出這個 email 有沒有 Account。
 */
export const VERIFY_CODE_PATH = '/v1/auth/verify';
/** POST（帶 token）：撤銷這個 token，204。 */
export const SIGN_OUT_PATH = '/v1/auth/sign-out';
/**
 * GET（帶 token）：目前的 Account 狀態 AccountResponse。
 * DELETE（帶 token）：刪除帳號，204。有訂閱的先取消 Paddle 訂閱（不退款；active 到扣款週期結束才失效，扣款失敗中或暫停的立即取消），取消失敗回 502 且什麼都不刪；
 * 之後刪除 Account、所有 session（每個 token 都失效）、額度、用量紀錄、訂閱、扣款紀錄，只保留 email hash（Free Pages 領取紀錄）。
 */
export const ACCOUNT_PATH = '/v1/account';
/**
 * GET ?email=：假的寄信實作最後寄給這個 email 的驗證碼 { code }。只有 FAKE_MAIL 的 env（dev、test）有，
 * browser test 與本機開發用它代替收信；production 一律 404。
 */
export const DEV_OUTBOX_PATH = '/v1/dev/outbox';
/**
 * POST { email }：這個 email 還沒有 Account 就建立一個並發放 Free Pages，回傳 { accountId }。只有 DEV_ENDPOINTS 的 env（dev、test）有：
 * 登入不再建立 Account（#411），測試與本機開發用它準備「現有的 Account」；production 一律 404。
 */
export const DEV_ACCOUNT_PATH = '/v1/dev/account';
/**
 * POST { email, remaining }：把這個 email 的 Account 的免費額度改成 remaining 頁，204。只有 DEV_ENDPOINTS 的 env（dev、test）有，
 * browser test 與本機開發用它試「快用完」「用完」的畫面；production 一律 404。
 */
export const DEV_FREE_PAGES_PATH = '/v1/dev/free-pages';
/**
 * POST { used }：把今天（UTC）全站已送出的 Free Pages 改成 used 頁，204（Daily Free Pages Cap，#241）。只有 DEV_ENDPOINTS 的 env 有，
 * 測試與本機開發用它試「今天的免費額度已經發完」；production 一律 404。
 */
export const DEV_DAILY_FREE_PAGES_PATH = '/v1/dev/daily-free-pages';

/**
 * POST CheckoutRequest（帶 token）：不再開始新的 Subscription（#411），一律回 403 serviceEnding。
 */
export const CHECKOUT_PATH = '/v1/subscription/checkout';
/**
 * 舊版外掛（#257 以前，只有年繳）的 checkout：POST { locale }，跟 CHECKOUT_PATH 一樣一律回 403 serviceEnding。
 * 新版外掛不呼叫；還有人用舊版就留著（CODING_STANDARDS「The hosted API only adds」）。
 */
export const LEGACY_CHECKOUT_PATH = '/v1/checkout';
/** POST（帶 token）：用 Paddle API 替這個 Account 的 customer 建立 customer portal session，回傳 PortalResponse；沒訂閱過回 404。 */
export const PORTAL_PATH = '/v1/subscription/portal';
/**
 * POST（帶 token）：替最近一次成功扣款向 Paddle 申請全額退款（Refund Window，ADR 0012），204。退款記為處理中，**不取消訂閱**：
 * Paddle 核准後 Worker 收到 adjustment 的 webhook 才取消。之後 GET /v1/account 的 refund.status 是 pending。
 * 不能退時回 409 與原因：refundNoCharge（沒有成功扣款，或那筆扣款的訂閱已經結束）、refundWindowClosed（扣款超過 14 天）、
 * refundZeroAmount（實付 US$0）、refundPastDue（扣款失敗重試中）、refundPending（已經申請過、處理中）、
 * refundRejected（Paddle 拒絕過這筆）、refundRefunded（這筆已經退款）、refundByEmail（這個 email 退款過，這次要寫信）。
 * Paddle API 失敗回 502，什麼都不記。
 */
export const REFUND_PATH = '/v1/subscription/refund';
/** Paddle 送 webhook 的路徑（不帶 token，驗 Paddle-Signature）。 */
export const PADDLE_WEBHOOK_PATH = '/webhooks/paddle';
/** GET：Worker 與 D1 都能用就回 200 { ok: true }。部署後的健康檢查用（.github/workflows/ci.yml），外掛不呼叫。 */
export const HEALTH_PATH = '/v1/health';

/** checkout 頁的語言（產品網站的 /zh-tw/、/en/）。 */
export type CheckoutLocale = 'zh-tw' | 'en';

/** Billing Period（GLOSSARY）：Subscription 多久扣款一次。兩種的 Monthly Page Limit 一樣，只差價格。 */
export type BillingPeriod = 'quarterly' | 'yearly';
export const BILLING_PERIODS: readonly BillingPeriod[] = ['quarterly', 'yearly'];

export interface CheckoutRequest {
  locale: CheckoutLocale;
  billingPeriod: BillingPeriod;
}

export interface CheckoutResponse {
  url: string;
}

export interface PortalResponse {
  url: string;
}

export interface VerifyCodeResponse {
  /** 長期有效的 session token；每次使用都會延長期限。 */
  token: string;
}

/** 新 Account 一次性的免費頁數（Worker 發額度、帳號頁顯示「剩 N / 100 頁」）。 */
export const FREE_PAGES = 100;

/**
 * Strip（條漫，#282）每翻譯這麼多句 Line 計一個 Translated Page。來自本機快取裡 22 頁橫式漫畫每頁句數的中位數
 * （平均 7.5、中間一半落在 3～11）；樣本很小，之後可能調整。Worker 用它計頁，外掛的說明文字也用它。
 */
export const STRIP_LINES_PER_PAGE = 8;
/**
 * 同一串 Strip 的累計可以接續多久：超過就從頭計（最多多計一頁的進位）。照句數計費，接續不會少付，所以不像長 Page
 * 的接續要限制次數；期限只是不讓一筆紀錄無限期累計。
 */
export const STRIP_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * 每個 Billing Period 的標價（美元、含稅，ADR 0012）與扣款間隔，給外掛與網站的文案用。真正扣多少是 Paddle 上的 price
 * （Worker 的 secret `PADDLE_PRICE_ID_QUARTERLY`／`PADDLE_PRICE_ID_YEARLY`），改價時兩邊一起改。
 * 每月頁數真正的上限是 Worker 的 vars（`worker/wrangler.jsonc` 的 `MONTHLY_PAGE_LIMIT`），調整時兩邊一起改。
 */
export const PRICE_USD: Readonly<Record<BillingPeriod, number>> = { quarterly: 15, yearly: 48 };
export const PERIOD_MONTHS: Readonly<Record<BillingPeriod, number>> = { quarterly: 3, yearly: 12 };
/** Refund Window：每次扣款後幾天內可以全額退款。 */
export const REFUND_WINDOW_DAYS = 14;
export const MONTHLY_PAGES = 3000;
/**
 * 剩這麼多頁以下算快用完：圖示的綠點換成橘點、右鍵選單帶上剩餘頁數（#237），
 * side panel 底部那一行與帳號頁的進度條改用警告色。Free Pages 是 25 頁（大約一話），
 * Monthly Page Limit 是 300 頁（上限的 10%，留幾天準備）。
 */
export const LOW_FREE_PAGES = 25;
export const LOW_MONTHLY_PAGES = 300;

/**
 * 剩餘額度（spec #86「額度規則」）。外掛只顯示這裡的數字，不自己算。
 * - free：沒有訂閱（包含訂閱結束後），remaining 是剩下的 Free Pages
 * - subscribed：訂閱中（`active`，包含排定取消，以及扣款失敗重試中的 `past_due`）。remaining 是本月剩餘頁數，
 *   Free Pages 不動也不顯示。時間都是 Unix 毫秒
 */
export type Quota =
  | { plan: 'free'; remaining: number }
  | {
      plan: 'subscribed';
      remaining: number;
      /** Monthly Page Limit（Worker 的設定值）。 */
      limit: number;
      /** 下次重置本月額度的時間：從訂閱開始日起每個月同一天，沒有那一天的月份是月底。 */
      resetsAt: number;
      /** pastDue＝扣款失敗、Paddle 重試中（照常可以用）。 */
      status: 'active' | 'pastDue';
      /** 排定取消：這一年結束時不續訂。 */
      cancelScheduled: boolean;
      /** 這一期（Billing Period）的結束：下次續訂日，排定取消時是訂閱結束日。 */
      periodEndsAt: number;
      /** 扣款週期（#259）。改版前的訂閱（年繳 US$20）是 yearly。 */
      billingPeriod: BillingPeriod;
      /** 下次續訂要扣的金額（美元、含稅）：Paddle 訂閱事件裡 price 的 unit_price；這個欄位上線前寫入的訂閱退回 PRICE_USD 的標價。 */
      renewalPriceUsd: number;
      /** 訂閱前剩下的 Free Pages（訂閱中不扣也不能用，訂閱結束後恢復可用）；舊版 Worker 沒有這個欄位。 */
      freePages?: number;
    };

/**
 * 最近一次成功扣款的退款狀態：none＝沒申請過、pending＝已向 Paddle 申請、等核准，refunded＝已退款，rejected＝Paddle 拒絕。
 * D1 的 charges.refund_status 存的是 Paddle adjustment 的字（approved＝Paddle 核准了退款＝這裡的 refunded），轉換表在 worker/src/charges.ts。
 */
export type RefundStatus = 'none' | 'pending' | 'refunded' | 'rejected';

/**
 * 最近一次成功扣款與它的 Refund Window（ADR 0012：每次扣款後 14 天內可以全額退款）。外掛只依這裡決定退款區塊，不自己算退款期。
 * 時間是 Unix 毫秒，金額是實付的美元（含稅，折扣後）。
 */
export interface RefundInfo {
  /** 扣款的時間。 */
  billedAt: number;
  amountUsd: number;
  /** Refund Window 的截止：扣款後 14 天。 */
  windowEndsAt: number;
  /** 現在還在 Refund Window 內。 */
  inWindow: boolean;
  status: RefundStatus;
  /** 現在可以按「申請退款」：在 Refund Window 內、實付不是 US$0、不是扣款失敗重試中、這筆沒申請過，而且訂閱還在。 */
  eligible: boolean;
  /**
   * 其他條件都符合，但這個 email 退款過（ADR 0012：同一個 email 只有第一次退款能在外掛裡申請）：這次要寫信申請。
   * true 時 eligible 是 false。
   */
  byEmail: boolean;
}

/** 快用完：Free Pages 剩 LOW_FREE_PAGES 頁以下、本月額度剩 LOW_MONTHLY_PAGES 頁以下（用完也算）。 */
export const lowQuota = (quota: Quota): boolean => quota.remaining <= (quota.plan === 'free' ? LOW_FREE_PAGES : LOW_MONTHLY_PAGES);

/** 文案裡的頁數加上千分位：「3,000 頁」。 */
export const pageCount = (pages: number): string => pages.toLocaleString('en-US');

export interface AccountResponse {
  email: string;
  quota: Quota;
  /** 最近一次成功扣款的退款資訊（#260）；沒有成功扣款過、或舊版 Worker 是 undefined。 */
  refund?: RefundInfo;
}

/**
 * 外掛要依原因換畫面的錯誤：
 * - signedOut：沒帶 token、token 錯誤、過期或已撤銷
 * - rateLimited：寄送或驗證太頻繁（依 IP 與 email），或同一個 email 一小時內驗證太多次，或猜作品原名太頻繁（依 Account）
 * - wrongCode／codeExpired／tooManyAttempts：驗證碼錯、過期（或沒寄過）、錯太多次這組已失效
 * - freePagesExhausted：沒有訂閱、免費額度用完（402）；訂閱結束後免費額度也是 0 的也是這個
 * - freePagesPausedToday：沒有訂閱、還有免費額度，但今天（UTC）全站送出的 Free Pages 已經到了 Daily Free Pages Cap（402，#241）；
 *   不是這個 Account 的額度用完，隔天 UTC 0 點恢復
 * - monthlyLimitReached：訂閱中、本月額度用完（402）；重置日期在 GET /v1/account 的 quota.resetsAt
 * - alreadySubscribed：已經訂閱中，不再建立 checkout（409）；停止新訂閱（#411）之後 Worker 不再回這個
 * - serviceEnding：即將停止免費試用與訂閱服務，不再建立 Account、不再開始新的 Subscription（403，#411）。
 *   舊版外掛不認得這個 reason，會直接顯示 error 的文字，所以 error 要是讀者看得懂的句子
 * - refund*：不能申請退款的原因（409，見 REFUND_PATH）
 */
export type HostedErrorReason =
  | 'signedOut'
  | 'rateLimited'
  | 'wrongCode'
  | 'codeExpired'
  | 'tooManyAttempts'
  | 'freePagesExhausted'
  | 'freePagesPausedToday'
  | 'monthlyLimitReached'
  | 'alreadySubscribed'
  | 'serviceEnding'
  | RefundRefusal;

/** 退款 API 拒絕的原因（409）。refundPending／refundRejected／refundRefunded 對應 RefundStatus 的 pending／rejected／refunded。 */
export type RefundRefusal =
  | 'refundNoCharge'
  | 'refundWindowClosed'
  | 'refundZeroAmount'
  | 'refundPastDue'
  | 'refundPending'
  | 'refundRejected'
  | 'refundRefunded'
  | 'refundByEmail';

export interface HostedError {
  error: string;
  reason?: HostedErrorReason;
}

/** 帶 session token 的標頭（翻譯、Notes 與帳號相關的端點都要）。 */
export const bearerHeader = (token: string) => ({ authorization: `Bearer ${token}` });

/** 讀 Worker 的錯誤回應；body 不是 HostedError（例如 Cloudflare 自己的錯誤頁）就用 HTTP 狀態碼當訊息。 */
export async function readHostedError(response: Response): Promise<HostedError> {
  const body = ((await ignoreFailure(response.json(), '後面的驗證會擋：不是 HostedError 就用 HTTP 狀態碼')) ?? {}) as Partial<HostedError>;
  return { error: body.error ?? `HTTP ${response.status}`, ...(body.reason ? { reason: body.reason } : {}) };
}
