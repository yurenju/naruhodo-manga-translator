/**
 * 不裝外掛的瀏覽器測試（ADR 0021）：把真的 content.js（dist/e2e）放進仿真網站，配一個假的 `chrome` 物件。
 *
 * 假的 `chrome` 只傳訊息和存設定：runtime 的訊息與 storage.local。沒有權限、截圖、背景程式或側邊欄；測試扮演 SW，
 * 自己送 `content:…` 訊息、讀 content script 送出來的。content script 用到其他 API 時記下來、當場丟錯，測試結束時一定失敗。
 *
 * 跟真的外掛不同：content script 跑在網頁自己的 world（不是 isolated world）。
 */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { test as base, type Page } from '@playwright/test';
import type { Message, PageCandidate, PageCandidatesResponse } from '../../src/shared/messages.ts';
import type { PageText, RatioRect } from '../../src/shared/page-text.ts';
import { startMockSite, type MockSite } from '../mock-site/server.ts';

const CONTENT_SCRIPT = fileURLToPath(new URL('../../dist/e2e/content.js', import.meta.url));

declare global {
  interface Window {
    __fakeChrome: {
      /** content script 送出來的訊息，依序。 */
      sent: Message[];
      /** 用到假的 `chrome` 沒有的 API（例如 chrome.tabs）。 */
      unsupported: string[];
      /** 扮演 SW 送訊息給 content script。 */
      send(message: Message): Promise<unknown>;
    };
  }
}

/** 在網頁裡建假的 `chrome`；content.js 之前執行。 */
function installFakeChrome(initialStorage: Record<string, unknown>): void {
  const event = <F extends (...args: never[]) => unknown>() => {
    const listeners = new Set<F>();
    return { listeners, api: { addListener: (f: F) => void listeners.add(f), removeListener: (f: F) => void listeners.delete(f) } };
  };
  const unsupported: string[] = [];
  /** 沒列在 api 裡的名字：記下來並丟錯，content script 自己接住錯誤也逃不掉。 */
  const strict = <T extends object>(path: string, api: T): T =>
    new Proxy(api, {
      get(target, key, receiver) {
        if (typeof key === 'string' && !(key in target)) {
          unsupported.push(`${path}.${key}`);
          throw new Error(`假的 chrome 沒有 ${path}.${key}`);
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });

  const sent: Message[] = [];
  const onMessage = event<(message: Message, sender: unknown, sendResponse: (response: unknown) => void) => boolean>();
  const onConnect = event<(port: unknown) => void>();
  const onChanged = event<(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void>();
  const storage: Record<string, unknown> = { ...initialStorage };
  const setStorage = async (values: Record<string, unknown>) => {
    const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { oldValue: storage[key], newValue }]));
    Object.assign(storage, values);
    for (const listener of onChanged.listeners) listener(changes, 'local');
  };

  const chrome = strict('chrome', {
    runtime: strict('chrome.runtime', {
      id: 'fake-extension',
      onMessage: strict('chrome.runtime.onMessage', onMessage.api),
      onConnect: strict('chrome.runtime.onConnect', onConnect.api),
      sendMessage: async (message: Message) => void sent.push(structuredClone(message)),
    }),
    storage: strict('chrome.storage', {
      local: strict('chrome.storage.local', {
        get: async (key: unknown) => {
          // 真的還收陣列、物件、null；content script 沒用到，用了就要先補上，不能安靜地回傳空的
          if (typeof key !== 'string') {
            unsupported.push('chrome.storage.local.get（key 不是字串）');
            throw new Error('假的 chrome.storage.local.get 只收字串 key');
          }
          return key in storage ? { [key]: storage[key] } : {};
        },
        set: setStorage,
      }),
      onChanged: strict('chrome.storage.onChanged', onChanged.api),
    }),
  });
  Object.defineProperty(globalThis, 'chrome', { value: chrome, configurable: true });
  window.__fakeChrome = {
    sent,
    unsupported,
    // 跟真的一樣：listener 回傳 true 就等它之後回應，不然同步沒回應就是 undefined
    send: (message) =>
      new Promise((resolve) => {
        let waits = false;
        for (const listener of onMessage.listeners) waits = listener(message, {}, resolve) || waits;
        if (!waits) resolve(undefined);
      }),
  };
}

/** 一個 Page 要蓋上的譯文：Page 在 anchor 裡的範圍與內容。 */
export interface PageOverlay {
  sub: RatioRect;
  text: PageText;
}

/** 放好 content script 的網頁，以及扮演 SW 的那一端。 */
export class ContentTab {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  send<T = undefined>(message: Message): Promise<T> {
    return this.page.evaluate((m) => window.__fakeChrome.send(m), message) as Promise<T>;
  }

  /** content script 送出來的某一種訊息。 */
  async sent<T extends Message['type']>(type: T): Promise<Extract<Message, { type: T }>[]> {
    const all = await this.page.evaluate(() => window.__fakeChrome.sent);
    return all.filter((m): m is Extract<Message, { type: T }> => m.type === type);
  }

  /** 量畫面上的 Page 候選；蓋譯文之前一定要量過，content script 才找得到 anchor。 */
  async candidates(): Promise<PageCandidate[]> {
    return (await this.send<PageCandidatesResponse>({ type: 'content:findPageCandidates' })).candidates;
  }

  /** 把譯文蓋到 anchor 上（同一個 anchor 上的每個 Page 各一次），等 content script 說畫好了。 */
  async cover(anchorId: string, pages: PageOverlay[]): Promise<void> {
    for (const [i, { sub, text }] of pages.entries()) {
      const before = (await this.sent('content:overlayShown')).length;
      await this.send({ type: 'content:showOverlay', anchorId, pageHash: pageHashOf(anchorId, i), subRect: sub, text });
      await expect.poll(async () => (await this.sent('content:overlayShown')).length).toBeGreaterThan(before);
    }
  }

  /** 像 SW 截圖那樣：準備、截圖、還原。回傳截圖（data URL）與 content script 的回應。 */
  async capture(hideOverlay = true): Promise<{ screenshot: string; painted: boolean; stable: boolean }> {
    const { painted } = await this.send<{ painted: boolean }>({ type: 'content:prepareCapture', hideOverlay, mark: 0 });
    const screenshot = await screenshotUrl(this.page);
    const { stable } = await this.send<{ stable: boolean }>({ type: 'content:finishCapture' });
    return { screenshot, painted, stable };
  }

  /** 拿走到目前為止用到的、假的 `chrome` 沒有的 API；拿走的不再讓測試失敗。 */
  takeUnsupported(): Promise<string[]> {
    return this.page.evaluate(() => window.__fakeChrome.unsupported.splice(0));
  }
}

/**
 * cover() 給 anchor 上第 i 個 Page 的身分。格式跟真的一樣是 256 bit 的 hex：content script 用漢明距離認同一頁，
 * 隨機的兩個約差 128，不會認成同一頁。
 */
export const pageHashOf = (anchorId: string, i = 0) => createHash('sha256').update(`${anchorId}-${i}`).digest('hex');

export const screenshotUrl = async (page: Page): Promise<string> => `data:image/png;base64,${(await page.screenshot()).toString('base64')}`;

export interface OpenOptions {
  /** chrome.storage.local 一開始的內容。 */
  storage?: Record<string, unknown>;
  /** 網站準備好之後、放進 content script 之前（改網站的 DOM、換掉 speechSynthesis）。 */
  before?: (page: Page) => Promise<unknown>;
}

export const test = base.extend<{ openTab: (url: string, options?: OpenOptions) => Promise<ContentTab> }, { mockSite: MockSite }>({
  // 測試之間不共用外掛狀態（每題自己的 context），仿真網站沒有狀態，整個 worker 共用一個
  mockSite: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright 的 fixture 第一個參數一定要寫成解構
    async ({}, use) => {
      const site = await startMockSite();
      await use(site);
      await site.close();
    },
    { scope: 'worker' },
  ],
  openTab: async ({ context }, use) => {
    const tabs: ContentTab[] = [];
    const errors: string[] = [];
    context.on('weberror', (e) => void errors.push(String(e.error())));
    await use(async (url, { storage = {}, before } = {}) => {
      const page = await context.newPage();
      await page.goto(url);
      await page.locator('body[data-ready="true"]').waitFor();
      await before?.(page);
      await page.evaluate(installFakeChrome, storage);
      await page.addScriptTag({ path: CONTENT_SCRIPT });
      const tab = new ContentTab(page);
      tabs.push(tab);
      return tab;
    });
    for (const tab of tabs) expect(await tab.takeUnsupported(), 'content script 用到假的 chrome 沒有的 API').toEqual([]);
    expect(errors, '頁面上沒接住的錯誤').toEqual([]);
  },
});

export const expect = test.expect;
