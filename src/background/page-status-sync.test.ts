import { describe, expect, it } from 'vitest';
import type { ActionBadge, StatusPanel } from '../shared/page-status.ts';
import type { ModelStatus, PageView } from '../shared/messages.ts';
import { createPageStatusSync } from './page-status-sync.ts';

const analyzing = (anchorId: string, pageHash: string): PageView => ({
  anchorId,
  pageHash,
  rect: { x: 0, y: 0, width: 100, height: 140 },
  thumbnail: '',
  transcript: { state: 'analyzing' },
});

const done = (page: PageView): PageView => ({ ...page, transcript: { state: 'done', text: { balloons: [], looseText: [] }, translated: true } });

const fromCache = (page: PageView): PageView => ({
  ...page,
  transcript: {
    state: 'done',
    text: { balloons: [], looseText: [] },
    translated: true,
    translation: { source: 'cache', model: 'm', latencyMs: 1, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 } },
  },
});

function setup({ hosted = true, active = [] as number[], reminders = 0 } = {}) {
  let remindersLeft = reminders;
  const sent: [number, StatusPanel | undefined][] = [];
  const badges: [number, ActionBadge | undefined][] = [];
  const strips: [number, boolean][] = [];
  const sync = createPageStatusSync({
    send: (tabId, panel) => void sent.push([tabId, panel]),
    setBadge: (tabId, badge) => void badges.push([tabId, badge]),
    accessProblem: async () => undefined,
    stripBilled: async () => hosted,
    claimReminder: async () => remindersLeft-- > 0,
    usesOwnKey: async () => !hosted,
    setStrip: (tabId, strip) => void strips.push([tabId, strip]),
    isActive: async (tabId) => active.includes(tabId),
  });
  return { sync, sent, badges, strips };
}

/** 送出的面板裡每一列的狀態文字。 */
const rowTexts = (panel: StatusPanel | undefined) => panel?.rows.map(({ state }) => (state.kind === 'working' ? state.text : state.kind));

describe('內建翻譯即將停止的提醒（#412）', () => {
  const reminded = (sent: [number, StatusPanel | undefined][]) => sent.map(([tabId, panel]) => [tabId, panel?.header.kind, panel?.reminder !== undefined]);

  it('這一批翻好時拿到今天那一次：跟著摘要送出，同一批重送時還在；下一批、別的分頁都不再有', async () => {
    const { sync, sent } = setup({ reminders: 1 });
    await sync.activated(1);
    await sync.pagesUpdated(1, [analyzing('a1', 'h1')]);
    await sync.pagesUpdated(1, [done(analyzing('a1', 'h1'))]);
    await sync.quotaChanged(true);
    await sync.pagesUpdated(1, [analyzing('a1', 'h2')]);
    await sync.pagesUpdated(1, [done(analyzing('a1', 'h2'))]);
    await sync.activated(2);
    await sync.pagesUpdated(2, [analyzing('b1', 'h3')]);
    await sync.pagesUpdated(2, [done(analyzing('b1', 'h3'))]);

    expect(reminded(sent)).toEqual([
      [1, undefined, false],
      [1, 'working', false],
      [1, 'settled', true],
      [1, 'working', false],
      [1, 'settled', false],
      [2, undefined, false],
      [2, 'working', false],
      [2, 'settled', false],
    ]);
  });
});

describe('全站狀態送到 content script 與圖示 badge', () => {
  it('有頁在忙送出面板、badge 是 …；翻完換成完成摘要、badge 回到小點', async () => {
    const { sync, sent, badges } = setup();
    const page = analyzing('a1', 'h1');
    await sync.activated(1);

    await sync.pagesUpdated(1, [page]);
    await sync.pagesUpdated(1, [done(page)]);

    expect(sent.map(([tabId, panel]) => [tabId, panel?.header.text])).toEqual([
      [1, undefined],
      [1, '1 頁處理中'],
      [1, '1 頁翻譯完成'],
    ]);
    expect(badges).toEqual([
      [1, 'on'],
      [1, 'busy'],
      [1, 'on'],
    ]);
  });

  it('排隊中 → 本機流水線開始是「辨識文字…」→ 送去 LLM 是「翻譯中…」；內容沒變就不重送', async () => {
    const { sync, sent } = setup();
    const page = analyzing('a1', 'h1');
    await sync.activated(1);
    await sync.pagesUpdated(1, [page]);
    sent.length = 0;

    await sync.jobEvent({ tabId: 1, event: 'start', pageHash: 'h1', job: 1 });
    await sync.jobEvent({ tabId: 1, event: 'llm', pageHash: 'h1', job: 1 });
    await sync.pagesUpdated(1, [page]);

    expect(sent.map(([, panel]) => rowTexts(panel))).toEqual([['辨識文字…'], ['翻譯中…']]);
  });

  it('本機段辨識完、還在等翻譯（LLM 段排隊）：回到排隊中，不再寫辨識文字', async () => {
    const { sync, sent } = setup();
    const page = analyzing('a1', 'h1');
    await sync.activated(1);
    await sync.pagesUpdated(1, [page]);
    await sync.jobEvent({ tabId: 1, event: 'start', pageHash: 'h1', job: 1 });

    await sync.jobEvent({ tabId: 1, event: 'analyzed', pageHash: 'h1', job: 1 });

    expect(rowTexts(sent.at(-1)?.[1])).toEqual(['queued']);
  });

  it('長 Page 的兩截重疊：前一截翻完時，下一截照樣是辨識文字…', async () => {
    const { sync, sent } = setup();
    const page = analyzing('a1', 'h1');
    await sync.activated(1);
    await sync.pagesUpdated(1, [page]);
    await sync.jobEvent({ tabId: 1, event: 'start', pageHash: 'h1', job: 1 });
    await sync.jobEvent({ tabId: 1, event: 'analyzed', pageHash: 'h1', job: 1 });
    await sync.jobEvent({ tabId: 1, event: 'llm', pageHash: 'h1', job: 1 });
    await sync.jobEvent({ tabId: 1, event: 'start', pageHash: 'h1', job: 2 });

    await sync.jobEvent({ tabId: 1, event: 'done', pageHash: 'h1', job: 1 });

    expect(rowTexts(sent.at(-1)?.[1])).toEqual(['辨識文字…']);
  });

  it('模型下載進度：每個有 Page 在等的 tab 都更新', async () => {
    const { sync, sent } = setup();
    await Promise.all([sync.activated(1), sync.activated(2)]);
    await sync.pagesUpdated(1, [analyzing('a1', 'h1')]);
    await sync.pagesUpdated(2, [done(analyzing('a1', 'h2'))]);
    const downloading: ModelStatus = { state: 'downloading', loaded: 1, total: 2 };

    await sync.modelStatus(downloading);

    expect(sent.at(-1)?.[1]?.header).toEqual({ kind: 'working', text: '下載文字辨識模型 50%', progress: 0.5 });
    expect(sent.filter(([tabId]) => tabId === 2)).toHaveLength(1);
  });

  it('停止：拿掉 badge；重新整理後（content script 是新的）同樣的狀態也照樣重送，本機流水線的進度也重來', async () => {
    const { sync, sent, badges } = setup();
    const page = analyzing('a1', 'h1');
    await sync.activated(1);
    await sync.pagesUpdated(1, [page]);
    await sync.jobEvent({ tabId: 1, event: 'start', pageHash: 'h1', job: 1 });
    sent.length = 0;

    sync.reset(1);
    await sync.pagesUpdated(1, [page]);
    sync.clear(1);
    await sync.pagesUpdated(1, []);

    expect(sent.map(([tabId, panel]) => [tabId, rowTexts(panel)])).toEqual([[1, ['queued']]]);
    expect(badges.at(-1)).toEqual([1, undefined]);
  });
});

describe('這一批處理完的摘要', () => {
  const left = analyzing('a1', 'left');
  const right = analyzing('a2', 'right');

  it('跨頁兩頁都命中快取：排隊中之後是「2 頁套用快取（沒扣額度）」；之後內容沒變就不重送', async () => {
    const { sync, sent } = setup();
    await sync.activated(1);
    await sync.pagesUpdated(1, [left, right]);
    await sync.pagesUpdated(1, [fromCache(left), fromCache(right)]);
    await sync.modelStatus({ state: 'idle' });

    expect(sent.map(([, panel]) => panel?.header.text)).toEqual([undefined, '2 頁處理中', '2 頁套用快取（沒扣額度）']);
  });

  it('自備金鑰：「2 頁套用快取」', async () => {
    const { sync, sent } = setup({ hosted: false });
    await sync.activated(1);
    await sync.pagesUpdated(1, [left, right]);
    await sync.pagesUpdated(1, [fromCache(left), fromCache(right)]);

    expect(sent.at(-1)?.[1]?.header.text).toBe('2 頁套用快取');
  });

  it('下一批只算新的頁：上一批翻好的不再算進去', async () => {
    const { sync, sent } = setup();
    await sync.activated(1);
    await sync.pagesUpdated(1, [left]);
    await sync.pagesUpdated(1, [done(left)]);

    await sync.pagesUpdated(1, [done(left), right]);
    await sync.pagesUpdated(1, [done(left), fromCache(right)]);

    expect(sent.at(-1)?.[1]?.header.text).toBe('1 頁套用快取（沒扣額度）');
    expect(sent.at(-1)?.[1]?.rows.map(({ pageHash }) => pageHash)).toEqual(['right']);
  });

  it('摘要出過、翻到別頁又翻回來：不再出同一批的摘要', async () => {
    const { sync, sent } = setup();
    const other = done(analyzing('a3', 'other'));
    await sync.activated(1);
    await sync.pagesUpdated(1, [left]);
    await sync.pagesUpdated(1, [done(left)]);
    sent.length = 0;

    await sync.pagesUpdated(1, [other]);
    await sync.pagesUpdated(1, [done(left)]);

    expect(sent).toEqual([[1, undefined]]);
  });

  it('重新整理：上一批不算，翻好的頁不再出摘要', async () => {
    const { sync, sent } = setup();
    await sync.activated(1);
    await sync.pagesUpdated(1, [left]);
    sync.reset(1);
    sent.length = 0;

    await sync.pagesUpdated(1, [done(left)]);

    expect(sent).toEqual([[1, undefined]]);
  });
});

describe('SW 重新啟動（閒置被收掉、外掛重新載入）', () => {
  it('記憶體是空的：已啟動的 tab 一有更新就接著送面板與 badge', async () => {
    const { sync, sent, badges } = setup({ active: [1] });

    await sync.jobEvent({ tabId: 1, event: 'start', pageHash: 'h1', job: 1 });
    await sync.pagesUpdated(1, [analyzing('a1', 'h1')]);

    expect(rowTexts(sent.at(-1)?.[1])).toEqual(['辨識文字…']);
    expect(badges.at(-1)).toEqual([1, 'busy']);
  });

  it('沒啟動的 tab（停止後 transcriber 再 publish 一次空的）：不送', async () => {
    const { sync, sent, badges } = setup({ active: [] });

    await sync.pagesUpdated(1, []);

    expect(sent).toEqual([]);
    expect(badges).toEqual([]);
  });
});

describe('額度快用完（#237）', () => {
  it('所有已啟動的 tab 都換成橘點，之後才啟動的也是；沒啟動的不動', async () => {
    const { sync, badges } = setup();
    await Promise.all([sync.activated(1), sync.activated(2)]);
    badges.length = 0;

    await sync.quotaChanged(true);
    await sync.activated(3);
    await sync.quotaChanged(true);

    expect(badges).toEqual([
      [1, 'lowQuota'],
      [2, 'lowQuota'],
      [3, 'lowQuota'],
    ]);
  });

  it('額度又夠了（訂閱、重置）：回到綠點', async () => {
    const { sync, badges } = setup();
    await sync.activated(1);
    await sync.quotaChanged(true);

    await sync.quotaChanged(false);

    expect(badges.at(-1)).toEqual([1, 'on']);
  });

  it('正在讀 Strip、用內建翻譯：badge 換成「條」，hover 提示多一行；快用完是橘色底的「條」；停止時拿掉提示（#282）', async () => {
    const { sync, badges, strips } = setup();
    const page = done(analyzing('a1', 'h1'));
    await sync.activated(1);

    await sync.pagesUpdated(1, [page], true);
    await sync.quotaChanged(true);
    sync.clear(1);

    expect(badges).toEqual([
      [1, 'on'],
      [1, 'strip'],
      [1, 'stripLowQuota'],
      [1, undefined],
    ]);
    expect(strips).toEqual([
      [1, true],
      [1, false],
    ]);
  });

  it('自備金鑰讀 Strip：沒有頁數可計，badge 與 hover 提示照舊（#282）', async () => {
    const { sync, badges, strips } = setup({ hosted: false });
    await sync.activated(1);

    await sync.pagesUpdated(1, [done(analyzing('a1', 'h1'))], true);

    expect(badges).toEqual([[1, 'on']]);
    expect(strips).toEqual([]);
  });
});
