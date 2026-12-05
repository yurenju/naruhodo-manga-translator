/**
 * 找 Page → 截圖 → 裁切（spec #27 第 3.2 節）。
 * Chrome API 與其他 context 都從 deps 注入，SW 的 index.ts 負責接上真的 chrome.*。
 */
import type { FrameMark, FrameVerdict } from '../shared/frame-mark.ts';
import type { CropRequest, PageCandidate, PageCandidatesResponse, PageThumb } from '../shared/messages.ts';
import { detach, ignoreFailure, reportUnexpected } from '../shared/errors.ts';
import { findSamePage } from '../shared/page-hash.ts';
import { createTrace } from '../shared/trace.ts';

const trace = createTrace('sw');

/**
 * 兩次 captureVisibleTab 之間至少隔這麼久。Chrome 限制每個外掛最多 2 次/秒，超過會直接丟錯（#4）；
 * 多留 50 ms 給 SW 與瀏覽器之間的 IPC 時間差。
 */
export const CAPTURE_INTERVAL_MS = 550;

/** 一次掃描裡最多截幾次（版面一直變、沒重繪、截到舊 frame 都會重截），之後這次掃描放棄。 */
const MAX_ATTEMPTS = 3;

/**
 * 掃描放棄之後隔多久自己再掃一次，最多幾次（#347）。機器忙時前景分頁也可能一直等不到重繪、截到舊 frame；
 * 靜止的頁面不會再有翻頁之類的觸發，不重試的話覆蓋層就永遠不出現。
 */
export const RETRY_DELAYS_MS = [500, 1000, 2000];

/** 這次掃描的結果：retry＝因為暫時的狀況（沒重繪、舊 frame、版面一直變）放棄，值得過一陣子再試。 */
type ScanOutcome = 'done' | 'retry';

export interface ScannerDeps {
  findPageCandidates(tabId: number): Promise<PageCandidatesResponse>;
  /** tab 是它視窗裡的作用中 tab 就回傳 windowId；否則 undefined（captureVisibleTab 只截得到作用中 tab）。 */
  getVisibleWindowId(tabId: number): Promise<number | undefined>;
  /**
   * 截圖前：讓頁面持續重繪（#60）、藏起疊在 Page 上的網站元素（工具列、翻頁感應區，#59），hideOverlay 時
   * 也藏自己的覆蓋層（shadow host）；等到瀏覽器重繪完才 resolve（spec #27 第 3.2 節）。
   * painted＝false：等不到重繪（rAF 沒跑），頁面沒在產生新畫面，這時截到的是很久以前的舊 frame（#197）。
   * visible＝false：分頁不在前景（document.visibilityState），等它重新可見時會有翻頁訊號，不必重試。
   * mark：同時畫上的 frame 記號（shared/frame-mark.ts），crop 用它認出截到的是不是準備好之後的 frame。
   */
  prepareCapture(tabId: number, hideOverlay: boolean, mark: FrameMark): Promise<{ painted: boolean; visible: boolean }>;
  /** 截完立刻還原。stable＝false：藏起來的元素在截圖期間被換掉，截圖不能用。 */
  finishCapture(tabId: number): Promise<{ stable: boolean }>;
  /** 截圖。要在呼叫當下就送出 captureVisibleTab，限速是以呼叫的時間計算。 */
  captureWindow(windowId: number): Promise<string>;
  /** frame：截圖是不是 request.frameMark 那次準備之後的 frame。 */
  crop(request: CropRequest): Promise<{ pages: PageThumb[]; frame: FrameVerdict }>;
  /** capture＝這次的截圖與版面（沒有 Page 或停止時是 undefined），給後面的本機流水線裁全解析度的 Page。 */
  publish(tabId: number, pages: PageThumb[], capture?: Capture): void;
}

/**
 * 公布的截圖。overlayShown＝截圖時沒藏覆蓋層（已經記過帶覆蓋層樣子的頁），畫面上的頁是靠那個樣子認出來的；
 * 截圖裡有自己的譯文，不能拿去重新辨識（重新翻譯要的是 scan(tabId, { hideOverlay: true }) 那種）。
 */
export interface Capture extends CropRequest {
  overlayShown: boolean;
}

export interface ScanOptions {
  /** 這次一定藏覆蓋層：截到的頁要重新辨識（重新翻譯），不能截到自己的譯文。 */
  hideOverlay?: boolean;
}

/**
 * 一個 anchor「帶覆蓋層的樣子」。shown：記下時覆蓋層顯示著的 Page（排序過，PageCandidate.overlaid）；
 * pages：anchor 上依閱讀順序的每一頁（Spread 先右後左）的原圖 hash 與帶覆蓋層截到的 hash。
 * Spread 兩頁照順序對：crop 每次都依閱讀順序交回，頁數不一樣就是覆蓋層干擾了切頁，當成對不上。
 */
interface OverlaidLook {
  shown: string;
  pages: { pageHash: string; overlaidHash: string }[];
}

const shownKey = (c: PageCandidate) => [...(c.overlaid ?? [])].sort().join(',');

export function createScanner(deps: ScannerDeps) {
  const pages = new Map<number, PageThumb[]>();
  /** 每個 tab：anchor → 帶覆蓋層的樣子。 */
  const overlaidLooks = new Map<number, Map<string, OverlaidLook>>();
  /** 每個 tab 排著、還沒開始的那次掃描。 */
  const pendingScans = new Map<number, Promise<void>>();
  /** 下一次掃描一定藏覆蓋層的 tab（ScanOptions.hideOverlay；併進還沒開始的那次也算）。 */
  const hideNext = new Set<number>();
  /** clear() 就加一；掃描開始時記下來，做完時不同就丟掉結果。 */
  const generations = new Map<number, number>();
  /** 掃描一次只跑一個（跨 tab），限速才算得準。 */
  let queue: Promise<void> = Promise.resolve();
  let lastCaptureAt = -Infinity;
  /** 下一次截圖的 frame 記號：每次對調，上一次截圖的 frame 也認得出來。 */
  let nextMark: FrameMark = 0;
  /** 截圖裡一直看不到 frame 記號的 tab（記號被網站的 top layer 蓋住等）：沒有記號的截圖照用，看到記號就恢復檢查。 */
  const markHidden = new Set<number>();
  /** 每個 tab 排好、還沒觸發的重試（RETRY_DELAYS_MS）。 */
  const retryTimers = new Map<number, ReturnType<typeof setTimeout>>();

  /**
   * 截到的 frame 能不能用。prepareCapture 等完兩個 rAF，captureVisibleTab 偶爾仍交回準備之前的 frame（高負載下），
   * 藏起來的網站工具列、自己的狀態小標籤都在裡面。沒有記號的截圖第一次當舊 frame 重截；同一次掃描又沒有，
   * 就當記號被蓋住，照用（跟沒有這個檢查時一樣）。
   */
  function frameUsable(tabId: number, frame: FrameVerdict, missedBefore: boolean): boolean {
    if (frame === 'fresh') {
      markHidden.delete(tabId);
      return true;
    }
    if (frame === 'missing' && (markHidden.has(tabId) || missedBefore)) {
      if (!markHidden.has(tabId)) trace('scan:frameMarkHidden', { tabId });
      markHidden.add(tabId);
      return true;
    }
    return false;
  }

  async function waitForCaptureAllowed(): Promise<void> {
    const wait = lastCaptureAt + CAPTURE_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }

  /** 截圖前後量到的版面一樣，才能確定 rect 對得上截圖。 */
  function sameLayout(a: PageCandidatesResponse, b: PageCandidatesResponse): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /** 長 Page（c.visible）不算：它的覆蓋層截圖時本來就不藏，身分也不靠 hash（spec #142）。 */
  const withOverlay = (candidates: PageCandidate[]) => candidates.filter((c) => !c.visible && (c.overlaid?.length ?? 0) > 0);

  /** 覆蓋層顯示中的 anchor 記過的樣子；記下時顯示的不是同一組 Page 就不算。 */
  function lookOf(tabId: number, c: PageCandidate): OverlaidLook | undefined {
    const look = overlaidLooks.get(tabId)?.get(c.anchorId);
    return look && !c.visible && (c.overlaid?.length ?? 0) > 0 && look.shown === shownKey(c) ? look : undefined;
  }

  /** 覆蓋層顯示中的 anchor 都記過帶覆蓋層的樣子，這次就不必藏覆蓋層。 */
  function canKeepOverlay(tabId: number, candidates: PageCandidate[]): boolean {
    const shown = withOverlay(candidates);
    return shown.length > 0 && shown.every((c) => lookOf(tabId, c) !== undefined);
  }

  /** 帶覆蓋層截到的 hash 換回原圖的；對不上（覆蓋層底下換頁了、切出來的頁數不同）回傳 undefined。 */
  function toCleanPages(tabId: number, candidates: PageCandidate[], pages: PageThumb[]): PageThumb[] | undefined {
    const result: PageThumb[] = [];
    for (const page of pages) {
      const candidate = candidates.find((c) => c.anchorId === page.anchorId);
      const look = candidate && lookOf(tabId, candidate);
      if (!look) {
        result.push(page);
        continue;
      }
      const onAnchor = pages.filter((p) => p.anchorId === page.anchorId);
      const recorded = onAnchor.length === look.pages.length ? look.pages[onAnchor.indexOf(page)] : undefined;
      if (recorded && findSamePage([{ pageHash: recorded.overlaidHash }], page.pageHash)) result.push({ ...page, pageHash: recorded.pageHash });
      else {
        overlaidLooks.get(tabId)!.delete(page.anchorId);
        trace('overlaid:mismatch', { tabId, anchorId: page.anchorId, pageHash: page.pageHash, overlaidHash: recorded?.overlaidHash, pages: onAnchor.length, recordedPages: look.pages.length });
        return undefined;
      }
    }
    return result;
  }

  /**
   * 截圖前後的準備一律做（藏網站的遮擋物）；hideOverlay 決定要不要連自己的覆蓋層一起藏。
   * 頁面沒重繪就不截（screenshot 是 undefined）：真實 Chrome 這時會等 1.6 s 再交回最後一張舊 frame（#197）。
   */
  async function capture(
    windowId: number,
    tabId: number,
    hideOverlay: boolean,
  ): Promise<{ screenshot: string | undefined; stable: boolean; mark: FrameMark; pageHidden?: boolean }> {
    let screenshot: string | undefined;
    const mark = nextMark;
    nextMark = mark === 0 ? 1 : 0;
    try {
      const { painted, visible } = await deps.prepareCapture(tabId, hideOverlay, mark);
      if (!painted) {
        trace('scan:notPainted', { tabId, visible });
        await deps.finishCapture(tabId);
        return { screenshot: undefined, stable: true, mark, pageHidden: !visible };
      }
      lastCaptureAt = Date.now();
      screenshot = await deps.captureWindow(windowId);
    } catch (e) {
      // 還原失敗（例如 content script 已經斷線）不蓋掉原本的錯誤，但要留下紀錄
      await deps.finishCapture(tabId).catch((restoreError: unknown) => reportUnexpected('sw', restoreError, '截圖失敗後還原網站元素'));
      throw e;
    }
    const { stable } = await deps.finishCapture(tabId);
    return { screenshot, stable, mark };
  }

  async function scanOnce(tabId: number, generation: number): Promise<ScanOutcome> {
    const isCurrentGeneration = () => (generations.get(tabId) ?? 0) === generation;
    const forceHideAtStart = hideNext.delete(tabId);
    let forceHide = forceHideAtStart;
    let notPainted = false;
    /** 這次掃描已經截到過沒有 frame 記號的截圖。 */
    let missedMark = false;
    /** 最後一次是因為截到舊 frame 而重來。 */
    let staleFrame = false;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      // 等完才量 rect，rect 才不會在等待期間過時。
      await waitForCaptureAllowed();
      if (!isCurrentGeneration()) return 'done';
      const before = await deps.findPageCandidates(tabId);
      if (before.candidates.length === 0) {
        trace('scan:noCandidates', { tabId });
        if (!isCurrentGeneration()) return 'done';
        publish(tabId, []);
        return 'done';
      }
      const windowId = await deps.getVisibleWindowId(tabId);
      if (windowId === undefined) {
        trace('scan:notActiveTab', { tabId });
        return 'done';
      }
      // 截圖會截到自己的覆蓋層，hash 就跟原圖對不上；所以截圖期間先藏起來。真實 Chrome 截一次約 0.25 秒（#60），
      // 藏著的這段時間中文會閃回日文；已經記過帶覆蓋層樣子的 Page 就不藏，改用那個樣子認。網站疊在 Page 上的
      // 元素（工具列等）不管哪一種都藏（#59）。
      const keep = !forceHide && canKeepOverlay(tabId, before.candidates);
      const { screenshot, stable, mark, pageHidden } = await capture(windowId, tabId, !keep);
      staleFrame = false;
      // 分頁在背景：重試也等不到重繪；頁面重新可見時會送翻頁訊號（content:pageTurn），那時再掃
      if (pageHidden) {
        if (forceHideAtStart) hideNext.add(tabId);
        return 'done';
      }
      // 頁面沒在產生新畫面（例如視窗被擋住）：舊 frame 可能還是上一頁、甚至帶著覆蓋層，認成翻好的頁就會把舊譯文蓋上新頁。
      // 一時卡住（長 task）重截就好；一直不重繪就放棄這次，過一陣子再掃（RETRY_DELAYS_MS）
      notPainted = screenshot === undefined;
      if (screenshot === undefined) continue;
      // side panel 剛打開造成重排、使用者在截圖時捲動、藏起來的元素被換掉（藏不到新的）……截圖不可靠就重來。
      if (!stable) {
        trace('scan:occludersChanged', { tabId, attempt });
        continue;
      }
      if (!sameLayout(before, await deps.findPageCandidates(tabId))) {
        trace('scan:layoutChanged', { tabId, attempt });
        continue;
      }
      const request: CropRequest = { screenshot, frameMark: mark, ...before };
      const { pages: cropped, frame } = await deps.crop(request);
      if (!frameUsable(tabId, frame, missedMark)) {
        trace('scan:staleFrame', { tabId, attempt, frame });
        missedMark ||= frame === 'missing';
        staleFrame = true;
        continue;
      }
      const result = keep ? toCleanPages(tabId, before.candidates, cropped) : cropped;
      if (!result) {
        forceHide = true;
        attempt--;
        continue;
      }
      if (!isCurrentGeneration()) return 'done';
      publish(tabId, result, { ...request, overlayShown: keep });
      // 覆蓋層顯示中卻還沒記過樣子（例如重新整理後從快取顯示）：補記，下次就不必藏
      if (!keep && withOverlay(before.candidates).length > 0 && !canKeepOverlay(tabId, before.candidates)) detach(recordOverlaid(tabId), '補記覆蓋層顯示中的樣子');
      return 'done';
    }
    trace('scan:gaveUp', { tabId, reason: notPainted ? 'notPainted' : staleFrame ? 'staleFrame' : 'layoutChanged' });
    // 重試時照樣藏覆蓋層（重新翻譯要的截圖不能有自己的譯文）
    if (forceHideAtStart) hideNext.add(tabId);
    return 'retry';
  }

  /**
   * 覆蓋層畫好之後：不藏覆蓋層截一次（網站的遮擋物照樣藏），記下每個顯示中的 anchor「帶覆蓋層的樣子」（每頁的 hash）。不公布。
   * 只記上次截圖確實看到覆蓋層那幾頁的 anchor，免得覆蓋層底下剛好換頁時把錯的頁配上去。
   */
  async function recordOnce(tabId: number, generation: number): Promise<void> {
    const isCurrentGeneration = () => (generations.get(tabId) ?? 0) === generation;
    await waitForCaptureAllowed();
    if (!isCurrentGeneration()) return;
    const before = await deps.findPageCandidates(tabId);
    const seen = pages.get(tabId) ?? [];
    const shown = withOverlay(before.candidates).filter((c) => {
      // 已經記過同一組頁（例如翻回來命中快取、覆蓋層重畫）就不必再截
      if (lookOf(tabId, c)) return false;
      const onAnchor = seen.filter((p) => p.anchorId === c.anchorId);
      return onAnchor.length > 0 && c.overlaid!.every((hash) => findSamePage(onAnchor, hash) !== undefined);
    });
    if (shown.length === 0) return;
    const windowId = await deps.getVisibleWindowId(tabId);
    if (windowId === undefined) return;
    const { screenshot, stable, mark } = await capture(windowId, tabId, false);
    if (screenshot === undefined || !stable || !sameLayout(before, await deps.findPageCandidates(tabId)) || !isCurrentGeneration()) return;
    const { pages: cropped, frame } = await deps.crop({ screenshot, frameMark: mark, viewport: before.viewport, candidates: shown });
    // 舊 frame 上可能還沒有覆蓋層，記下的樣子會是錯的；不記，下次照舊藏覆蓋層
    if (!isCurrentGeneration() || !frameUsable(tabId, frame, false)) return;
    let looks = overlaidLooks.get(tabId);
    if (!looks) overlaidLooks.set(tabId, (looks = new Map()));
    const recorded: { anchorId: string; pages: OverlaidLook['pages'] }[] = [];
    for (const c of shown) {
      const onAnchor = seen.filter((p) => p.anchorId === c.anchorId);
      const withOverlayPages = cropped.filter((p) => p.anchorId === c.anchorId);
      // 帶覆蓋層切出來的頁數不一樣（覆蓋層干擾了切頁）就配不起來，不記：截圖時照舊藏覆蓋層
      if (withOverlayPages.length !== onAnchor.length) continue;
      const lookPages = onAnchor.map((p, i) => ({
        // 用覆蓋層顯示的那個 hash：翻譯快取就是用它查到的
        pageHash: c.overlaid!.find((hash) => findSamePage([p], hash) !== undefined) ?? p.pageHash,
        overlaidHash: withOverlayPages[i]!.pageHash,
      }));
      looks.set(c.anchorId, { shown: shownKey(c), pages: lookPages });
      recorded.push({ anchorId: c.anchorId, pages: lookPages });
    }
    if (__E2E__) globalThis.__overlaidRecords = (globalThis.__overlaidRecords ?? 0) + recorded.reduce((n, r) => n + r.pages.length, 0);
    trace('overlaid:record', { tabId, looks: recorded });
  }

  function publish(tabId: number, result: PageThumb[], capture?: Capture): void {
    pages.set(tabId, result);
    deps.publish(tabId, result, capture);
  }

  /**
   * 同一個 tab 已經有排著、還沒開始的掃描就併進去：快速連按翻頁時每個訊號各排一次，停下後會一張接一張
   * 截上好幾秒（真實 Chrome 一次約 0.25 秒，#60 之前要 1～2 秒）。還沒開始的那次會量到最新的版面，所以合併不會漏掉翻頁。
   */
  function scan(tabId: number, { hideOverlay = false }: ScanOptions = {}): Promise<void> {
    // 新的觸發（翻頁等）本身就是一次重新掃描：排著的重試取消，重試次數從頭算
    cancelRetry(tabId);
    if (hideOverlay) hideNext.add(tabId);
    return enqueue(tabId, 0);
  }

  /** retry：這是放棄後的第幾次重試（0＝不是重試）。 */
  function enqueue(tabId: number, retry: number): Promise<void> {
    const pending = pendingScans.get(tabId);
    if (pending) return pending;
    const generation = generations.get(tabId) ?? 0;
    const task = queue
      .then(() => {
        pendingScans.delete(tabId);
        return scanOnce(tabId, generation);
      })
      .then((outcome) => {
        if (outcome === 'retry') scheduleRetry(tabId, generation, retry);
      });
    pendingScans.set(tabId, task);
    queue = ignoreFailure(task, '失敗已經交給拿到 task 的呼叫端，佇列只要接著跑下一個');
    return task;
  }

  function scheduleRetry(tabId: number, generation: number, retry: number): void {
    // 掃描進行中又來了新的觸發，兩次都放棄時會各排一次：只留最後一個
    cancelRetry(tabId);
    const delay = RETRY_DELAYS_MS[retry];
    if (delay === undefined || (generations.get(tabId) ?? 0) !== generation) return;
    trace('scan:retryScheduled', { tabId, retry: retry + 1, delay });
    const timer = setTimeout(() => {
      retryTimers.delete(tabId);
      enqueue(tabId, retry + 1).catch((e: unknown) => trace('scan:retryFailed', { tabId, error: String(e) }));
    }, delay);
    retryTimers.set(tabId, timer);
  }

  function cancelRetry(tabId: number): void {
    clearTimeout(retryTimers.get(tabId));
    retryTimers.delete(tabId);
  }

  function getPages(tabId: number): PageThumb[] {
    return pages.get(tabId) ?? [];
  }

  /** 停止或關 tab 時呼叫。 */
  function clear(tabId: number): void {
    generations.set(tabId, (generations.get(tabId) ?? 0) + 1);
    pages.delete(tabId);
    overlaidLooks.delete(tabId);
    pendingScans.delete(tabId);
    hideNext.delete(tabId);
    cancelRetry(tabId);
    deps.publish(tabId, []);
  }

  /** 覆蓋層畫好後呼叫（content:overlayShown）；跟掃描排同一條隊，限速才算得準。 */
  function recordOverlaid(tabId: number): Promise<void> {
    const generation = generations.get(tabId) ?? 0;
    const task = queue.then(() => recordOnce(tabId, generation));
    queue = ignoreFailure(task, '失敗已經交給拿到 task 的呼叫端，佇列只要接著跑下一個');
    return task;
  }

  return { scan, recordOverlaid, getPages, clear };
}
