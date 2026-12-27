import { CLAUDE_MODEL, COMPATIBLE_PROMPT_VERSIONS, PROMPT_VERSION } from '../shared/claude-request.ts';
import { indexedDbApiKeyStore } from '../shared/api-key-store.ts';
import { grantDataConsent, hasDataConsent, watchDataConsent } from '../shared/data-consent.ts';
import { FAKE_VERSION } from '../shared/fake-translator.ts';
import { clearHostedSession, HOSTED_API_URL, hostedSessionToken } from '../shared/hosted-session.ts';
import type {
  AnalyzeResponse,
  CaptureFinishedResponse,
  CapturePreparedResponse,
  CropResponse,
  ExecutionProvider,
  FakeTranslatorConfig,
  GuessSeriesResponse,
  ImportResponse,
  KuromojiReadingsResponse,
  Message,
  ModelStatus,
  ModelStatusResponse,
  NotesResponse,
  PageCandidatesResponse,
  PagesResponse,
  PipelineConfig,
  ProblemReportView,
  SeriesResponse,
  StatusResponse,
  TestConfig,
  TestConnectionResponse,
  TranslateResponse,
  ProposeNotesResponse,
} from '../shared/messages.ts';
import { acceptSuggestion, deleteEntry, editEntry, ignoreSuggestion, pendingSuggestions, restoreExcluded, type SeriesNotes, type TranslatorVersion } from '../shared/series-notes.ts';
import { createHostedAccountClient } from '../shared/hosted-account-client.ts';
import { accountUrl, hideAccountMenu, loadAccountMenuHidden } from '../shared/account-page.ts';
import { hostedNow, hostedStoppedNow } from '../shared/hosted-clock.ts';
import { claimHostedStopReminder, remindsHostedStop } from './hosted-stop-reminder.ts';
import { loadKeySkipped, onboardingUrl, saveOnboarding } from '../shared/onboarding.ts';
import { hostedProblem } from '../shared/onboarding-step.ts';
import type { ActionBadge, StatusAction } from '../shared/page-status.ts';
import { quotaIndicator } from '../shared/quota-indicator.ts';
import { createActionTitleSync, iconClick } from '../shared/action-title.ts';
import { ACCOUNT_MENU_ID, actionMenuChecks, actionMenuChoice, actionMenuItems, type ActionMenuState } from '../shared/action-menu.ts';
import { DEFAULT_PAGE_MODE, savePageMode, watchPageMode } from '../shared/page-mode.ts';
import { DEFAULT_DISPLAY_SETTINGS, loadDisplaySettings, saveDisplaySettings, watchDisplaySettings } from '../shared/display-settings.ts';
import { createPanelOpenTracker } from './side-panel-open.ts';
import { createQuotaIndicatorSync, type QuotaLookup } from './quota-indicator-sync.ts';
import { loadSidePanelOnActivation, watchSidePanelOnActivation } from '../shared/side-panel-setting.ts';
import { loadPendingPayment, savePendingPayment, showSubscribedNotice } from '../shared/payment-return.ts';
import { createTrace } from '../shared/trace.ts';
import { isTranslationModeSet, loadTranslationMode, saveTranslationMode, watchTranslationMode } from '../shared/translation-mode.ts';
import type { TitleGuess } from '../shared/series.ts';
import { readTitleSignals } from '../shared/title-signals.ts';
import type { NotesInput, TitleSignals, TranslateInput, Translator } from '../shared/translator.ts';
import { createActivation, type BlockedStep } from './activation.ts';
import { BACKUP_KEYS, createBackup } from './backup.ts';
import { indexedDbPageCache } from './cache-store.ts';
import { createHostedTranslator } from './hosted-translator.ts';
import { installPlan } from './install.ts';
import { MODEL_SETS, modelSetFiles } from '../offscreen/models/model-files.ts';
import { MODEL_CACHE, missingFiles } from '../offscreen/models/model-store.ts';
import { createExecutionProviderDetector } from './execution-provider.ts';
import { modelStatusResponse, shouldRefreshModelsAfterUpdate } from './model-status.ts';
import { ensureOffscreenDocument } from './offscreen.ts';
import { createOutlineSync } from './outline-sync.ts';
import { createOverlaySync } from './overlay-sync.ts';
import { createPageStatusSync } from './page-status-sync.ts';
import { createPaymentReturn } from './payment-return.ts';
import { createScanner, type ScanOptions } from './scan.ts';
import type { CachedPageInfo, ProblemReportContext } from '../shared/problem-report.ts';
import { urlPattern } from './series.ts';
import { createSeriesCatalog } from './series-catalog.ts';
import { indexedDbBackupRepo, indexedDbNotesStore, indexedDbSeriesRepo } from './series-store.ts';
import { indexedDbTabStore } from './tab-store.ts';
import { createTranscriber } from './transcribe.ts';
import { readTestConfig, saveTestConfig } from './test-config.ts';
import { detach, ignoreFailure, installErrorBoundary, toFailure } from '../shared/errors.ts';
import { unwrap } from '../shared/offscreen-response.ts';

installErrorBoundary('sw');

declare global {
  /** e2e build 才有：每次 captureVisibleTab 開始的時間，給測試數截了幾次、等截圖停下來。 */
  var __captureLog: number[] | undefined;
  /** e2e build 才有：最近 3 張截好的圖（data URL）與開始截的時間，給測試確認截圖裡沒有覆蓋層。 */
  var __captures: { startedAt: number; screenshot: string }[] | undefined;
  /** e2e build 才有：在建立任何 Page 之前呼叫（browser/fixtures.ts）。 */
  var __configureForTest: ((config: TestConfig) => Promise<void>) | undefined;
  /** e2e build 才有：FakeTranslator 被呼叫的次數（確認命中快取時沒有翻譯）。 */
  var __translateCalls: number | undefined;
  /** e2e build 才有：每次送給 FakeTranslator 的內容（#37：確認前一頁新增的條目有送出）。 */
  var __translateInputs: TranslateInput[] | undefined;
  /** e2e build 才有：每次送給 FakeTranslator 整理 Notes（②）的內容。 */
  var __notesInputs: NotesInput[] | undefined;
  /** e2e build 才有：FakeTranslator 的「測試連線」要回的錯誤訊息；沒設就是連線成功。 */
  var __connectionError: string | undefined;
  /** e2e build 才有：記下過幾個 Page「帶覆蓋層的樣子」（scan.ts），給測試等它做完。 */
  var __overlaidRecords: number | undefined;
  /** e2e build 才有：等同點了圖示右鍵選單的那一項（Playwright 點不到 Chrome 原生的選單，#326）。 */
  var __clickActionMenu: ((info: { menuItemId: string; checked?: boolean }) => void) | undefined;
  /** e2e build 才有：右鍵選單每個可勾選項目最後一次設成的勾選狀態（contextMenus 沒有讀取的 API）。 */
  var __actionMenuChecked: Record<string, boolean> | undefined;
  /** e2e：圖示右鍵選單現在有哪些項目。 */
  var __actionMenuTitles: string[] | undefined;
}

const trace = createTrace('sw');
const store = indexedDbTabStore();

// 瀏覽器重開後 tab id 會重新編號，上一次的啟動狀態都不算數。
chrome.runtime.onStartup.addListener(() => {
  detach(store.clear(), '瀏覽器重開後清掉上一次的啟動狀態');
});

/** side panel 沒開時沒有接收者，sendMessage 會 reject，忽略即可。 */
function notifyPanel(message: Message): void {
  ignoreFailure(chrome.runtime.sendMessage(message), 'side panel 沒開時沒有接收者；打開時它會自己重新讀');
}

const scanner = createScanner({
  findPageCandidates: (tabId) =>
    chrome.tabs.sendMessage<Message, PageCandidatesResponse>(tabId, { type: 'content:findPageCandidates' }),
  async getVisibleWindowId(tabId) {
    const tab = await chrome.tabs.get(tabId);
    return tab.active ? tab.windowId : undefined;
  },
  prepareCapture: (tabId, hideOverlay, mark) =>
    chrome.tabs.sendMessage<Message, CapturePreparedResponse>(tabId, { type: 'content:prepareCapture', hideOverlay, mark }),
  finishCapture: (tabId) => chrome.tabs.sendMessage<Message, CaptureFinishedResponse>(tabId, { type: 'content:finishCapture' }),
  async captureWindow(windowId) {
    if (__E2E__) (globalThis.__captureLog ??= []).push(Date.now());
    const startedAt = Date.now();
    const screenshot = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    if (__E2E__) globalThis.__captures = [...(globalThis.__captures ?? []), { startedAt, screenshot }].slice(-3);
    trace('capture', { windowId, ms: Date.now() - startedAt, screenshot });
    return screenshot;
  },
  async crop(request) {
    await ensureOffscreenDocument();
    const startedAt = Date.now();
    const response = unwrap(await chrome.runtime.sendMessage<Message, CropResponse>({ type: 'offscreen:crop', ...request }), '切頁');
    trace('crop', { ms: Date.now() - startedAt, frame: response.frame, pages: response.pages });
    return response;
  },
  publish(tabId, pages, capture) {
    // 沒有 capture＝畫面上沒有完整可見的 Page（或停止）；停止時的清理在 onStatusChanged
    // 先讓 overlaySync 知道哪些覆蓋已經不在了（換 src），transcriber 接著 publish 時才會重送
    overlaySync.captured(tabId, pages);
    detach(transcriber.update(tabId, pages, capture), '擷取到的 Page 交給 transcriber');
  },
});

/** e2e build 才會改（test:configure）。 */
let pipelineConfig: PipelineConfig = {};
/** e2e build 才會設：offscreen 用 FakeTranslator 取代 Claude。 */
let fakeTranslator: FakeTranslatorConfig | undefined;
/** e2e build：false＝FakeTranslator 不需要 API key（#30 起的 e2e 預設）。 */
let requireApiKey = true;
/** e2e build 才用：TestConfig.statusTiming，跟著每份全站狀態送給 content script。 */
let statusTimingForTest: TestConfig['statusTiming'];
/** e2e build 才會換：SW 重新啟動後，存在 chrome.storage.session 的測試設定讀回來了（#430）。 */
let testConfigRestored: Promise<void> = Promise.resolve();

const apiKeys = indexedDbApiKeyStore();

/** SW 不讀 key：翻譯在 offscreen document 裡做，offscreen 自己從 IndexedDB 讀 key（spec #27 第 5 節）。 */
const offscreenTranslator: Translator = {
  async translatePage(input) {
    // e2e：FakeTranslator 在 offscreen，這裡記呼叫次數（確認命中快取時沒有翻譯，#33）
    if (__E2E__ && fakeTranslator) {
      globalThis.__translateCalls = (globalThis.__translateCalls ?? 0) + 1;
      (globalThis.__translateInputs ??= []).push(input);
    }
    await ensureOffscreenDocument();
    const response = await chrome.runtime.sendMessage<Message, TranslateResponse>({
      type: 'offscreen:translate',
      input,
      ...(__E2E__ && fakeTranslator ? { fake: fakeTranslator } : {}),
    });
    return unwrap(response, '翻譯').result;
  },
  async proposeNotes(input) {
    if (__E2E__ && fakeTranslator) (globalThis.__notesInputs ??= []).push(input);
    await ensureOffscreenDocument();
    const response = await chrome.runtime.sendMessage<Message, ProposeNotesResponse>({
      type: 'offscreen:proposeNotes',
      input,
      ...(__E2E__ && fakeTranslator ? { fake: fakeTranslator } : {}),
    });
    return unwrap(response, '整理 Notes').result;
  },
  async guessSeries(input) {
    await ensureOffscreenDocument();
    const response = await chrome.runtime.sendMessage<Message, GuessSeriesResponse>({
      type: 'offscreen:guessSeries',
      input,
      ...(__E2E__ && fakeTranslator ? { fake: fakeTranslator } : {}),
    });
    return unwrap(response, '猜作品原名').result;
  },
};

/**
 * Hosted Translation：SW 直接 fetch Worker；沒有 session token（還沒登入）就不能翻。
 * Worker 說 token 已失效（撤銷或閒置太久）：清掉它，side panel 回到「尚未登入」。
 * 翻譯扣了一頁、或 Worker 說額度用完：通知 side panel 重新讀剩餘頁數。
 */
async function hostedTranslator(): Promise<Translator | undefined> {
  const token = await hostedSessionToken();
  if (!token) return undefined;
  // SW 自己送的訊息自己收不到：圖示的剩餘頁數（#237）直接更新
  const onSignedOut = () =>
    detach(
      clearHostedSession().then(() => {
        notifyPanel({ type: 'session:changed' });
        refreshQuotaIndicator();
      }),
      'Worker 說登出了，清掉 session',
    );
  return createHostedTranslator({
    apiUrl: HOSTED_API_URL,
    token,
    fetch: (url, init) => fetch(url, init),
    sleep,
    now: () => performance.now(),
    onSignedOut,
    onQuotaChanged: quotaChanged,
  });
}

/** 剩餘額度變了（扣了一頁、Worker 說用完了）：side panel 重新讀，圖示的剩餘頁數（#237）也更新。 */
function quotaChanged(): void {
  notifyPanel({ type: 'quota:changed' });
  refreshQuotaIndicator();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

/**
 * 依翻譯模式（shared/translation-mode.ts）決定能不能翻：Hosted Translation 要已登入，Own API Key 要有 key（spec 第 5 節）；
 * 兩者都要同意資料使用（shared/data-consent.ts）。不符合就不排 LLM 工作，只顯示原文與讀音。
 * 翻譯與 Series Notes 都從這裡拿 Translator，所以送出文字的呼叫都會先過這道檢查。
 */
async function getTranslator(): Promise<Translator | undefined> {
  if (__E2E__) await testConfigRestored;
  if (__E2E__ && fakeTranslator && !requireApiKey) return offscreenTranslator;
  const mode = await loadTranslationMode();
  // 同意依模式各自記：自備金鑰的同意不代表同意把文字送到 Naruhodo 的服務，反之亦然
  if (!(await hasDataConsent(mode))) return undefined;
  // 過了停止日期（#412）：不再呼叫後端，也不自動改用以前存過的 key
  if (mode === 'hosted') return hostedStoppedNow() ? undefined : hostedTranslator();
  return (await apiKeys.has()) ? offscreenTranslator : undefined;
}

/** 猜作品原名最多等這麼久（#186）：Haiku 平均約 1.3 秒；翻譯呼叫會等它，等不到就當作猜不出來。 */
const SERIES_GUESS_TIMEOUT_MS = 5000;

/**
 * 從頁面標題猜作品原名（#186、ADR 0010）：跟翻譯一樣要同意、要能翻（getTranslator），不然不送。
 * 猜不出來（unknown）、失敗或逾時都是 undefined（歸到未命名的 Provisional Series，或沿用目前的）。
 */
async function guessSeries(signals: TitleSignals): Promise<TitleGuess | undefined> {
  const translator = await getTranslator();
  if (!translator) return undefined;
  const controller = new AbortController();
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(undefined);
    }, SERIES_GUESS_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([translator.guessSeries(signals, controller.signal), timeout]);
    if (result && !result.ok) {
      trace('seriesGuess', { ms: Date.now() - startedAt, failure: result.error });
      return undefined;
    }
    const output = result?.value;
    // 頁面標題（真實網站的作品名）不進 trace，只記結果的形狀
    trace('seriesGuess', { ms: Date.now() - startedAt, status: output?.status ?? 'timeout', costUsd: output?.usage.costUsd });
    const 原名 = output?.status === 'work' ? output.原名.trim() : '';
    return 原名 ? { 原名, 中文譯名: output!.中文譯名.trim() } : undefined;
  } catch (e) {
    trace('seriesGuess', { ms: Date.now() - startedAt, error: e });
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** 目前會用來翻譯的模型與 prompt 版本（過時提示比對用）；沒有 key 時不比。 */
async function translatorVersion(): Promise<TranslatorVersion | undefined> {
  if (!(await getTranslator())) return undefined;
  return __E2E__ && fakeTranslator ? FAKE_VERSION : { model: CLAUDE_MODEL, promptVersion: PROMPT_VERSION, compatiblePromptVersions: COMPATIBLE_PROMPT_VERSIONS };
}

const notesStore = indexedDbNotesStore();
const seriesRepo = indexedDbSeriesRepo();
const pageCache = indexedDbPageCache();

const transcriber = createTranscriber({
  async analyze(request) {
    if (__E2E__) await testConfigRestored;
    await ensureOffscreenDocument();
    const response = unwrap(
      await chrome.runtime.sendMessage<Message, AnalyzeResponse>({
        type: 'offscreen:analyze',
        ...request,
        ...(__E2E__ ? { pipeline: pipelineConfig } : {}),
      }),
      '辨識文字',
    );
    return response.waiting ? { ...response.text, waiting: response.waiting } : response.text;
  },
  async kuromojiReadings(texts) {
    await ensureOffscreenDocument();
    const response = await chrome.runtime.sendMessage<Message, KuromojiReadingsResponse>({ type: 'offscreen:kuromojiReadings', texts });
    return unwrap(response, 'kuromoji 讀音').readings;
  },
  getTranslator,
  translatorVersion,
  getSeriesId: (tabId) => activation.getSeriesId(tabId),
  isSeriesPending: (tabId) => activation.isSeriesPending(tabId),
  getSeries: (seriesId) => seriesRepo.getSeries(seriesId),
  cache: pageCache,
  notes: {
    ...notesStore,
    // 背景整理 Notes（②）套用了 notes_changes 或人改了：side panel 的 Series Notes 區塊重新讀
    async save(seriesId, notes) {
      await notesStore.save(seriesId, notes);
      notifyPanel({ type: 'notes:changed', seriesId });
    },
  },
  publish(tabId, pages, strip) {
    // strip 一律送：side panel 自己知道是不是內建翻譯、有沒有登入，決定要不要顯示計費方式的說明（#282）
    notifyPanel({ type: 'pages:updated', tabId, pages, ...(strip ? { strip } : {}) });
    overlaySync.publish(tabId, pages);
    outlineSync.publish(tabId, pages);
    detach(pageStatus.pagesUpdated(tabId, pages, strip !== undefined), 'Page 變了，更新全站狀態');
  },
  onJobEvent(event) {
    trace('job', { ...event });
    detach(pageStatus.jobEvent(event), '翻譯工作有進展，更新全站狀態');
  },
});

/**
 * 能不能翻譯變了（同意、切換翻譯模式、登入，#93）：已啟動的分頁直接翻還沒翻譯的頁，不必再按「翻譯此頁」。
 * 同意與模式在 chrome.storage（onboarding 頁、side panel 都會寫）；登入存在 IndexedDB，由登入的一方廣播 session:changed。
 */
const accessChanged = () => {
  detach(transcriber.translateUntranslated(), '能翻譯了，翻畫面上還沒翻的頁');
  detach(pageStatus.accessChanged(), '能不能翻譯變了，更新全站狀態');
  // 登入登出、切換翻譯模式、付款完成：剩餘頁數也可能變了
  refreshQuotaIndicator();
};
watchDataConsent(accessChanged);
watchTranslationMode(accessChanged);

/**
 * 安裝與更新（#93）：依 background/install.ts 決定翻譯模式與 onboarding，全新安裝時用新分頁打開 onboarding。
 * listener 要在 SW 一啟動就註冊才收得到事件。e2e build 不自動處理：每個 browser test 都是全新安裝，
 * 只有要測 onboarding 的測試用 freshInstall 叫它處理（test:configure）。
 */
const installed = new Promise<`${chrome.runtime.OnInstalledReason}`>((resolve) => chrome.runtime.onInstalled.addListener(({ reason }) => resolve(reason)));

async function handleInstalled(reason: `${chrome.runtime.OnInstalledReason}`): Promise<void> {
  const [hasKey, migrated] = await Promise.all([apiKeys.has(), isTranslationModeSet()]);
  const plan = installPlan({ reason, hasKey, migrated });
  trace('installed', { reason, hasKey, migrated, plan });
  if (!plan) return;
  await Promise.all([saveTranslationMode(plan.translationMode), saveOnboarding(plan.onboarding), ...(plan.accountMenu ? [] : [hideAccountMenu()])]);
  createMenus();
  if (plan.openOnboarding) await chrome.tabs.create({ url: onboardingUrl() });
}

if (!__E2E__) detach(installed.then(handleInstalled), '處理安裝與更新');

/**
 * debug build 的 test:provision（#369，scripts/debug-provision.ts）：用跟讀者在 onboarding 選自備金鑰一樣的 save 函式，
 * 一次寫好翻譯模式、目前版本的同意、onboarding 完成與 key。
 */
async function provisionOwnKey(apiKey: string): Promise<void> {
  await Promise.all([
    saveTranslationMode('ownKey'),
    grantDataConsent('ownKey'),
    saveOnboarding('done'),
    apiKeys.set(apiKey),
  ]);
  trace('provisioned', { translationMode: 'ownKey' });
}

/**
 * 蓋在 Page 上的狀態與圖示 badge（#185）：沒開 side panel 的讀者也看得到翻譯中、模型下載中、出問題。
 * 能不能翻譯跟 getTranslator 同一套判斷：內建翻譯沒登入或沒同意是「登入」，自備金鑰沒有 key 或沒同意是「設定」。
 */
const BADGES: Record<ActionBadge, { text: string; color: string }> = {
  busy: { text: '…', color: '#2F6FDB' },
  problem: { text: '!', color: '#C0392B' },
  // 額度快用完（#237）：綠點換成橘點。badge 只能設底色，但在真實 Chrome 看過，黃色圖示上的橘點邊界清楚，不必自己用 setIcon 合成
  lowQuota: { text: ' ', color: '#E8710A' },
  // 已啟動、沒事：一個小小的綠色標記
  on: { text: ' ', color: '#2E8B57' },
  // 正在讀照句數計頁的 Strip（條漫，#282）：圓點換成「條」字，快用完一樣是橘色底
  strip: { text: '條', color: '#2E8B57' },
  stripLowQuota: { text: '條', color: '#E8710A' },
};

/**
 * 圖示的 hover 提示（ADR 0003）：點一下會怎樣、剩餘頁數（#237）、正在讀 Strip 的分頁多一行計費方式（#282）。
 * 沒帶 tabId 的是全域那份（沒在翻譯的分頁）；分頁已經關了也沒關係。
 */
const actionTitles = createActionTitleSync((title, tabId) => {
  ignoreFailure(chrome.action.setTitle(tabId === undefined ? { title } : { tabId, title }), '分頁已經關了也沒關係');
});

/** 內建翻譯、已登入時的剩餘額度；自備金鑰或沒登入（包含 token 已失效）是 none。 */
async function lookupQuota(): Promise<QuotaLookup> {
  if ((await loadTranslationMode()) !== 'hosted' || hostedStoppedNow()) return { kind: 'none' };
  const token = await hostedSessionToken();
  if (!token) return { kind: 'none' };
  const result = await hostedAccount.account(token);
  if (result.ok) return { kind: 'quota', quota: result.account.quota };
  return result.reason === 'signedOut' ? { kind: 'none' } : { kind: 'unknown' };
}

/**
 * 不開側邊欄也看得到剩餘頁數（#237）：圖示的 hover 提示、快用完的橘點、右鍵選單「帳號與訂閱」的文字。
 * 跟 side panel 重新讀額度的時機一樣（扣了一頁、登入登出、付款完成），SW 每次啟動也讀一次。
 */
const quotaIndicatorSync = createQuotaIndicatorSync({
  lookup: lookupQuota,
  async show({ quotaLine, menuTitle, lowQuota }) {
    actionTitles.quota(quotaLine);
    // 選單還沒建好（SW 剛啟動）時會失敗：建好之後會再更新一次
    chrome.contextMenus.update(ACCOUNT_MENU_ID, { title: menuTitle }, () => chrome.runtime.lastError);
    await pageStatus.quotaChanged(lowQuota);
  },
});

function refreshQuotaIndicator(): void {
  detach(quotaIndicatorSync.refresh(), '更新圖示的剩餘頁數');
}

const pageStatus = createPageStatusSync({
  send(tabId, panel) {
    const timing = __E2E__ ? statusTimingForTest : undefined;
    // 新的 content script 會再拿到
    notifyContent(tabId, { type: 'content:pageStatus', panel, ...(timing && { timing }) });
  },
  setBadge(tabId, badge) {
    // 分頁已經關了也沒關係
    ignoreFailure(chrome.action.setBadgeText({ tabId, text: badge ? BADGES[badge].text : '' }), '分頁已經關了也沒關係');
    if (badge) ignoreFailure(chrome.action.setBadgeBackgroundColor({ tabId, color: BADGES[badge].color }), '分頁已經關了也沒關係');
  },
  async accessProblem() {
    if (await getTranslator()) return undefined;
    if ((await loadTranslationMode()) === 'ownKey') return 'ownKey';
    const signedIn = (await hostedSessionToken()) !== undefined;
    return hostedProblem({ stopped: hostedStoppedNow(), signedIn, consented: await hasDataConsent('hosted') }) ?? 'ownKey';
  },
  // 自備金鑰沒有頁數可計；沒登入時還翻不了
  stripBilled: async () => (await loadTranslationMode()) === 'hosted' && !hostedStoppedNow() && (await hostedSessionToken()) !== undefined,
  claimReminder: async () => remindsHostedStop(await loadTranslationMode(), hostedNow()) && claimHostedStopReminder(hostedNow()),
  usesOwnKey: async () => (await loadTranslationMode()) === 'ownKey',
  setStrip(tabId, strip) {
    if (strip) stripTabs.add(tabId);
    else stripTabs.delete(tabId);
    detach(refreshActionTitle(tabId), 'Strip 狀態變了，更新圖示的 hover 提示');
  },
  // activation 在下面才建；這裡只在 SW 醒來後第一次收到更新時呼叫
  isActive: (tabId) => activation.isActive(tabId),
});

/** 通知分頁裡的 content script，不等回應。 */
function notifyContent(tabId: number, message: Message): void {
  ignoreFailure(chrome.tabs.sendMessage(tabId, message), 'content script 不在（換頁、分頁關了）就算了');
}

const outlineSync = createOutlineSync((tabId, pages) => {
  trace('outlines', { tabId, pages: pages.map(({ anchorId, pageHash, translating, waiting }) => ({ anchorId, pageHash, translating: translating.length, waiting: waiting.length })) });
  notifyContent(tabId, { type: 'content:pageOutlines', pages });
});

const overlaySync = createOverlaySync({
  show({ tabId, anchorId, pageHash, subRect, text }) {
    notifyContent(tabId, { type: 'content:showOverlay', anchorId, pageHash, subRect, text });
  },
  remove({ tabId, anchorId, pageHashes }) {
    notifyContent(tabId, { type: 'content:removeOverlay', anchorId, pageHashes });
  },
  confirm({ tabId, anchorId }) {
    notifyContent(tabId, { type: 'content:confirmOverlay', anchorId });
  },
});

let modelStatus: ModelStatus = { state: 'idle' };

const detectExecutionProvider = createExecutionProviderDetector(async () => {
  await ensureOffscreenDocument();
  return chrome.runtime.sendMessage<Message, unknown>({ type: 'offscreen:detectExecutionProvider' });
});

function executionProvider(): Promise<ExecutionProvider> {
  if (pipelineConfig.executionProvider) return Promise.resolve(pipelineConfig.executionProvider);
  return detectExecutionProvider();
}

/** 回答目前的模型狀態（#169、#221）。 */
function getModelStatus(): Promise<ModelStatusResponse> {
  return modelStatusResponse(modelStatus, {
    executionProvider,
    missingFiles: async (files) => missingFiles(await caches.open(MODEL_CACHE), files),
  });
}

/** onboarding 按下「開始設定」：offscreen 在背景把模型下載進快取，進度照常走 models:status。 */
async function prefetchModels(): Promise<void> {
  await ensureOffscreenDocument();
  await chrome.runtime.sendMessage({ type: 'offscreen:prefetchModels', ...(__E2E__ ? { pipeline: pipelineConfig } : {}) } satisfies Message);
}

/** 外掛更新換了模型檔、讀者先前已經下載過：在背景補下載，下載完 offscreen 會清掉舊版的檔案（#317）。 */
async function refreshModelsIfUpdated(reason: `${chrome.runtime.OnInstalledReason}`): Promise<void> {
  if (reason !== 'update') return;
  const files = modelSetFiles(MODEL_SETS[await executionProvider()]);
  const missing = await missingFiles(await caches.open(MODEL_CACHE), files);
  trace('models:afterUpdate', { missing: missing.map((file) => file.path), total: files.length });
  if (shouldRefreshModelsAfterUpdate({ missing: missing.length, total: files.length })) await prefetchModels();
}

if (!__E2E__) detach(installed.then(refreshModelsIfUpdated), '外掛更新後補下載模型');

if (__E2E__) {
  let configured = false;
  const apply = (config: TestConfig) => {
    configured = true;
    pipelineConfig = config.pipeline;
    globalThis.__translateCalls = 0;
    globalThis.__translateInputs = [];
    globalThis.__notesInputs = [];
    fakeTranslator = config.fakeTranslator ? { unreadableTexts: config.unreadableTexts ?? [], notes: config.fakeNotes ?? [] } : undefined;
    requireApiKey = config.requireApiKey ?? false;
    statusTimingForTest = config.statusTiming;
    globalThis.__hostedNow = config.hostedNow;
  };
  testConfigRestored = readTestConfig().then((stored) => {
    if (stored && !configured) apply(stored);
  });
  globalThis.__configureForTest = async (config) => {
    apply(config);
    await saveTestConfig(config);
    if (config.freshInstall) detach(installed.then(handleInstalled), '處理安裝（e2e 的 freshInstall）');
  };
}

/** 頁面可能剛好換頁、content script 不在，或截圖失敗；這次掃描就放棄，等下一次觸發。 */
function scan(tabId: number, options?: ScanOptions): void {
  trace('scan', { tabId });
  detach(scanner.scan(tabId, options), '擷取畫面上的 Page');
}

const backupRepo = indexedDbBackupRepo();
const backup = createBackup({ repo: backupRepo, updateNotes: (seriesId, change) => transcriber.updateNotes(seriesId, change), now: () => Date.now() });

/**
 * Problem Report（GLOSSARY）裡 side panel 拿不到的：網址（只留 origin＋path）、縮放、畫面大小與捲動位置、快取裡這幾頁的紀錄、
 * 這部作品的 Series Notes。
 * 每一項都是盡量拿：拿不到（content script 已經不在、分頁關了）就省略，報告照樣產生。
 */
async function problemReportContext(tabId: number): Promise<ProblemReportContext> {
  const optional = <T,>(p: Promise<T>) =>
    p.catch((e: unknown) => {
      console.warn('problem report: lookup failed', e);
      return undefined;
    });
  const [tab, zoom, view, seriesId] = await Promise.all([
    optional(chrome.tabs.get(tabId)),
    optional(chrome.tabs.getZoom(tabId)),
    optional(chrome.tabs.sendMessage<Message, ProblemReportView>(tabId, { type: 'content:problemReportView' })),
    optional(activation.getSeriesId(tabId)),
  ]);
  // 整份 Series Notes：報告只挑原文出現在那一句裡的、只留原文與譯名（problem-report.ts 的 reportedNotes）
  const notes = seriesId === undefined ? undefined : (await optional(notesStore.load(seriesId)))?.entries;
  const cached = seriesId === undefined ? [] : await Promise.all(
    transcriber.get(tabId).map(async (page): Promise<CachedPageInfo | undefined> => {
      const entry = await optional(page.stripes ? pageCache.findLong(seriesId, page.stripes) : pageCache.find(seriesId, page.pageHash));
      return entry && { pageHash: page.pageHash, promptVersion: entry.promptVersion, translatedAt: entry.translatedAt, usedNoteCount: entry.usedNotes.length };
    }),
  );
  return {
    pageUrl: tab?.url === undefined ? undefined : urlPattern(tab.url),
    zoom,
    view,
    pages: cached.filter((c) => c !== undefined),
    notes,
  };
}

async function notesResponse(tabId: number): Promise<NotesResponse> {
  const seriesId = await activation.getSeriesId(tabId);
  if (seriesId === undefined) return { seriesId, entries: [], suggestions: [], excluded: [] };
  const notes = await notesStore.load(seriesId);
  return { seriesId, entries: notes.entries, suggestions: pendingSuggestions(notes), excluded: notes.excluded };
}

/** side panel 改這個 tab 目前 Series 的 Notes（#38）。沒啟動就不動。action＋detail 記進 trace（#40 驗收）。 */
async function changeNotes(tabId: number, action: string, detail: Record<string, unknown>, change: (notes: SeriesNotes) => SeriesNotes): Promise<void> {
  const seriesId = await activation.getSeriesId(tabId);
  if (seriesId === undefined) return;
  await transcriber.updateNotes(seriesId, change);
  trace(action, { tabId, seriesId, ...detail });
}

const seriesCatalog = createSeriesCatalog({ repo: seriesRepo, now: () => new Date(), newId: () => crypto.randomUUID() });

async function seriesResponse(tabId: number): Promise<SeriesResponse> {
  // 先等這個 tab 的 Series 決定（可能正在猜、剛新建），再讀清單，清單裡才一定有它
  const tab = await activation.getTab(tabId);
  const options = await seriesCatalog.menu();
  if (!tab) return { current: undefined, options };
  const notes = await notesStore.list(tab.seriesId);
  return {
    current: tab.seriesId,
    options,
    notesCount: notes.length,
    ...(tab.by ? { assignment: { by: tab.by, ...(tab.originalTitle ? { originalTitle: tab.originalTitle } : {}) } } : {}),
  };
}

/**
 * 這個 tab 的 Series 操作（#36）共用的部分：算出新的 Series ID、記下來、通知 panel。回傳新的 ID；沒變（或沒啟動）是 undefined。
 * change 拿到這次猜到的原名（#186）：選別部、新增、合併時記到目標上。
 */
async function applySeriesChange(
  tabId: number,
  action: string,
  change: (url: string, current: string, originalTitle: string | undefined) => Promise<string>,
): Promise<string | undefined> {
  const [url, tab] = await Promise.all([chrome.tabs.get(tabId).then((t) => t.url), activation.getTab(tabId)]);
  if (url === undefined || tab === undefined) return undefined;
  const current = tab.seriesId;
  const next = await change(url, current, tab.originalTitle);
  // 記住了哪個網址模式記在 series:remember，合併搬了什麼記在 series:merge
  trace(action, { tabId, from: current, seriesId: next });
  await activation.setSeriesId(tabId, next);
  notifyPanel({ type: 'series:changed', tabId });
  return next === current ? undefined : next;
}

/**
 * 選一部（或新增）Series：換成另一個 ID 就重新擷取，快取查詢與翻譯改用新的 ID。
 * #34 的 transcriber 以 pageHash 記住看過的 Page；不先忘掉的話重新擷取會沿用舊 ID 的結果。
 */
async function switchSeries(tabId: number, action: string, choose: (url: string, current: string, originalTitle: string | undefined) => Promise<string>): Promise<void> {
  if ((await applySeriesChange(tabId, action, choose)) === undefined) return;
  transcriber.resetPages(tabId);
  scan(tabId);
}

/** 改名（ID 不變）或合併（快取已改到目標 ID、不自動重翻）：不重新擷取，畫面上的 Page 改記在新的 ID 下。 */
async function updateSeries(tabId: number, action: string, change: (url: string, current: string) => Promise<string>): Promise<void> {
  const next = await applySeriesChange(tabId, action, change);
  if (next !== undefined) transcriber.reassignSeries(tabId, next);
}

/**
 * 刪除這個 tab 目前的 Series（#214）：先停用顯示它的 tab（不再開始新的翻譯），再排在 Notes 寫入後面一次刪掉全部資料。
 * 還在翻的頁回來時看到 Series 不在，不寫快取也不寫 Notes。
 */
async function deleteSeries(tabId: number): Promise<void> {
  const seriesId = await activation.getSeriesId(tabId);
  if (seriesId === undefined) return;
  const tabIds = await activation.stopSeries(seriesId);
  await transcriber.removeSeries(seriesId, () => seriesCatalog.remove(seriesId).then(() => {}));
  trace('panel:deleteSeries', { tabId, seriesId, tabIds });
  notifyPanel({ type: 'series:deleted', seriesId, tabIds });
}

/** 這個 tab 專屬的 side panel：帶 tabId，知道自己跟著哪個分頁。 */
const closeSidePanel = (tabId: number) => ignoreFailure(chrome.sidePanel.close({ tabId }), '沒開著會 reject，不要緊');

const tabPanelOptions = (tabId: number) => ({ tabId, path: `sidepanel.html?tabId=${tabId}`, enabled: true });

/**
 * 全域 side panel（沒有 tabId）永遠關著（#269）：Chrome 圖示右鍵的「開啟側邊面板」只在 side panel 是 enabled 又有 path 的 tab 出現，
 * 所以只出現在翻譯中的 tab（activation.ts）。沒翻譯的 tab 打開也沒有 activeTab、不會翻譯，乾脆藏起來。
 */
detach(chrome.sidePanel.setOptions({ enabled: false }), '關掉全域 side panel');

/**
 * Side Panel on Activation（#185）：點圖示時要同步知道（sidePanel.open 要在第一個 await 之前），所以記在記憶體裡。
 * SW 剛醒來還沒讀到時是 undefined；這時 activation 一律先打開，讀到是關的再關掉。
 */
let sidePanelOnActivation: boolean | undefined;
watchSidePanelOnActivation((open) => {
  const changed = sidePanelOnActivation !== undefined && sidePanelOnActivation !== open;
  sidePanelOnActivation = open;
  // 點翻譯中的分頁會怎樣跟著變（打開側邊欄／停止）
  if (changed) {
    detach(
      store.entries().then((tabs) => tabs.forEach(([tabId]) => detach(refreshActionTitle(tabId), '設定變了，更新圖示的 hover 提示'))),
      '找出翻譯中的分頁',
    );
  }
});

/**
 * 每個分頁的 side panel 開著沒（ADR 0003）：已啟動時點圖示，關著就打開、開著才停止。
 * 從 Chrome 內建「開啟側邊面板」打開、按 × 關掉都會觸發；全域 side panel（沒有 tabId）永遠關著，不用記。
 */
const PANEL_OPEN_KEY = 'sidePanelOpenTabs';
const panels = createPanelOpenTracker({
  load: async () => {
    const stored = (await chrome.storage.session.get(PANEL_OPEN_KEY))[PANEL_OPEN_KEY];
    return Array.isArray(stored) ? stored.filter((tabId): tabId is number => typeof tabId === 'number') : [];
  },
  save: (tabIds) => chrome.storage.session.set({ [PANEL_OPEN_KEY]: tabIds }),
});
chrome.sidePanel.onOpened.addListener(({ tabId }) => {
  if (tabId === undefined) return;
  trace('sidePanel:opened', { tabId });
  panels.opened(tabId);
  detach(refreshActionTitle(tabId), 'side panel 打開了，更新圖示的 hover 提示');
});
chrome.sidePanel.onClosed.addListener(({ tabId }) => {
  if (tabId === undefined) return;
  trace('sidePanel:closed', { tabId });
  panels.closed(tabId);
  detach(refreshActionTitle(tabId), 'side panel 關掉了，更新圖示的 hover 提示');
});

/** 正在讀 Strip 的分頁（pageStatus 告訴的）：hover 提示多一行計費方式。SW 休息後是空的，pageStatus 下次更新時補上。 */
const stripTabs = new Set<number>();
/** 每個分頁最新一次 refreshActionTitle 的編號：比它舊的算完就丟掉，不蓋掉新的。分頁關掉才刪（刪了編號會重來）。 */
const titleRefreshes = new Map<number, number>();
/** 這個 SW 看過關掉的分頁（tab ID 不會重用）：之後才算完的 refreshActionTitle 不再設它。 */
const closedTabs = new Set<number>();

/** 圖示的 hover 提示跟著「點一下會怎樣」改（ADR 0003）；規則同 activation.toggle（iconClick）。 */
async function refreshActionTitle(tabId: number): Promise<void> {
  const seq = (titleRefreshes.get(tabId) ?? 0) + 1;
  titleRefreshes.set(tabId, seq);
  const [active, panelOpen, panelOnActivation] = await Promise.all([
    activation.isActive(tabId),
    panels.openNow(tabId),
    sidePanelOnActivation ?? loadSidePanelOnActivation(),
  ]);
  if (titleRefreshes.get(tabId) !== seq || closedTabs.has(tabId)) return;
  actionTitles.tab(tabId, { click: iconClick({ active, panelOnActivation, panelOpen }), strip: stripTabs.has(tabId) });
}

/**
 * 點圖示的當下卡在哪（#185）：內建翻譯還登入著但沒同意是補同意；沒登入、額度 0、過了停止日期（#412），
 * 自備金鑰沒同意或沒有 key 都是「設定 API Key」（選過先不設定的不算卡住）。
 * 讀不到額度（離線、Worker 出錯）就當作沒卡住，翻譯時再說。
 */
async function blockedStep(): Promise<BlockedStep | undefined> {
  if (__E2E__) await testConfigRestored;
  if (__E2E__ && fakeTranslator && !requireApiKey) return undefined;
  const mode = await loadTranslationMode();
  const consented = await hasDataConsent(mode);
  // 選了「先不設定，只看原文和讀音」「之後再說」的讀者：每次點圖示都打開設定會很煩，側邊欄與全站狀態還是有入口
  const needsKey = async (): Promise<BlockedStep | undefined> => ((await loadKeySkipped()) ? undefined : 'ownKey');
  if (mode === 'ownKey') {
    if (await apiKeys.has()) return consented ? undefined : 'ownKey';
    return needsKey();
  }
  const token = await hostedSessionToken();
  const problem = hostedProblem({ stopped: hostedStoppedNow(), signedIn: token !== undefined, consented });
  if (problem === 'consent') return problem;
  if (problem || !token) return needsKey();
  const result = await hostedAccount.account(token);
  return result.ok && result.account.quota.remaining === 0 ? needsKey() : undefined;
}

const activation = createActivation({
  store,
  seriesForUrl: (url, guess) => seriesCatalog.seriesForUrl(url, guess),
  seriesForGuess: (guess) => seriesCatalog.seriesForGuess(guess),
  async readTitleSignals(tabId) {
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: readTitleSignals });
    return result?.result as TitleSignals | undefined;
  },
  guessSeries,
  onSeriesAssigned: (tabId) => notifyPanel({ type: 'series:changed', tabId }),
  rememberedSeries: (url) => seriesCatalog.rememberedSeries(url),
  onSeriesChanged(tabId) {
    // 跟 side panel 切換 Series 一樣：忘掉畫面上的 Page 重新擷取；Prior Pages 在 Series 換了時自己清空
    notifyPanel({ type: 'series:changed', tabId });
    transcriber.resetPages(tabId);
    scan(tabId);
  },
  getTabUrl: async (tabId) => (await chrome.tabs.get(tabId)).url,
  sidePanelOnActivation: () => sidePanelOnActivation,
  loadSidePanelOnActivation,
  panelOpen: (tabId) => panels.openNow(tabId),
  openSidePanel(tabId) {
    // 不 await setOptions：await 會讓 open() 離開 user gesture。兩個呼叫會依序送到瀏覽器。
    // 用 tab 專屬的路徑帶上 tabId，side panel 才知道自己跟著哪個分頁。
    detach(chrome.sidePanel.setOptions(tabPanelOptions(tabId)), '設定這個 tab 的 side panel 路徑');
    return chrome.sidePanel.open({ tabId });
  },
  enableSidePanel: (tabId) => chrome.sidePanel.setOptions(tabPanelOptions(tabId)),
  closeSidePanel,
  async disableSidePanel(tabId) {
    await closeSidePanel(tabId);
    await chrome.sidePanel.setOptions({ tabId, enabled: false });
  },
  blockedStep,
  async openBlockedPage(tabId, step) {
    trace('activate:blocked', { tabId, step });
    await chrome.tabs.create({ url: onboardingUrl(step, tabId) });
  },
  async injectContentScript(tabId) {
    const [before] = await chrome.scripting.executeScript({ target: { tabId }, func: () => globalThis.__naruhodo !== undefined });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return before?.result !== true;
  },
  async stopContentScript(tabId) {
    await chrome.tabs.sendMessage(tabId, { type: 'content:stop' } satisfies Message);
  },
  onReinjected: (tabId) => scan(tabId),
  onStatusChanged(tabId, active) {
    trace('status', { tabId, active });
    notifyPanel({ type: 'status:changed', tabId, active });
    detach(refreshActionTitle(tabId), '啟動狀態變了，更新圖示的 hover 提示');
    if (active) {
      detach(pageStatus.activated(tabId), '啟動了，更新全站狀態');
      scan(tabId);
    } else {
      scanner.clear(tabId);
      transcriber.clear(tabId);
      pageStatus.clear(tabId);
      outlineSync.reset(tabId);
    }
  },
});

// 圖示是開關（#185）：沒啟動就啟動；已啟動時側邊欄被關掉了就重新打開，開著才停止（ADR 0003）
chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) detach(activation.toggle(tab.id), '點圖示切換啟動');
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'activate' && tab?.id !== undefined) detach(activation.toggle(tab.id), '快捷鍵切換啟動');
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  // 重新整理或換頁：anchor 都換了，重新查快取（同 origin 會重新注入、繼續啟動）；content script 與 badge 都是新的
  if (changeInfo.status === 'loading') {
    transcriber.resetPages(tabId);
    pageStatus.reset(tabId);
    outlineSync.reset(tabId);
  }
  detach(activation.handleTabUpdated(tabId, changeInfo), '處理分頁更新（換頁、重新整理）');
});

/**
 * 圖示的右鍵選單（shared/action-menu.ts）：「帳號與訂閱」（#213）、閱讀／學習與羅馬拼音（#326），不開側邊欄也能切。
 * 設定頁是 Chrome 看到 options_ui 自己加的「選項」；側邊欄用 Chrome 自己的「開啟側邊面板」（只在翻譯中的 tab 出現，#269）。
 * SW 每次啟動都重建，不只在 onInstalled：開發時重新載入 unpacked 外掛、或 Chrome 開機時載入改過的外掛，不一定有安裝事件。
 * 勾選跟著 chrome.storage：側邊欄、設定頁改了也跟著變；SW 重新啟動時 watch 先讀一次，選單建好後再對一次。
 */
const menuState: ActionMenuState = { pageMode: DEFAULT_PAGE_MODE, romaji: DEFAULT_DISPLAY_SETTINGS.romaji };
let menusCreated = false;

function recordMenuCheck(id: string, checked: boolean | undefined): void {
  if (__E2E__ && checked !== undefined) (globalThis.__actionMenuChecked ??= {})[id] = checked;
}

function syncMenuChecks(): void {
  // 選單還沒建好：建的時候用的就是最新的 menuState
  if (!menusCreated) return;
  for (const { id, checked } of actionMenuChecks(menuState)) {
    chrome.contextMenus.update(id, { checked }, () => chrome.runtime.lastError);
    recordMenuCheck(id, checked);
  }
}

watchPageMode((pageMode) => {
  menuState.pageMode = pageMode;
  syncMenuChecks();
});
watchDisplaySettings(({ romaji }) => {
  menuState.romaji = romaji;
  syncMenuChecks();
});

async function buildMenus(): Promise<void> {
  // 「帳號與訂閱」不管有沒有登入、用哪一種翻譯方式都在（#213），以前的帳號才有地方登入、取消訂閱；全新安裝的讀者沒有帳號，不放（#410）
  const accountTitle = (await loadAccountMenuHidden()) ? undefined : quotaIndicator(undefined).menuTitle;
  await chrome.contextMenus.removeAll();
  for (const item of actionMenuItems(accountTitle, menuState)) {
    chrome.contextMenus.create(item, () => chrome.runtime.lastError);
    recordMenuCheck(String(item.id), item.checked);
  }
  if (__E2E__) globalThis.__actionMenuTitles = actionMenuItems(accountTitle, menuState).flatMap(({ title }) => title ?? []);
  menusCreated = true;
  // 快用完時改成「帳號與訂閱・剩 N 頁」（#237）；hover 提示也在這時第一次設定
  refreshQuotaIndicator();
}

/** 排隊建：剛安裝時會緊接著建第二次（拿掉「帳號與訂閱」），兩次交錯會留下前一次的項目。 */
let menusBuilt: Promise<void> = Promise.resolve();
function createMenus(): void {
  menusBuilt = menusBuilt.then(buildMenus).catch((e: unknown) => console.error('建立圖示的右鍵選單失敗', e));
}
createMenus();

/** 點了選單的一項：改設定都寫進 chrome.storage，已啟動的分頁、側邊欄、設定頁與選單的勾選都從那裡跟著變。 */
function onActionMenuClicked(info: { menuItemId: string | number; checked?: boolean }): void {
  const choice = actionMenuChoice(info);
  if (choice?.kind === 'account') detach(chrome.tabs.create({ url: accountUrl() }), '右鍵選單：打開帳號頁');
  // Page Mode 是全域設定：還沒啟動的分頁也能切
  if (choice?.kind === 'pageMode') detach(savePageMode(choice.mode), '右鍵選單：切換 Page Mode');
  if (choice?.kind === 'romaji') detach(loadDisplaySettings().then((settings) => saveDisplaySettings({ ...settings, romaji: choice.on })), '右鍵選單：切換羅馬拼音');
}
chrome.contextMenus.onClicked.addListener((info) => onActionMenuClicked(info));
if (__E2E__) globalThis.__clickActionMenu = onActionMenuClicked;

/**
 * 付款後回到外掛（#176）：「訂閱」由 SW 開付款分頁，每 3 秒向 Worker 查一次方案，確認了就關掉付款分頁、帶讀者回到發起的分頁。
 * 每次查都會讀 chrome.storage.session，SW 不會在查的途中被回收；被回收了，下次啟動看到還有待確認的付款就接著查。
 */
const hostedAccount = createHostedAccountClient({ apiUrl: HOSTED_API_URL, fetch: (url, init) => fetch(url, init) });

const paymentReturn = createPaymentReturn({
  load: loadPendingPayment,
  save: savePendingPayment,
  createTab: async (url) => (await chrome.tabs.create({ url, active: true })).id!,
  closeTab: (tabId) => ignoreFailure(chrome.tabs.remove(tabId), '讀者可能已經自己關掉付款分頁'),
  async focusTab(tabId) {
    try {
      const tab = await chrome.tabs.update(tabId, { active: true });
      if (tab) await chrome.windows.update(tab.windowId, { focused: true });
      return tab !== undefined;
    } catch {
      return false;
    }
  },
  isActiveTab: (tabId) => chrome.tabs.get(tabId).then((tab) => tab.active, () => false),
  async isSubscribed() {
    const token = await hostedSessionToken();
    if (!token) return false;
    const result = await hostedAccount.account(token);
    return result.ok && result.account.quota.plan === 'subscribed';
  },
  onConfirmed(from, billingPeriod) {
    trace('payment:confirmed', { from, billingPeriod });
    notifyPanel({ type: 'quota:changed' });
    // 訂閱了就能翻：額度用完而沒翻的頁接著翻（#185 的「回到漫畫」）
    accessChanged();
    // onboarding 分頁可能已經關了：付款完成就算設定完成，跟 onboarding 頁自己寫的一樣
    if (from === 'onboarding') detach(saveTranslationMode('hosted').then(() => saveOnboarding('done')), '付款完成就算 onboarding 設定完成');
    // 帳號頁自己顯示「訂閱完成」；讀者回到漫畫時 side panel 也說一次
    else detach(showSubscribedNotice(billingPeriod), '讀者回到漫畫時說一次訂閱完成');
  },
  now: () => Date.now(),
});

const PAYMENT_POLL_MS = 3000;
let pollingPayment = false;

async function pollPayment(): Promise<void> {
  if (pollingPayment) return;
  pollingPayment = true;
  try {
    for (;;) {
      await sleep(PAYMENT_POLL_MS);
      const more = await paymentReturn.check().catch((e: unknown) => {
        console.warn('payment check failed', e);
        return true;
      });
      if (!more) return;
    }
  } finally {
    pollingPayment = false;
  }
}

detach(loadPendingPayment().then((pending) => pending && pollPayment()), '接著查 SW 休息前還沒確認的付款');
// SW 剛啟動時不知道各視窗正在看哪個分頁，先問一次
detach(
  chrome.tabs.query({ active: true }).then((tabs) => {
    for (const tab of tabs) if (tab.id !== undefined) paymentReturn.tabActivated(tab.id, tab.windowId);
  }),
  'SW 剛啟動時問各視窗正在看哪個分頁',
);
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => paymentReturn.tabActivated(tabId, windowId));

/** onboarding 的「回到漫畫」（#185）：切回那個分頁，接著翻畫面上還沒翻的頁（#93）。 */
async function returnToManga(tabId: number): Promise<void> {
  trace('onboarding:return', { tabId });
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab) await chrome.windows.update(tab.windowId, { focused: true });
  } catch {
    // 漫畫分頁已經關了
  }
  accessChanged();
}

/** 全站狀態裡紅色那一列的按鈕被點了（#185）：補同意、設定 key 打開 onboarding 的那一步；重試只重翻這一頁。 */
async function statusAction(tabId: number, action: StatusAction, pageHash: string): Promise<void> {
  trace('content:statusAction', { tabId, action, pageHash });
  if (action !== 'retry') {
    await chrome.tabs.create({ url: onboardingUrl(action, tabId) });
    return;
  }
  const page = transcriber.get(tabId).find((p) => p.pageHash === pageHash);
  // 本機流水線失敗的頁不留，重新擷取就會重跑；翻譯失敗的用辨識好的原文重送
  if (page?.transcript.state === 'error') scan(tabId);
  else await transcriber.translate(tabId, pageHash);
}

chrome.tabs.onRemoved.addListener((tabId, { windowId }) => {
  detach(paymentReturn.tabRemoved(tabId, windowId), '關分頁時更新付款狀態');
  detach(activation.handleTabRemoved(tabId), '關分頁時清掉啟動狀態');
  panels.forget(tabId);
  scanner.clear(tabId);
  transcriber.clear(tabId);
  pageStatus.clear(tabId);
  outlineSync.reset(tabId);
  // 放在最後：上面的清理（pageStatus.clear 會 setStrip）觸發的 refreshActionTitle 也不會再把它記回去
  closedTabs.add(tabId);
  stripTabs.delete(tabId);
  titleRefreshes.delete(tabId);
  actionTitles.forget(tabId);
});

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  // 回應靠 sendResponse、listener 要同步回傳 true，所以不能 await：用 detach 不等結果，失敗時有紀錄
  // __E2E__、__DEBUG__ 是 build 時的常數，正式 build 裡這段會被整段移除。
  // debug build 也有：npm run debug:activate 點不到圖示時改用這個（#112、#429）。
  if ((__E2E__ || __DEBUG__) && message.type === 'test:activate') {
    detach(activation.activate(message.tabId).then(() => sendResponse()), '測試入口：啟動並回應');
    return true;
  }
  if (__DEBUG__ && message.type === 'test:provision') {
    detach(provisionOwnKey(message.apiKey).then(() => sendResponse()), '測試入口：寫好自備金鑰的設定並回應');
    return true;
  }
  if ((__E2E__ || __DEBUG__) && message.type === 'test:stop') {
    detach(activation.stop(message.tabId).then(() => sendResponse()), '測試入口：停止並回應');
    return true;
  }
  switch (message.type) {
    case 'models:status':
      modelStatus = message.status;
      detach(pageStatus.modelStatus(message.status), '模型狀態變了，更新全站狀態');
      return false;
    case 'onboarding:return':
      detach(returnToManga(message.tabId), 'onboarding 的「回到漫畫」');
      return false;
    case 'content:statusAction': {
      const tabId = sender.tab?.id;
      if (tabId !== undefined) detach(statusAction(tabId, message.action, message.pageHash), '全站狀態的按鈕');
      return false;
    }
    case 'session:changed':
    // 存了、刪了或換了 key（同意與翻譯模式可能都沒變）
    case 'apiKey:changed':
      accessChanged();
      return false;
    // 頁面發現額度變了（例如已經訂閱過）：side panel 自己會收到，SW 更新圖示的剩餘頁數（#237）
    case 'quota:changed':
      refreshQuotaIndicator();
      return false;
    case 'panel:getModelStatus':
      detach(getModelStatus().then(sendResponse), 'panel:getModelStatus 回應');
      return true;
    case 'payment:open':
      detach(
        paymentReturn.open(message).then(() => {
          sendResponse();
          detach(pollPayment(), '查付款完成了沒');
        }),
        'payment:open 回應',
      );
      return true;
    case 'onboarding:prefetchModels':
      detach(prefetchModels(), 'onboarding 要求預先下載模型');
      return false;
    case 'panel:stop':
      // 失敗也要回應：side panel 在等
      detach(
        activation.stopFromPanel(message.tabId).finally(() => sendResponse()),
        'side panel 按停止',
      );
      return true;
    case 'panel:getStatus':
      detach(activation.isActive(message.tabId).then((active) => sendResponse({ active } satisfies StatusResponse)), 'panel:getStatus 回應');
      return true;
    case 'content:pageTurn': {
      const tabId = sender.tab?.id;
      if (tabId !== undefined)
        detach(
          activation.isActive(tabId).then((active) => {
            if (active) scan(tabId);
          }),
          '翻頁了，已啟動就重新擷取',
        );
      return false;
    }
    case 'content:overlayShown': {
      const tabId = sender.tab?.id;
      if (tabId !== undefined)
        detach(
          activation.isActive(tabId).then((active) => {
            if (active) detach(scanner.recordOverlaid(tabId), '記下帶覆蓋層的樣子');
          }),
          '覆蓋層畫好了，已啟動就記下帶覆蓋層的樣子',
        );
      return false;
    }
    case 'panel:getPages':
      sendResponse({ pages: transcriber.get(message.tabId), strip: transcriber.getStrip(message.tabId) } satisfies PagesResponse);
      return false;
    case 'panel:problemReport':
      detach(problemReportContext(message.tabId).then(sendResponse), 'panel:problemReport 回應');
      return true;
    case 'panel:translate':
      detach(transcriber.translate(message.tabId, message.pageHash).finally(() => sendResponse()), 'panel:translate 回應');
      return true;
    case 'panel:getNotes':
      detach(notesResponse(message.tabId).then(sendResponse), 'panel:getNotes 回應');
      return true;
    case 'panel:editNote': {
      const { 原文, fields } = message;
      detach(
        changeNotes(message.tabId, 'panel:editNote', { 原文, fields }, (notes) => ({ ...notes, entries: editEntry(notes.entries, 原文, fields) })).then(() =>
          sendResponse(),
        ),
        'panel:editNote 回應',
      );
      return true;
    }
    case 'panel:deleteNote': {
      const { 原文, exclude } = message;
      detach(
        changeNotes(message.tabId, 'panel:deleteNote', { 原文, exclude }, (notes) => deleteEntry(notes, 原文, { exclude })).then(() => sendResponse()),
        'panel:deleteNote 回應',
      );
      return true;
    }
    case 'panel:restoreExcluded': {
      const { 原文 } = message;
      detach(
        changeNotes(message.tabId, 'panel:restoreExcluded', { 原文 }, (notes) => restoreExcluded(notes, 原文)).then(() => sendResponse()),
        'panel:restoreExcluded 回應',
      );
      return true;
    }
    case 'panel:deleteSeries':
      detach(deleteSeries(message.tabId).then(() => sendResponse()), 'panel:deleteSeries 回應');
      return true;
    case 'panel:acceptSuggestion':
    case 'panel:ignoreSuggestion': {
      const { suggestion } = message;
      const apply = message.type === 'panel:acceptSuggestion' ? acceptSuggestion : ignoreSuggestion;
      const { 原文, 建議譯文 } = suggestion;
      detach(changeNotes(message.tabId, message.type, { 原文, 建議譯文 }, (notes) => apply(notes, suggestion)).then(() => sendResponse()), '接受／忽略建議並回應');
      return true;
    }
    case 'panel:clearCache':
      // 畫面上已經顯示的頁不動；之後翻回來就重新翻譯
      detach(
        activation
          .getSeriesId(message.tabId)
          .then(async (seriesId) => {
            if (seriesId === undefined) return;
            await backupRepo.clearTranslations(seriesId);
            trace('panel:clearCache', { tabId: message.tabId, seriesId });
          })
          .then(() => sendResponse()),
        'panel:clearCache 回應',
      );
      return true;
    case 'panel:export':
      detach(
        backup
          .exportAll()
          .then((file) => {
            // 筆數就夠核對；檔案內容（含真實頁面的原文、譯文）不進 trace
            const counts = Object.fromEntries(BACKUP_KEYS.map((k) => [k, file[k].length]));
            trace('panel:export', { format: file.format, counts, hasApiKeyPrefix: JSON.stringify(file).includes('sk-ant-') });
            return file;
          })
          .then(sendResponse),
        'panel:export 回應',
      );
      return true;
    case 'panel:import':
      detach(
        backup
          .importAll(message.data)
          .then((seriesIds): ImportResponse => {
            for (const seriesId of seriesIds) notifyPanel({ type: 'notes:changed', seriesId });
            trace('panel:import', { ok: true, notesSeriesIds: seriesIds });
            return { ok: true };
          })
          .catch((e: unknown): ImportResponse => {
            trace('panel:import', { ok: false, error: e });
            return { ok: false, error: toFailure(e) };
          })
          .then(sendResponse),
        'panel:import 回應',
      );
      return true;
    case 'panel:testConnection':
      if (__E2E__ && fakeTranslator) {
        const message = globalThis.__connectionError;
        sendResponse((message ? { ok: false, error: toFailure(new Error(message)) } : { ok: true, model: 'fake' }) satisfies TestConnectionResponse);
        return false;
      }
      detach(
        ensureOffscreenDocument()
          .then(() => chrome.runtime.sendMessage<Message, TestConnectionResponse>({ type: 'offscreen:testConnection' }))
          .catch((e: unknown) => ({ ok: false, error: toFailure(e) }) satisfies TestConnectionResponse)
          .then(sendResponse),
        'panel:testConnection 回應',
      );
      return true;
    case 'panel:getSeries':
      detach(seriesResponse(message.tabId).then(sendResponse), 'panel:getSeries 回應');
      return true;
    case 'panel:selectSeries': {
      const { seriesId } = message;
      detach(
        switchSeries(message.tabId, 'panel:selectSeries', (url, _current, originalTitle) => seriesCatalog.select(seriesId, url, originalTitle).then(() => seriesId)).then(
          () => sendResponse(),
        ),
        'panel:selectSeries 回應',
      );
      return true;
    }
    case 'panel:confirmSeries':
      // 「是」（#186）：Series 不變，只是確認；不重新擷取
      detach(
        updateSeries(message.tabId, 'panel:confirmSeries', (url, current) => seriesCatalog.confirm(current, url).then(() => current)).then(() => sendResponse()),
        'panel:confirmSeries 回應',
      );
      return true;
    case 'panel:createSeries': {
      const { name } = message;
      detach(
        switchSeries(message.tabId, 'panel:createSeries', async (url, _current, originalTitle) => (await seriesCatalog.create(name, url, originalTitle)).id).then(() =>
          sendResponse(),
        ),
        'panel:createSeries 回應',
      );
      return true;
    }
    case 'panel:renameSeries': {
      const { name } = message;
      detach(
        updateSeries(message.tabId, 'panel:renameSeries', (url, current) => seriesCatalog.rename(current, name, url).then(() => current)).then(() =>
          sendResponse(),
        ),
        'panel:renameSeries 回應',
      );
      return true;
    }
    case 'panel:mergeSeries': {
      const { targetId } = message;
      // 來源不是 Provisional Series（或目標不在）時 merge 不動，這個 tab 留在原本的 Series
      detach(
        updateSeries(message.tabId, 'panel:mergeSeries', async (url, current) => ((await seriesCatalog.merge(current, targetId, url)) ? targetId : current)).then(
          () => sendResponse(),
        ),
        'panel:mergeSeries 回應',
      );
      return true;
    }
    case 'panel:scan':
      detach(
        activation.isActive(message.tabId).then((active) => {
          if (active) scan(message.tabId);
          sendResponse();
        }),
        'panel:scan 回應',
      );
      return true;
    case 'panel:retranslate':
      // 忘掉畫面上的頁再重新擷取：那次擷取到的頁重跑 OCR、不查快取，所以一定要藏覆蓋層（不然 OCR 讀到自己的譯文）
      detach(
        activation.isActive(message.tabId).then((active) => {
          if (active) {
            trace('panel:retranslate', { tabId: message.tabId });
            transcriber.retranslate(message.tabId);
            scan(message.tabId, { hideOverlay: true });
          }
          sendResponse();
        }),
        'panel:retranslate 回應',
      );
      return true;
  }
  return false;
});
