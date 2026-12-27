import { describe, expect, it } from 'vitest';
import { detach } from '../shared/errors.ts';
import type { TitleGuess } from '../shared/series.ts';
import type { TitleSignals } from '../shared/translator.ts';
import { createActivation, type ActivationDeps, type BlockedStep, type TabState } from './activation.ts';

const EPISODE = 'https://manga.example/episode/123';

/** 用記憶體模擬 Chrome：tab 的網址、注入紀錄、side panel 紀錄。 */
function fakeChrome(urls: Record<number, string>) {
  const states = new Map<number, TabState>();
  const calls = {
    openedPanels: [] as number[],
    /** 設定關著：這個 tab 的 side panel 設成 enabled 但不打開（Chrome 的「開啟側邊面板」才會出現）。 */
    enabledPanels: [] as number[],
    /** 只關掉、仍是 enabled（SW 剛醒來先打開，讀到設定是關的）。 */
    closedPanels: [] as number[],
    /** 停止翻譯：關掉並設回 enabled: false。 */
    disabledPanels: [] as number[],
    injected: [] as number[],
    stopped: [] as number[],
    onboardings: [] as [number, BlockedStep][],
  };
  /** Side Panel on Activation；undefined＝SW 剛醒來還沒讀到。 */
  const settings: { panelOnActivation: boolean | undefined; stored: boolean; blocked: BlockedStep | undefined } = {
    panelOnActivation: true,
    /** chrome.storage 裡的值（SW 剛醒來時 loadSidePanelOnActivation 讀到的）。 */
    stored: true,
    blocked: undefined,
  };
  /** 每個 tab 的側邊欄開著沒（sidePanel.onOpened／onClosed 記下的）；undefined＝SW 剛醒來還沒讀到。 */
  const panels: { open: Record<number, boolean> | undefined; stored: Record<number, boolean> } = {
    open: {},
    /** storage.session 裡的值（SW 剛醒來時非同步讀到的，點圖示之前的狀態）。 */
    stored: {},
  };
  const statusEvents: [number, boolean][] = [];
  const failInjectionFor = new Set<number>();
  /** 文件沒換、content script 還在的 tab（pushState、replaceState）。 */
  const sameDocumentFor = new Set<number>();
  const createdSeries: string[] = [];
  /** 網址模式：網址 → Series ID。 */
  const patterns = new Map<string, string>();
  const seriesChanges: [number, string][] = [];
  /** 每個 tab 頁面上的標題（document.title）；沒有就讀不到訊號。 */
  const titles: Record<number, string> = {};
  /** 每次送去猜的標題。 */
  const guesses: string[] = [];
  /** 設了就卡住猜測，直到呼叫 release()（模擬 Haiku 還沒回來）。 */
  let gate: Promise<void> | undefined;
  let release = () => {};
  const assigned: number[] = [];
  /** 載入完成、重新注入後要求掃描的 tab。 */
  const reinjected: number[] = [];
  const deps: ActivationDeps = {
    store: {
      get: async (tabId) => states.get(tabId),
      set: async (tabId, s) => void states.set(tabId, s),
      delete: async (tabId) => void states.delete(tabId),
      entries: async () => [...states],
    },
    getTabUrl: async (tabId) => urls[tabId],
    sidePanelOnActivation: () => settings.panelOnActivation,
    loadSidePanelOnActivation: async () => settings.stored,
    panelOpen: (tabId) => (panels.open === undefined ? Promise.resolve(panels.stored[tabId] ?? false) : (panels.open[tabId] ?? false)),
    openSidePanel: async (tabId) => {
      calls.openedPanels.push(tabId);
      if (panels.open) panels.open[tabId] = true;
    },
    enableSidePanel: async (tabId) => void calls.enabledPanels.push(tabId),
    closeSidePanel: async (tabId) => void calls.closedPanels.push(tabId),
    disableSidePanel: async (tabId) => void calls.disabledPanels.push(tabId),
    blockedStep: async () => settings.blocked,
    openBlockedPage: async (tabId, step) => void calls.onboardings.push([tabId, step]),
    injectContentScript: async (tabId) => {
      if (failInjectionFor.has(tabId)) throw new Error('Cannot access contents of the page');
      calls.injected.push(tabId);
      return !sameDocumentFor.has(tabId);
    },
    stopContentScript: async (tabId) => void calls.stopped.push(tabId),
    onStatusChanged: (tabId, active) => void statusEvents.push([tabId, active]),
    seriesForUrl: async (url, guess) => {
      const remembered = patterns.get(url);
      if (remembered) return { seriesId: remembered, by: 'urlPattern' };
      const guessed = await guess();
      if (guessed) return { seriesId: `title:${guessed.原名}`, by: 'created', originalTitle: guessed.原名 };
      const id = `provisional-${createdSeries.length + 1}`;
      createdSeries.push(url);
      return { seriesId: id, by: 'unnamed' };
    },
    seriesForGuess: async (guess) => ({ seriesId: `title:${guess.原名}`, by: 'title', originalTitle: guess.原名 }),
    readTitleSignals: async (tabId): Promise<TitleSignals | undefined> =>
      titles[tabId] === undefined ? undefined : { title: titles[tabId]!, ogTitle: '', headings: [] },
    async guessSeries(signals): Promise<TitleGuess | undefined> {
      guesses.push(signals.title);
      await gate;
      return signals.title ? { 原名: signals.title, 中文譯名: '' } : undefined;
    },
    rememberedSeries: async (url) => patterns.get(url),
    onSeriesChanged: (tabId, seriesId) => void seriesChanges.push([tabId, seriesId]),
    onSeriesAssigned: (tabId) => void assigned.push(tabId),
    onReinjected: (tabId) => void reinjected.push(tabId),
  };
  return {
    deps,
    calls,
    settings,
    panels,
    statusEvents,
    failInjectionFor,
    sameDocumentFor,
    urls,
    createdSeries,
    patterns,
    seriesChanges,
    titles,
    guesses,
    assigned,
    reinjected,
    /** 之後的猜測卡住，直到呼叫回傳的函式。 */
    holdGuesses() {
      gate = new Promise((r) => (release = r));
      return () => {
        gate = undefined;
        release();
      };
    },
  };
}

/** 讓已經排好的 promise 都跑完（不等計時器）。 */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('activate', () => {
  it('啟動後 tab 為已啟動、打開 side panel、注入 content script', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(await activation.isActive(1)).toBe(true);
    expect(chrome.calls.openedPanels).toEqual([1]);
    expect(chrome.calls.injected).toEqual([1]);
  });

  it('在任何 await 之前就同步打開 side panel（否則會失去 user gesture）', () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    detach(activation.activate(1), '只看第一個 await 之前做了什麼，不等它做完');

    expect(chrome.calls.openedPanels).toEqual([1]);
  });

  it('side panel 打不開（沒有 user gesture，例如測試入口）仍然會啟動', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.deps.openSidePanel = () =>
      Promise.reject(new Error('sidePanel.open() may only be called in response to a user gesture.'));
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(await activation.isActive(1)).toBe(true);
  });

  it('注入失敗（例如 chrome:// 頁面）時不算啟動', async () => {
    const chrome = fakeChrome({ 1: 'chrome://settings/' });
    chrome.failInjectionFor.add(1);
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(await activation.isActive(1)).toBe(false);
  });

  it('啟動成功會通知狀態改變', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(chrome.statusEvents).toEqual([[1, true]]);
  });
});

describe('toggle（點圖示、快捷鍵）', () => {
  it('沒啟動時點一下就啟動；再點一下就停止、移除覆蓋層並關掉側邊欄', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    await activation.toggle(1);
    expect(await activation.isActive(1)).toBe(true);
    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.stopped).toEqual([1]);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  it('Side Panel on Activation 關著：啟動但不打開側邊欄，只讓這個分頁能從 Chrome 的「開啟側邊面板」打開', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.settings.panelOnActivation = false;
    const activation = createActivation(chrome.deps);

    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(true);
    expect(chrome.calls.openedPanels).toEqual([]);
    expect(chrome.calls.enabledPanels).toEqual([1]);
  });

  it('設定開著：在任何 await 之前就同步打開側邊欄', () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    detach(activation.toggle(1), '只看第一個 await 之前做了什麼，不等它做完');

    expect(chrome.calls.openedPanels).toEqual([1]);
  });

  it('SW 剛醒來還沒讀到設定：一律先同步打開', () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.settings.panelOnActivation = undefined;
    const activation = createActivation(chrome.deps);

    detach(activation.toggle(1), '只看第一個 await 之前做了什麼，不等它做完');

    expect(chrome.calls.openedPanels).toEqual([1]);
  });

  it('SW 剛醒來、讀到設定是關的：打開後馬上關掉，仍留著讓 Chrome 的項目能打開', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.settings.panelOnActivation = undefined;
    chrome.settings.stored = false;
    const activation = createActivation(chrome.deps);

    await activation.toggle(1);
    await settle();

    expect(chrome.calls.openedPanels).toEqual([1]);
    expect(chrome.calls.closedPanels).toEqual([1]);
    expect(chrome.calls.disabledPanels).toEqual([]);
    expect(await activation.isActive(1)).toBe(true);
  });

  it('SW 剛醒來、讀到設定是開的：不關', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.settings.panelOnActivation = undefined;
    chrome.settings.stored = true;
    const activation = createActivation(chrome.deps);

    await activation.toggle(1);
    await settle();

    expect(chrome.calls.closedPanels).toEqual([]);
  });

  it('知道已啟動、側邊欄開著的 tab 再點一下：不先打開側邊欄', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);

    await activation.toggle(1);

    expect(chrome.calls.openedPanels).toEqual([1]);
  });
});

describe('已啟動時點圖示：側邊欄關著就打開，開著才停止（ADR 0003）', () => {
  it('讀者按 × 關掉側邊欄後再點圖示：同步打開側邊欄，翻譯繼續', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);
    chrome.panels.open = { 1: false };

    const clicked = activation.toggle(1);
    expect(chrome.calls.openedPanels).toEqual([1, 1]);
    await clicked;

    expect(await activation.isActive(1)).toBe(true);
    expect(chrome.calls.stopped).toEqual([]);
    expect(chrome.calls.disabledPanels).toEqual([]);
  });

  it('側邊欄回來之後再點一下：停止並關掉側邊欄', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);
    chrome.panels.open = { 1: false };
    await activation.toggle(1);

    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  it('Side Panel on Activation 關著：已啟動時點一下就停止，不打開側邊欄', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.settings.panelOnActivation = false;
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);

    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.openedPanels).toEqual([]);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  /** 已啟動的 tab 換一個新的 SW（記憶體全空、狀態還在 store 裡）。 */
  async function afterSwRestart(panelWasOpen: boolean) {
    const chrome = fakeChrome({ 1: EPISODE });
    await createActivation(chrome.deps).toggle(1);
    chrome.panels.open = undefined;
    chrome.panels.stored = { 1: panelWasOpen };
    chrome.settings.panelOnActivation = undefined;
    chrome.calls.openedPanels.length = 0;
    return { chrome, activation: createActivation(chrome.deps) };
  }

  it('SW 剛醒來、點之前側邊欄關著：同步打開，翻譯繼續', async () => {
    const { chrome, activation } = await afterSwRestart(false);

    const clicked = activation.toggle(1);
    expect(chrome.calls.openedPanels).toEqual([1]);
    await clicked;

    expect(await activation.isActive(1)).toBe(true);
    expect(chrome.calls.disabledPanels).toEqual([]);
  });

  it('SW 剛醒來、點之前側邊欄開著：先打開（不知道），讀到之後停止並關掉', async () => {
    const { chrome, activation } = await afterSwRestart(true);

    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  it('SW 剛醒來、讀到設定是關的：照設定關著的讀者處理，點一下就停止', async () => {
    const { chrome, activation } = await afterSwRestart(false);
    chrome.settings.stored = false;

    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  it('啟動當下卡住（例如沒登入）：照常啟動，同時打開 onboarding 並帶入能解決問題的那一步', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.settings.blocked = 'consent';
    const activation = createActivation(chrome.deps);

    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(true);
    expect(chrome.calls.onboardings).toEqual([[1, 'consent']]);
  });

  it('能翻譯就不開 onboarding；停止也不開', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);
    chrome.settings.blocked = 'ownKey';

    await activation.toggle(1);

    expect(chrome.calls.onboardings).toEqual([]);
  });

  it('e2e 測試入口不開 onboarding（只有點圖示的當下才算）', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.settings.blocked = 'consent';
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(chrome.calls.onboardings).toEqual([]);
  });

  it('stop()（e2e／debug 的 test:stop）不關側邊欄', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);

    await activation.stop(1);

    expect(chrome.calls.closedPanels).toEqual([]);
    expect(chrome.calls.disabledPanels).toEqual([]);
  });

  it('換到別的網站（翻譯因此停止）：這個分頁的側邊欄設回 disabled，Chrome 的項目跟著消失', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);

    await activation.handleTabUpdated(1, { url: 'https://other.example/', status: 'loading' });

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  it('注入失敗（例如 chrome:// 頁面）：側邊欄設回 disabled', async () => {
    const chrome = fakeChrome({ 1: 'chrome://settings/' });
    chrome.failInjectionFor.add(1);
    const activation = createActivation(chrome.deps);

    await activation.toggle(1);

    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  it('決定 Series 失敗（不算啟動）：側邊欄也設回 disabled', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.deps.seriesForUrl = () => Promise.reject(new Error('IndexedDB failed'));
    const activation = createActivation(chrome.deps);

    await activation.toggle(1);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });

  it('重新整理後注入失敗（activeTab 失效）：側邊欄也設回 disabled', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);
    chrome.failInjectionFor.add(1);

    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.calls.disabledPanels).toEqual([1]);
  });
});

describe('side panel 的「停止」', () => {
  it('停止翻譯、移除覆蓋層，並關掉側邊欄', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.toggle(1);

    await activation.stopFromPanel(1);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.stopped).toEqual([1]);
    expect(chrome.calls.disabledPanels).toEqual([1]);
  });
});

describe('stop', () => {
  it('停止後通知 content script 清理，之後重新整理不再注入', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.stop(1);
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.stopped).toEqual([1]);
    expect(chrome.calls.injected).toEqual([1]);
    expect(chrome.statusEvents.at(-1)).toEqual([1, false]);
  });
});

describe('stopSeries（刪除作品，#214）', () => {
  it('停用所有顯示這部作品的 tab（不只是目前這個），其他作品的 tab 不動；回傳停用了哪些 tab', async () => {
    const OTHER = 'https://manga.example/episode/999';
    const chrome = fakeChrome({ 1: EPISODE, 2: EPISODE, 3: OTHER });
    chrome.patterns.set(EPISODE, 'doomed');
    chrome.patterns.set(OTHER, 'kept');
    const activation = createActivation(chrome.deps);
    for (const tabId of [1, 2, 3]) await activation.activate(tabId);

    expect(await activation.stopSeries('doomed')).toEqual([1, 2]);

    expect(await activation.isActive(1)).toBe(false);
    expect(await activation.isActive(2)).toBe(false);
    expect(await activation.isActive(3)).toBe(true);
    expect(chrome.calls.stopped).toEqual([1, 2]);
    // 側邊欄留著，顯示「這部作品已刪除」
    expect(chrome.calls.closedPanels).toEqual([]);
  });
});

describe('tab 生命週期', () => {
  it('同 origin 重新整理載入完成後自動重新注入', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.handleTabUpdated(1, { status: 'loading', url: EPISODE });
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.calls.injected).toEqual([1, 1]);
    expect(await activation.isActive(1)).toBe(true);
  });

  it('同 origin 換到另一頁仍維持啟動並重新注入', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    chrome.urls[1] = 'https://manga.example/episode/456';
    await activation.handleTabUpdated(1, { status: 'loading', url: chrome.urls[1] });
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.calls.injected).toEqual([1, 1]);
  });

  it('換 origin 就停止，之後載入完成也不注入', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    chrome.urls[1] = 'https://example.com/';
    await activation.handleTabUpdated(1, { status: 'loading', url: chrome.urls[1] });
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.injected).toEqual([1]);
    expect(chrome.statusEvents).toEqual([
      [1, true],
      [1, false],
    ]);
  });

  it('換 origin 的事件還沒處理完，載入完成的事件就到了，也不注入', async () => {
    // Chrome 不等上一個 listener 的 promise，兩個 onUpdated 事件會同時在處理
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    chrome.urls[1] = 'https://example.com/';
    const urlChanged = activation.handleTabUpdated(1, { status: 'loading', url: chrome.urls[1] });
    const loaded = activation.handleTabUpdated(1, { status: 'complete' });
    await Promise.all([urlChanged, loaded]);

    expect(await activation.isActive(1)).toBe(false);
    expect(chrome.calls.injected).toEqual([1]);
  });

  it('沒啟動的 tab 載入完成不注入', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.calls.injected).toEqual([]);
  });

  it('重新注入失敗（例如 activeTab 授權已失效）就停止', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    chrome.failInjectionFor.add(1);
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(await activation.isActive(1)).toBe(false);
  });

  it('啟動中重新整理：重新注入之後要求掃描一次（#424）', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);
    const injectedWhenScanned: number[] = [];
    chrome.deps.onReinjected = () => void injectedWhenScanned.push(chrome.calls.injected.length);

    await activation.handleTabUpdated(1, { status: 'loading', url: EPISODE });
    expect(injectedWhenScanned).toEqual([]);
    await activation.handleTabUpdated(1, { status: 'complete' });

    // 啟動時注入一次、載入完成再一次：掃描時新的 content script 已經在了
    expect(injectedWhenScanned).toEqual([2]);
  });

  it('網址變了但文件沒換（pushState、replaceState）：不掃描，翻頁由 content script 的訊號觸發', async () => {
    // Chrome 這時也送 loading 與 complete（Chromium 159 實測）
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);
    chrome.sameDocumentFor.add(1);

    await activation.handleTabUpdated(1, { status: 'loading', url: `${EPISODE}?page=2` });
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.reinjected).toEqual([]);
    expect(await activation.isActive(1)).toBe(true);
  });

  it('停止之後重新整理：不掃描', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);
    await activation.stop(1);

    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.reinjected).toEqual([]);
  });

  it('換到別的網站、或重新注入失敗：停止，不掃描', async () => {
    const chrome = fakeChrome({ 1: EPISODE, 2: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);
    await activation.activate(2);

    await activation.handleTabUpdated(1, { status: 'loading', url: 'https://example.com/' });
    await activation.handleTabUpdated(1, { status: 'complete' });
    chrome.failInjectionFor.add(2);
    await activation.handleTabUpdated(2, { status: 'complete' });

    expect(chrome.reinjected).toEqual([]);
  });

  it('重新注入的期間按了停止：不掃描，剛注入的 content script 也收掉', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);
    chrome.deps.injectContentScript = async () => {
      await activation.stop(1);
      chrome.calls.stopped.length = 0;
      return true;
    };

    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.reinjected).toEqual([]);
    expect(chrome.calls.stopped).toEqual([1]);
  });

  it('關掉 tab 就清掉狀態', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.handleTabRemoved(1);

    expect(await activation.isActive(1)).toBe(false);
  });
});

describe('Series', () => {
  it('啟動時沒有預選到 Series，就用這個網址建一個 Provisional Series 給這個 tab', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(chrome.createdSeries).toEqual([EPISODE]);
    expect(await activation.getSeriesId(1)).toBe('provisional-1');
  });

  it('每次這樣的啟動各一個：停止後再啟動是新的 Provisional Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE, 2: EPISODE });
    const activation = createActivation(chrome.deps);

    await activation.activate(1);
    await activation.activate(2);
    await activation.stop(1);
    await activation.activate(1);

    expect(await activation.getSeriesId(1)).toBe('provisional-3');
    expect(await activation.getSeriesId(2)).toBe('provisional-2');
  });

  it('已啟動的 tab 重新整理、再點一次圖示，沿用同一個 Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);

    await activation.activate(1);
    await activation.handleTabUpdated(1, { status: 'complete' });
    await activation.activate(1);

    expect(chrome.createdSeries).toHaveLength(1);
    expect(await activation.getSeriesId(1)).toBe('provisional-1');
  });

  it('網址模式預選到 Series 時用它，不建 Provisional Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.patterns.set(EPISODE, 'series-a');
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(chrome.createdSeries).toEqual([]);
    expect(await activation.getSeriesId(1)).toBe('series-a');
  });

  it('切換 Series 後這個 tab 改用新的 Series ID', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.setSeriesId(1, 'series-b');

    expect(await activation.getSeriesId(1)).toBe('series-b');
    expect(await activation.isActive(1)).toBe(true);
  });

  it('沒啟動的 tab 不能切換 Series', async () => {
    const activation = createActivation(fakeChrome({ 1: EPISODE }).deps);

    await activation.setSeriesId(1, 'series-b');

    expect(await activation.isActive(1)).toBe(false);
  });

  it('沒啟動的 tab 沒有 Series', async () => {
    const activation = createActivation(fakeChrome({ 1: EPISODE }).deps);

    expect(await activation.getSeriesId(1)).toBeUndefined();
  });
});

describe('同分頁換作品（#145）', () => {
  const OTHER_WORK = 'https://manga.example/title/999/episode/1';
  const NEXT_EPISODE = 'https://manga.example/episode/124';

  it('導航到記住了另一部 Series 的網址：換成那部 Series，並通知', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.patterns.set(EPISODE, 'series-a');
    chrome.patterns.set(OTHER_WORK, 'series-b');
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.handleTabUpdated(1, { status: 'loading', url: OTHER_WORK });

    expect(await activation.getSeriesId(1)).toBe('series-b');
    expect(chrome.seriesChanges).toEqual([[1, 'series-b']]);
  });

  it('導航到沒記住的網址（例如同作品的下一話）：沿用目前的 Series，不建 Provisional Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.patterns.set(EPISODE, 'series-a');
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.handleTabUpdated(1, { status: 'loading', url: NEXT_EPISODE });
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(await activation.getSeriesId(1)).toBe('series-a');
    expect(chrome.createdSeries).toEqual([]);
    expect(chrome.seriesChanges).toEqual([]);
  });

  it('導航到記住了同一部 Series 的網址：不算換作品，不通知', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.patterns.set(EPISODE, 'series-a');
    chrome.patterns.set(NEXT_EPISODE, 'series-a');
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.handleTabUpdated(1, { status: 'loading', url: NEXT_EPISODE });

    expect(await activation.getSeriesId(1)).toBe('series-a');
    expect(chrome.seriesChanges).toEqual([]);
  });

  it('沒啟動的 tab 導航不查網址模式', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.patterns.set(OTHER_WORK, 'series-b');
    const activation = createActivation(chrome.deps);

    await activation.handleTabUpdated(1, { status: 'loading', url: OTHER_WORK });

    expect(await activation.getSeriesId(1)).toBeUndefined();
    expect(chrome.seriesChanges).toEqual([]);
  });

  it('換 origin 就停止，不換 Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.patterns.set('https://example.com/', 'series-b');
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.handleTabUpdated(1, { status: 'loading', url: 'https://example.com/' });

    expect(chrome.seriesChanges).toEqual([]);
  });
});

describe('依頁面標題自動歸類（#186）', () => {
  const NEXT_EPISODE = 'https://manga.example/episode/124';

  it('啟動時不等猜原名：先開始擷取，Series 等猜完才決定', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const release = chrome.holdGuesses();
    const activation = createActivation(chrome.deps);

    const activating = activation.activate(1);
    await settle();

    // 已經通知啟動（SW 收到就開始擷取、OCR），猜測還沒回來
    expect(chrome.statusEvents).toEqual([[1, true]]);
    expect(await activation.isActive(1)).toBe(true);
    expect(activation.isSeriesPending(1)).toBe(true);
    const seriesId = activation.getSeriesId(1);
    release();
    await activating;

    expect(await seriesId).toBe('title:範例作品');
    expect(activation.isSeriesPending(1)).toBe(false);
    // side panel 可能在猜完之前就讀過一次，決定後要叫它重讀
    expect(chrome.assigned).toEqual([1]);
  });

  it('猜完、狀態還在寫入時來問的，也拿得到這次的 Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const set = chrome.deps.store.set;
    // 像 IndexedDB 一樣，寫入要過一會兒才完成
    chrome.deps.store.set = (tabId, state) => new Promise((r) => setTimeout(r, 20)).then(() => set(tabId, state));
    const release = chrome.holdGuesses();
    const activation = createActivation(chrome.deps);
    const activating = activation.activate(1);
    await settle();

    const seriesId = activation.getSeriesId(1);
    release();

    expect(await seriesId).toBe('title:範例作品');
    await activating;
  });

  it('網址模式命中時不猜原名', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    chrome.patterns.set(EPISODE, 'series-a');
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(await activation.getSeriesId(1)).toBe('series-a');
    expect(chrome.guesses).toEqual([]);
  });

  it('猜原名期間按停止：猜完也不算啟動', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const release = chrome.holdGuesses();
    const activation = createActivation(chrome.deps);
    const activating = activation.activate(1);
    await settle();

    await activation.stop(1);
    release();
    await activating;

    expect(await activation.isActive(1)).toBe(false);
    expect(await activation.getSeriesId(1)).toBeUndefined();
  });

  it('同分頁換網址、標題跟上次一樣：不再猜，沿用目前的 Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    await activation.handleTabUpdated(1, { status: 'loading', url: NEXT_EPISODE });
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(chrome.guesses).toEqual(['範例作品']);
    expect(await activation.getSeriesId(1)).toBe('title:範例作品');
  });

  it('同分頁換網址、標題不同：載入完成後重猜；猜到另一部就換過去，Series 決定之前翻譯先等', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    chrome.titles[1] = '別的作品';
    await activation.handleTabUpdated(1, { status: 'loading', url: NEXT_EPISODE });
    expect(activation.isSeriesPending(1)).toBe(true);
    const seriesId = activation.getSeriesId(1);
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(await seriesId).toBe('title:別的作品');
    expect(chrome.guesses).toEqual(['範例作品', '別的作品']);
    // 新頁面是等 Series 決定後才擷取、翻譯的，不必忘掉重來；只通知 side panel
    expect(chrome.seriesChanges).toEqual([]);
    expect(chrome.assigned).toContain(1);
  });

  it('同分頁換網址、猜不出來：沿用目前的 Series', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    chrome.titles[1] = '';
    await activation.handleTabUpdated(1, { status: 'loading', url: NEXT_EPISODE });
    await activation.handleTabUpdated(1, { status: 'complete' });

    expect(await activation.getSeriesId(1)).toBe('title:範例作品');
  });

  it('不重新載入的換網址（SPA）：馬上重猜', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const activation = createActivation(chrome.deps);
    await activation.activate(1);

    chrome.titles[1] = '別的作品';
    await activation.handleTabUpdated(1, { url: NEXT_EPISODE });

    expect(await activation.getSeriesId(1)).toBe('title:別的作品');
  });

  it('記下這次歸類的理由與猜到的原名（side panel 顯示「為什麼歸到這部」、讀者選別部時記原名）', async () => {
    const chrome = fakeChrome({ 1: EPISODE });
    chrome.titles[1] = '範例作品';
    const activation = createActivation(chrome.deps);

    await activation.activate(1);

    expect(await activation.getTab(1)).toMatchObject({ seriesId: 'title:範例作品', by: 'created', originalTitle: '範例作品' });
  });
});
