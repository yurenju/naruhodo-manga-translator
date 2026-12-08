import { describe, expect, it, vi } from 'vitest';
import { detach, err, ok } from '../shared/errors.ts';
import { sameLongPage } from '../shared/long-page.ts';
import type { AnalyzeRequest, LineBox, PageThumb, PageView } from '../shared/messages.ts';
import type { Capture } from './scan.ts';
import type { PageText, PageTranslation } from '../shared/page-text.ts';
import { editEntry, type NotesSuggestion, type SeriesNotes } from '../shared/series-notes.ts';
import type { NotesChanges, NotesEntry, NotesInput, TranslateInput, TranslateOutput, Translator, TranslatorFailure } from '../shared/translator.ts';
import { createClaudeTranslator } from '../offscreen/claude-translator.ts';
import { value } from '../testing/result.ts';
import { createTranscriber, type NotesStore, type PageCache, type TranscriberDeps } from './transcribe.ts';

const rect = { x: 0, y: 0, w: 1, h: 1 };

const pageText: PageText = {
  balloons: [
    {
      id: 'b1',
      order: 1,
      balloonBbox: rect,
      textBbox: rect,
      orientation: 'vertical',
      原文: '今日は',
      讀音: 'こんにちは',
      讀音來源: 'kuromoji',
      讀音分詞: [
        { 原文: '今日', 讀音: 'こんにち' },
        { 原文: 'は', 讀音: 'は' },
      ],
      羅馬拼音: 'konnichiwa',
      羅馬拼音分詞: [{ 原文: '今日は', 羅馬拼音: 'konnichiwa' }],
      譯文: '',
      unreadable: false,
    },
  ],
  looseText: [
    { id: 'l1', order: 2, bbox: rect, orientation: 'horizontal', 原文: 'ドン', 讀音: 'どん', 讀音來源: 'kuromoji', 讀音分詞: [{ 原文: 'ドン', 讀音: 'どん' }], 羅馬拼音: 'don', 羅馬拼音分詞: [{ 原文: 'ドン', 羅馬拼音: 'don' }], 譯文: '', unreadable: false },
  ],
};

/** 每個 anchor 預設一個互相距離 ≥ 128 bits 的 hash（同 hash＝同一個 Page，會去重）。 */
const HASHES: Record<string, string> = {
  a1: '0'.repeat(64),
  a2: 'f'.repeat(64),
  a3: '0f'.repeat(32),
  a4: 'f0'.repeat(32),
  a5: '00ff'.repeat(16),
};

const thumb = (anchorId: string, pageHash = HASHES[anchorId] ?? '0'.repeat(64)): PageThumb => ({
  anchorId,
  rect: { x: 0, y: 0, width: 10, height: 10 },
  thumbnail: `data:${anchorId}`,
  pageHash,
});
const capture: Capture = { screenshot: 'data:shot', frameMark: 0, viewport: { width: 100, height: 100 }, candidates: [], overlayShown: false };

/** 記憶體裡的快取；查詢只比對完全相同的 hash（門檻比對由 page-hash.test.ts 負責）。 */
function memoryCache(): PageCache & { saved: PageTranslation[] } {
  const saved: PageTranslation[] = [];
  return {
    saved,
    find: async (seriesId, pageHash) => saved.find((t) => t.seriesId === seriesId && !t.stripes && t.pageHash === pageHash),
    findLong: async (seriesId, stripes) => saved.find((t) => t.seriesId === seriesId && t.stripes && sameLongPage(t.stripes, stripes)),
    // 跟 IndexedDB 的 put 一樣：同一個 key 覆寫
    async save(translation) {
      const i = saved.findIndex((t) => t.seriesId === translation.seriesId && t.pageHash === translation.pageHash);
      saved.splice(i === -1 ? saved.length : i, i === -1 ? 0 : 1, structuredClone(translation));
    },
  };
}

/** 記憶體裡的 Series Notes。 */
function memoryNotes(initial: NotesEntry[] = []): NotesStore & { entries: NotesEntry[]; suggestions: NotesSuggestion[] } {
  const store = {
    entries: structuredClone(initial),
    suggestions: [] as NotesSuggestion[],
    list: async (seriesId: string) => structuredClone(store.entries.filter((e) => e.seriesId === seriesId)),
    load: async (seriesId: string) =>
      structuredClone({ entries: store.entries.filter((e) => e.seriesId === seriesId), suggestions: store.suggestions.filter((s) => s.seriesId === seriesId), excluded: [] }),
    async save(seriesId: string, notes: SeriesNotes) {
      store.entries = [...store.entries.filter((e) => e.seriesId !== seriesId), ...structuredClone(notes.entries)];
      store.suggestions = [...store.suggestions.filter((s) => s.seriesId !== seriesId), ...structuredClone(notes.suggestions)];
    },
  };
  return store;
}

function setup(overrides: Partial<TranscriberDeps> = {}) {
  const published: PageView[][] = [];
  const deps: TranscriberDeps = {
    analyze: vi.fn(async () => structuredClone(pageText)),
    getTranslator: () => undefined,
    getSeriesId: async () => 'series-1',
    getSeries: async (id) => ({ id, name: '未命名・manga.example・2026-10-31', provisional: true, createdAt: 0 }),
    cache: memoryCache(),
    notes: memoryNotes(),
    publish: (_tabId, pages) => published.push(structuredClone(pages)),
    ...overrides,
  };
  return { transcriber: createTranscriber(deps), published, deps };
}

const noChanges = (): NotesChanges => ({ added: [], filled: [], suggestions: [] });

/** ② 什麼都不改；猜不出作品（transcriber 不猜作品，只是 Translator 要有這個方法）。 */
const noNotes: Pick<Translator, 'proposeNotes' | 'guessSeries'> = {
  async proposeNotes() {
    return ok({ notes_changes: noChanges(), usage: { inputTokens: 500, outputTokens: 80, cacheReadTokens: 0, costUsd: 0.0001 }, model: 'claude-haiku-5-5', latencyMs: 1500 });
  },
  async guessSeries() {
    return ok({ status: 'unknown' as const, 原名: '', 中文譯名: '', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }, model: 'claude-haiku-5-5', latencyMs: 0 });
  },
};

function translatorReturning(zh: string, calls: TranslateInput[] = []): Translator {
  return {
    ...noNotes,
    async translatePage(input) {
      calls.push(input);
      return ok({
        items: input.items.map((i) => ({ id: i.id, 譯文: `${zh}-${i.id}`, unreadable: false })),
        usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 700, costUsd: 0.000137 },
        model: 'claude-haiku-5-5',
        latencyMs: 2300,
      });
    },
  };
}

const translatedOutput = (): TranslateOutput => ({
  items: [
    { id: 'b1', 譯文: '今天', unreadable: false },
    { id: 'l1', 譯文: '咚', unreadable: false },
  ],
  usage: { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 0, costUsd: 0.0003 },
  model: 'claude-haiku-5-5',
  latencyMs: 2300,
});

describe('逐字稿：本機流水線＋Translator', () => {
  it('先列出縮圖（分析中），分析完顯示原文＋kuromoji 讀音，沒有 Translator 時標示未翻譯', async () => {
    const { transcriber, published } = setup();

    await transcriber.update(1, [thumb('a1')], capture);

    expect(published[0]!.map((p) => p.transcript)).toEqual([{ state: 'analyzing' }]);
    expect(published.at(-1)!.map((p) => p.transcript)).toEqual([{ state: 'done', text: pageText, translated: false }]);
    expect(transcriber.get(1)).toEqual(published.at(-1));
  });

  it('有 Translator 時依閱讀順序送出原文，譯文換成它的結果，讀音維持 kuromoji 的（#195）', async () => {
    let input: TranslateInput | undefined;
    const translator: Translator = {
      ...noNotes,
      async translatePage(i) {
        input = i;
        return ok({
          items: [
            { id: 'b1', 譯文: '今天', unreadable: false, sfx: false },
            { id: 'l1', 譯文: '咚', unreadable: true, sfx: true },
          ],
          usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
          model: 'fake',
          latencyMs: 0,
        });
      },
    };
    const { transcriber, published } = setup({ getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(input).toEqual({
      seriesNotes: [],
      priorPages: [],
      items: [
        { id: 'b1', kind: 'balloon', 原文: '今日は', orientation: 'vertical' },
        { id: 'l1', kind: 'loose', 原文: 'ドン', orientation: 'horizontal' },
      ],
      // 用量紀錄的觀察欄位（#341），不進 prompt
      seriesId: 'series-1',
      notesEntries: 0,
      retranslation: false,
    });
    const last = published.at(-1)![0]!.transcript;
    expect(last.state === 'done' && last.translated).toBe(true);
    if (last.state !== 'done') return;
    expect(last.text.balloons[0]).toMatchObject({ 讀音: 'こんにちは', 讀音來源: 'kuromoji', 譯文: '今天', unreadable: false, sfx: false });
    expect(last.text.looseText[0]).toMatchObject({ 讀音: 'どん', 讀音來源: 'kuromoji', 譯文: '咚', unreadable: true, sfx: true });
  });

  it('Translator 沒回 sfx（部署中的舊版 Worker）：PageText 也沒有 sfx，Loose Text 不覆蓋', async () => {
    const { transcriber, published } = setup({ getTranslator: () => translatorReturning('譯') });

    await transcriber.update(1, [thumb('a1')], capture);

    const last = published.at(-1)![0]!.transcript;
    if (last.state !== 'done') throw new Error(last.state);
    expect(last.text.looseText[0]).toMatchObject({ 譯文: '譯-l1' });
    expect(last.text.looseText[0]).not.toHaveProperty('sfx');
  });

  it('OCR 信心低於門檻的段（本機已判 unreadable）：Translator 回 unreadable: false 也維持 unreadable', async () => {
    const lowConfidence = structuredClone(pageText);
    lowConfidence.balloons[0] = { ...lowConfidence.balloons[0]!, unreadable: true, ocrConfidence: 0.17 };
    const { transcriber, published } = setup({ analyze: vi.fn(async () => structuredClone(lowConfidence)), getTranslator: () => translatorReturning('譯') });

    await transcriber.update(1, [thumb('a1')], capture);

    const last = published.at(-1)![0]!.transcript;
    if (last.state !== 'done') throw new Error('還沒翻完');
    expect(last.text.balloons[0]).toMatchObject({ 譯文: '譯-b1', unreadable: true, ocrConfidence: 0.17 });
    expect(last.text.looseText[0]).toMatchObject({ unreadable: false });
  });

  it('讀者命名過的 Series：翻譯請求帶作品名', async () => {
    const calls: TranslateInput[] = [];
    const { transcriber } = setup({
      getTranslator: () => translatorReturning('譯', calls),
      getSeries: async (id) => ({ id, name: '星屑バンド', provisional: false, createdAt: 0 }),
    });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(calls.map((c) => c.seriesName)).toEqual(['星屑バンド']);
  });

  it('有原名的 Series（自動歸類的 Provisional Series，或讀者改過名的）：作品名送原名（#186）', async () => {
    const calls: TranslateInput[] = [];
    const { transcriber } = setup({
      getTranslator: () => translatorReturning('譯', calls),
      getSeries: async (id) => ({ id, name: '我取的名字', provisional: true, createdAt: 0, originalTitles: ['星屑バンド', '星屑バンド 外伝'] }),
    });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(calls.map((c) => c.seriesName)).toEqual(['星屑バンド']);
  });

  it('猜到中文譯名的 Series：翻譯請求帶原名與中文作品名（作品卡的大字）', async () => {
    const calls: TranslateInput[] = [];
    const { transcriber } = setup({
      getTranslator: () => translatorReturning('譯', calls),
      getSeries: async (id) => ({ id, name: 'ほしくずて穴', provisional: true, createdAt: 0, originalTitles: ['ほしくずて穴'], zhTitle: '星屑之穴' }),
    });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(calls.map((c) => [c.seriesName, c.seriesZhTitle])).toEqual([['ほしくずて穴', '星屑之穴']]);
  });

  it('讀者改過名的 Series：中文作品名用讀者取的名稱', async () => {
    const calls: TranslateInput[] = [];
    const { transcriber } = setup({
      getTranslator: () => translatorReturning('譯', calls),
      getSeries: async (id) => ({ id, name: '星塵洞', provisional: false, createdAt: 0, originalTitles: ['ほしくずて穴'] }),
    });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(calls.map((c) => [c.seriesName, c.seriesZhTitle])).toEqual([['ほしくずて穴', '星塵洞']]);
  });

  it('沒有中文譯名、名稱就是原名的 Series：不送中文作品名', async () => {
    const calls: TranslateInput[] = [];
    const { transcriber } = setup({
      getTranslator: () => translatorReturning('譯', calls),
      getSeries: async (id) => ({ id, name: 'ほしくずて穴', provisional: false, createdAt: 0, originalTitles: ['ほしくずて穴'] }),
    });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(calls[0]).toMatchObject({ seriesName: 'ほしくずて穴' });
    expect(calls[0]).not.toHaveProperty('seriesZhTitle');
  });

  it('未命名的 Provisional Series（猜不出原名）：名稱是自動產生的，不當作品名送出', async () => {
    const calls: TranslateInput[] = [];
    const { transcriber } = setup({
      getTranslator: () => translatorReturning('譯', calls),
      getSeries: async (id) => ({ id, name: '未命名・manga.example・2026-10-31', provisional: true, createdAt: 0 }),
    });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toHaveProperty('seriesName');
    expect(calls[0]).not.toHaveProperty('seriesZhTitle');
  });

  it('Translator 失敗時保留 kuromoji 讀音、標示未翻譯，並帶上錯誤訊息', async () => {
    const translator: Translator = { ...noNotes, translatePage: async () => Promise.reject(new Error('Claude API 429：slow down')) };
    const { transcriber, published } = setup({ getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(published.at(-1)![0]!.transcript).toEqual({
      state: 'done',
      text: pageText,
      translated: false,
      translateError: 'Claude API 429：slow down',
    });
  });

  it('翻譯成功時帶上模型、秒數與費用（狀態列用）', async () => {
    const { transcriber } = setup({ getTranslator: async () => translatorReturning('今天') });

    await transcriber.update(1, [thumb('a1')], capture);

    const transcript = transcriber.get(1)[0]!.transcript;
    expect(transcript.state === 'done' && transcript.translation).toEqual({
      source: 'translated',
      model: 'claude-haiku-5-5',
      latencyMs: 2300,
      usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 700, costUsd: 0.000137 },
    });
  });

  it('本機流水線失敗（例如模型 SHA-256 不符）時這頁顯示錯誤', async () => {
    const { transcriber, published } = setup({ analyze: async () => Promise.reject(new Error('模型檔 SHA-256 不符')) });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(published.at(-1)![0]!.transcript).toEqual({ state: 'error', message: '模型檔 SHA-256 不符' });
  });

  it('每個 Page 依序分析，各自帶上自己的候選', async () => {
    const { transcriber, deps } = setup();

    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);

    expect(vi.mocked(deps.analyze).mock.calls.map(([request]) => request.candidate.anchorId)).toEqual(['a1', 'a2']);
  });

  it('停止（clear）之後才完成的分析結果丟掉', async () => {
    let finish!: (text: PageText) => void;
    const { transcriber, published } = setup({ analyze: () => new Promise((resolve) => (finish = resolve)) });

    const running = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(finish).toBeDefined());
    transcriber.clear(1);
    finish(pageText);
    await running;

    expect(transcriber.get(1)).toEqual([]);
    expect(published.at(-1)).toEqual([]);
  });

  it('新的擷取取代舊的：舊的分析結果不會蓋掉新的', async () => {
    const finishers: ((text: PageText) => void)[] = [];
    const { transcriber } = setup({ analyze: () => new Promise((resolve) => finishers.push(resolve)) });

    const first = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(finishers.length).toBeGreaterThan(0));
    const second = transcriber.update(1, [thumb('a2')], capture);
    finishers[0]!(pageText);
    await first;

    expect(transcriber.get(1).map((p) => [p.anchorId, p.transcript.state])).toEqual([['a2', 'analyzing']]);
    await vi.waitFor(() => expect(finishers).toHaveLength(2));
    finishers[1]!(pageText);
    await second;
    expect(transcriber.get(1).map((p) => [p.anchorId, p.transcript.state])).toEqual([['a2', 'done']]);
  });
});

describe('翻譯此頁', () => {
  it('沒有 key 時擷取的 Page 設定 key 後按「翻譯此頁」：不重跑本機流水線，用同一份 OCR 結果翻譯', async () => {
    let translator: Translator | undefined;
    const calls: TranslateInput[] = [];
    const { transcriber, published, deps } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    expect(transcriber.get(1).every((p) => p.transcript.state === 'done' && !p.transcript.translated)).toBe(true);

    translator = translatorReturning('今天', calls);
    published.length = 0;
    await transcriber.translate(1);

    expect(deps.analyze).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(2);
    // 先標翻譯中，再一頁一頁換成譯文
    expect(published[0]!.map((p) => p.transcript.state === 'done' && p.transcript.translating)).toEqual([true, true]);
    const pages = transcriber.get(1);
    for (const page of pages) {
      expect(page.transcript.state === 'done' && page.transcript.translated).toBe(true);
      expect(page.transcript.state === 'done' && page.transcript.translating).toBeFalsy();
    }
    const first = pages[0]!.transcript;
    if (first.state !== 'done') throw new Error('not done');
    expect(first.text.balloons[0]).toMatchObject({ 讀音: 'こんにちは', 讀音來源: 'kuromoji', 譯文: '今天-b1' });
  });

  it('重新翻譯失敗時退回 kuromoji 讀音（不是上一次的譯文），並顯示錯誤', async () => {
    let translator: Translator = translatorReturning('今天');
    const { transcriber } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1')], capture);

    translator = { ...noNotes, translatePage: async () => Promise.reject(new Error('Claude API 500：boom')) };
    // 翻好的頁只能單頁重翻（過時提示的「重新翻譯」）
    await transcriber.translate(1, transcriber.get(1)[0]!.pageHash);

    expect(transcriber.get(1)[0]!.transcript).toEqual({ state: 'done', text: pageText, translated: false, translateError: 'Claude API 500：boom' });
  });

  /** translatePage 回這個預期中的失敗的 Translator。 */
  const failingWith = (failure: TranslatorFailure): Translator => ({ ...noNotes, translatePage: async () => err(failure) });

  it('額度用完（unavailable）不算翻譯失敗：顯示原文與 kuromoji 讀音，不帶錯誤，記下是哪種額度（Page 上的紅標籤）', async () => {
    const translator = failingWith({ kind: 'unavailable', reason: 'freePagesExhausted' });
    const { transcriber } = setup({ getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(transcriber.get(1)[0]!.transcript).toEqual({ state: 'done', text: pageText, translated: false, quotaExhausted: 'free' });
  });

  it('本月額度用完：記成 monthly', async () => {
    const translator = failingWith({ kind: 'unavailable', reason: 'monthlyLimitReached' });
    const { transcriber } = setup({ getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(transcriber.get(1)[0]!.transcript).toMatchObject({ translated: false, quotaExhausted: 'monthly' });
  });

  it('今天全站的免費額度發完了（Daily Free Pages Cap）：記成 pausedToday，不是自己的免費額度用完', async () => {
    const translator = failingWith({ kind: 'unavailable', reason: 'freePagesPausedToday' });
    const { transcriber } = setup({ getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(transcriber.get(1)[0]!.transcript).toMatchObject({ translated: false, quotaExhausted: 'pausedToday' });
  });

  it.each(['noApiKey', 'signedOut'] as const)(
    '翻到一半失去翻譯資格（%s）：跟沒有 Translator 一樣只顯示原文與讀音，不帶錯誤（要設定或登入的提示在 side panel）',
    async (reason) => {
      const translator = failingWith({ kind: 'unavailable', reason });
      const { transcriber } = setup({ getTranslator: () => translator });

      await transcriber.update(1, [thumb('a1')], capture);

      expect(transcriber.get(1)[0]!.transcript).toEqual({ state: 'done', text: pageText, translated: false });
    },
  );

  it('Claude 回了答案卻不能用（billed）：跟其他翻譯失敗一樣顯示錯誤訊息', async () => {
    const translator = failingWith({
      kind: 'billed',
      message: 'Claude 沒有完成回答（stop_reason: max_tokens）',
      reason: 'max_tokens',
      call: { usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 }, model: 'claude-haiku-5-5' },
    });
    const { transcriber } = setup({ getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(transcriber.get(1)[0]!.transcript).toEqual({
      state: 'done',
      text: pageText,
      translated: false,
      translateError: 'Claude 沒有完成回答（stop_reason: max_tokens）',
    });
  });

  it('還沒設定 key 時按「翻譯此頁」不改變逐字稿', async () => {
    const { transcriber, published } = setup();
    await transcriber.update(1, [thumb('a1')], capture);
    const before = published.length;

    await transcriber.translate(1);

    expect(published).toHaveLength(before);
    expect(transcriber.get(1)[0]!.transcript).toEqual({ state: 'done', text: pageText, translated: false });
  });

  it('translateUntranslated（能翻譯了：同意、登入）：直接翻還沒翻譯的頁，已翻好的不重翻', async () => {
    let translator: Translator | undefined;
    const calls: TranslateInput[] = [];
    const cache = memoryCache();
    // a1 已經翻好（快取），a2 沒有 Translator 時辨識完、未翻譯
    await setup({ cache, getTranslator: () => translatorReturning('舊') }).transcriber.update(1, [thumb('a1')], capture);
    const { transcriber } = setup({ cache, getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);

    translator = translatorReturning('今天', calls);
    await transcriber.translateUntranslated();

    expect(calls).toHaveLength(1);
    const [first, second] = transcriber.get(1).map((p) => p.transcript);
    expect(first!.state === 'done' && first!.translation?.source).toBe('cache');
    expect(second!.state === 'done' && second!.translated).toBe(true);
  });

  it('translateUntranslated：還是不能翻時不動', async () => {
    const { transcriber, published } = setup();
    await transcriber.update(1, [thumb('a1')], capture);
    const before = published.length;

    await transcriber.translateUntranslated();

    expect(published).toHaveLength(before);
    expect(transcriber.get(1)[0]!.transcript).toEqual({ state: 'done', text: pageText, translated: false });
  });

  it('translate 不帶 pageHash（「翻譯此頁」）：只翻還沒翻譯的頁，已翻好的不重翻（不多扣頁）', async () => {
    let translator: Translator | undefined;
    const calls: TranslateInput[] = [];
    const cache = memoryCache();
    await setup({ cache, getTranslator: () => translatorReturning('舊') }).transcriber.update(1, [thumb('a1')], capture);
    const { transcriber } = setup({ cache, getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);

    translator = translatorReturning('今天', calls);
    await transcriber.translate(1);

    expect(calls).toHaveLength(1);
    const [first, second] = transcriber.get(1).map((p) => p.transcript);
    expect(first!.state === 'done' && first!.translation?.source).toBe('cache');
    expect(second!.state === 'done' && second!.translated).toBe(true);
  });

  it('分析失敗的 Page 不送翻譯', async () => {
    const calls: TranslateInput[] = [];
    const { transcriber } = setup({ analyze: async () => Promise.reject(new Error('壞掉')), getTranslator: () => translatorReturning('x', calls) });
    await transcriber.update(1, [thumb('a1')], capture);

    await transcriber.translate(1);

    expect(calls).toEqual([]);
    expect(transcriber.get(1)[0]!.transcript.state).toBe('error');
  });

  it('翻譯中又有新的擷取時，舊的翻譯結果丟掉', async () => {
    let finish: (() => void) | undefined;
    const slow: Translator = {
      ...noNotes,
      translatePage: (input) =>
        new Promise((resolve) => {
          finish = () => detach(translatorReturning('舊').translatePage(input).then(resolve), '測試放行時才回應');
        }),
    };
    let translator: Translator | undefined;
    const { transcriber } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1')], capture);

    translator = slow;
    const running = transcriber.translate(1);
    await vi.waitFor(() => expect(finish).toBeDefined());
    translator = undefined;
    await transcriber.update(1, [thumb('a2')], capture);
    finish!();
    await running;

    expect(transcriber.get(1).map((p) => [p.anchorId, p.transcript.state === 'done' && p.transcript.translated])).toEqual([['a2', false]]);
  });
});

describe('翻譯快取', () => {
  function countingTranslator() {
    const translator = { ...noNotes, translatePage: vi.fn(async () => ok(translatedOutput())) } satisfies Translator;
    return translator;
  }

  it('翻譯完寫進快取：key 是這個 tab 的 Series ID 與 Page hash，只存文字與座標', async () => {
    const cache = memoryCache();
    const translator = countingTranslator();
    const { transcriber } = setup({ cache, getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1', 'ab'.repeat(32))], capture);

    expect(cache.saved).toHaveLength(1);
    const saved = cache.saved[0]!;
    expect(saved).toMatchObject({
      seriesId: 'series-1',
      pageHash: 'ab'.repeat(32),
      model: 'claude-haiku-5-5',
      latencyMs: 2300,
      usage: { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 0, costUsd: 0.0003 },
    });
    expect(saved.balloons[0]).toMatchObject({ id: 'b1', 原文: '今日は', 譯文: '今天', 讀音: 'こんにちは', 讀音來源: 'kuromoji' });
    expect(saved.looseText[0]).toMatchObject({ id: 'l1', 原文: 'ドン', 譯文: '咚' });
    expect(JSON.stringify(saved)).not.toContain('data:');
  });

  it('翻譯完的狀態是「已翻譯」，帶模型、秒數、費用', async () => {
    const { transcriber, published } = setup({ getTranslator: () => countingTranslator() });

    await transcriber.update(1, [thumb('a1')], capture);

    const last = published.at(-1)![0]!.transcript;
    expect(last.state === 'done' && last.translation).toEqual({
      source: 'translated',
      model: 'claude-haiku-5-5',
      latencyMs: 2300,
      usage: { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 0, costUsd: 0.0003 },
    });
  });

  it('同一個 Series 已有這個 Page：直接用快取，不跑本機流水線也不呼叫 Translator，狀態是「快取」', async () => {
    const cache = memoryCache();
    const translator = countingTranslator();
    const first = setup({ cache, getTranslator: () => translator });
    await first.transcriber.update(1, [thumb('a1')], capture);

    // 重新整理後 anchor 換了，但 Page 一樣
    const second = setup({ cache, getTranslator: () => translator });
    await second.transcriber.update(1, [thumb('a7')], capture);

    expect(translator.translatePage).toHaveBeenCalledTimes(1);
    expect(second.deps.analyze).not.toHaveBeenCalled();
    const last = second.published.at(-1)![0]!;
    expect(last.anchorId).toBe('a7');
    expect(last.transcript.state === 'done' && last.transcript.translation?.source).toBe('cache');
    if (last.transcript.state !== 'done') return;
    expect(last.transcript.translated).toBe(true);
    expect(last.transcript.text.balloons[0]).toMatchObject({ 原文: '今日は', 譯文: '今天' });
    expect(last.transcript.translation).toMatchObject({ model: 'claude-haiku-5-5', latencyMs: 2300, usage: { costUsd: 0.0003 } });
  });

  describe('舊快取裡 LLM 給的讀音（#195 之前翻的頁）', () => {
    const oldPage = (): PageTranslation => ({
      balloons: [{ ...pageText.balloons[0]!, 讀音: 'きょうは', 讀音來源: 'llm', 譯文: '今天' }],
      looseText: [{ ...pageText.looseText[0]!, 讀音: 'どん', 讀音來源: 'llm', 譯文: '咚' }],
      seriesId: 'series-1',
      pageHash: HASHES.a1!,
      usedNotes: [],
      model: 'claude-haiku-5-5',
      promptVersion: 'claude-text-v7',
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      latencyMs: 0,
      translatedAt: 0,
    });

    async function hitOldPage(kuromojiReadings: TranscriberDeps['kuromojiReadings']) {
      const cache = memoryCache();
      await cache.save(oldPage());
      const { transcriber, published } = setup({ cache, kuromojiReadings });
      await transcriber.update(1, [thumb('a1')], capture);
      const last = published.at(-1)![0]!.transcript;
      if (last.state !== 'done') throw new Error('not done');
      return last;
    }

    it('命中時讀音換成 kuromoji 的、補上羅馬拼音，譯文照用', async () => {
      const kuromojiReadings = vi.fn(async (texts: string[]) => texts.map((t) => ({ 讀音: `kuromoji:${t}`, 讀音分詞: [], 羅馬拼音: `romaji:${t}`, 羅馬拼音分詞: [] })));

      const last = await hitOldPage(kuromojiReadings);

      expect(kuromojiReadings).toHaveBeenCalledWith(['今日は', 'ドン']);
      expect(last.translation?.source).toBe('cache');
      expect(last.text.balloons[0]).toMatchObject({ 讀音: 'kuromoji:今日は', 讀音來源: 'kuromoji', 羅馬拼音: 'romaji:今日は', 譯文: '今天' });
      expect(last.text.looseText[0]).toMatchObject({ 讀音: 'kuromoji:ドン', 讀音來源: 'kuromoji', 羅馬拼音: 'romaji:ドン', 譯文: '咚' });
    });

    it('讀音已是 kuromoji、但還沒有羅馬拼音的頁（羅馬拼音之前翻的）：命中時補算', async () => {
      const { 羅馬拼音: _b, ...b1 } = pageText.balloons[0]!;
      const { 羅馬拼音: _l, ...l1 } = pageText.looseText[0]!;
      const cache = memoryCache();
      await cache.save({ ...oldPage(), balloons: [{ ...b1, 譯文: '今天' }], looseText: [{ ...l1, 譯文: '咚' }] });
      const kuromojiReadings = vi.fn(async (texts: string[]) => texts.map((t) => ({ 讀音: `kuromoji:${t}`, 讀音分詞: [], 羅馬拼音: `romaji:${t}`, 羅馬拼音分詞: [] })));
      const { transcriber, published } = setup({ cache, kuromojiReadings });

      await transcriber.update(1, [thumb('a1')], capture);

      const last = published.at(-1)![0]!.transcript;
      if (last.state !== 'done') throw new Error('not done');
      expect(last.text.balloons[0]).toMatchObject({ 羅馬拼音: 'romaji:今日は', 譯文: '今天' });
      expect(last.text.looseText[0]).toMatchObject({ 羅馬拼音: 'romaji:ドン', 譯文: '咚' });
    });

    it('有羅馬拼音、但還沒有讀音分詞的頁（ルビ照詞對齊之前翻的）：命中時補算', async () => {
      const { 讀音分詞: _b, ...b1 } = pageText.balloons[0]!;
      const { 讀音分詞: _l, ...l1 } = pageText.looseText[0]!;
      const cache = memoryCache();
      await cache.save({ ...oldPage(), balloons: [{ ...b1, 譯文: '今天' }], looseText: [{ ...l1, 譯文: '咚' }] });
      const kuromojiReadings = vi.fn(async (texts: string[]) => texts.map((t) => ({ 讀音: t, 讀音分詞: [{ 原文: t, 讀音: `kuromoji:${t}` }], 羅馬拼音: t, 羅馬拼音分詞: [] })));
      const { transcriber, published } = setup({ cache, kuromojiReadings });

      await transcriber.update(1, [thumb('a1')], capture);

      const last = published.at(-1)![0]!.transcript;
      if (last.state !== 'done') throw new Error('not done');
      expect(last.text.balloons[0]).toMatchObject({ 讀音分詞: [{ 原文: '今日は', 讀音: 'kuromoji:今日は' }], 譯文: '今天' });
      expect(last.text.looseText[0]).toMatchObject({ 讀音分詞: [{ 原文: 'ドン', 讀音: 'kuromoji:ドン' }], 譯文: '咚' });
    });

    it('有羅馬拼音、但還沒有羅馬拼音分詞的頁（#330 之前翻的）：命中時補算', async () => {
      const { 羅馬拼音分詞: _b, ...b1 } = pageText.balloons[0]!;
      const { 羅馬拼音分詞: _l, ...l1 } = pageText.looseText[0]!;
      const cache = memoryCache();
      await cache.save({ ...oldPage(), balloons: [{ ...b1, 譯文: '今天' }], looseText: [{ ...l1, 譯文: '咚' }] });
      const kuromojiReadings = vi.fn(async (texts: string[]) =>
        texts.map((t) => ({ 讀音: t, 讀音分詞: [{ 原文: t, 讀音: t }], 羅馬拼音: t, 羅馬拼音分詞: [{ 原文: t, 羅馬拼音: `romaji:${t}` }] })),
      );
      const { transcriber, published } = setup({ cache, kuromojiReadings });

      await transcriber.update(1, [thumb('a1')], capture);

      const last = published.at(-1)![0]!.transcript;
      if (last.state !== 'done') throw new Error('not done');
      expect(last.text.balloons[0]).toMatchObject({ 羅馬拼音分詞: [{ 原文: '今日は', 羅馬拼音: 'romaji:今日は' }], 譯文: '今天' });
      expect(last.text.looseText[0]).toMatchObject({ 羅馬拼音分詞: [{ 原文: 'ドン', 羅馬拼音: 'romaji:ドン' }], 譯文: '咚' });
    });

    it('kuromoji 失敗時先顯示快取裡的讀音', async () => {
      const last = await hitOldPage(async () => {
        throw new Error('offscreen 沒回應');
      });

      expect(last.text.balloons[0]).toMatchObject({ 讀音: 'きょうは', 譯文: '今天' });
    });

    it('讀音已經是 kuromoji、也有羅馬拼音的頁不再重算', async () => {
      const kuromojiReadings = vi.fn(async (texts: string[]) => texts.map((t) => ({ 讀音: t, 讀音分詞: [], 羅馬拼音: t, 羅馬拼音分詞: [] })));
      const cache = memoryCache();
      await setup({ cache, getTranslator: () => countingTranslator() }).transcriber.update(1, [thumb('a1')], capture);

      await setup({ cache, kuromojiReadings }).transcriber.update(1, [thumb('a7')], capture);

      expect(kuromojiReadings).not.toHaveBeenCalled();
    });
  });

  it('別的 Series 的快取不算數', async () => {
    const cache = memoryCache();
    const translator = countingTranslator();
    await setup({ cache, getTranslator: () => translator, getSeriesId: async () => 'series-1' }).transcriber.update(1, [thumb('a1')], capture);

    await setup({ cache, getTranslator: () => translator, getSeriesId: async () => 'series-2' }).transcriber.update(1, [thumb('a1')], capture);

    expect(translator.translatePage).toHaveBeenCalledTimes(2);
  });

  it('擷取後才設定 key、按「翻譯此頁」成功時也寫進快取', async () => {
    const cache = memoryCache();
    let translator: Translator | undefined;
    const { transcriber } = setup({ cache, getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1', 'cd'.repeat(32))], capture);
    expect(cache.saved).toEqual([]);

    translator = countingTranslator();
    await transcriber.translate(1);

    expect(cache.saved).toHaveLength(1);
    expect(cache.saved[0]).toMatchObject({ seriesId: 'series-1', pageHash: 'cd'.repeat(32) });
  });

  it('翻譯中作品被刪掉（#214）：回來的結果不寫快取，也不整理 Notes', async () => {
    const cache = memoryCache();
    let deleted = false;
    const proposeNotes = vi.fn(noNotes.proposeNotes);
    const translator: Translator = {
      ...noNotes,
      proposeNotes,
      translatePage: async () => {
        deleted = true;
        return ok(translatedOutput());
      },
    };
    const { transcriber } = setup({
      cache,
      getTranslator: () => translator,
      getSeries: async (id) => (deleted ? undefined : { id, name: '範例作品', provisional: false, createdAt: 0 }),
    });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    expect(cache.saved).toEqual([]);
    expect(proposeNotes).not.toHaveBeenCalled();
  });

  it('沒有 Translator（未翻譯）或翻譯失敗時不寫快取', async () => {
    const cache = memoryCache();
    await setup({ cache }).transcriber.update(1, [thumb('a1')], capture);
    const failing: Translator = { ...noNotes, translatePage: async () => Promise.reject(new Error('429')) };
    await setup({ cache, getTranslator: () => failing }).transcriber.update(1, [thumb('a2')], capture);

    expect(cache.saved).toEqual([]);
  });
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 本機流水線由測試一個一個放行；calls 依開始順序記 anchorId。 */
function gatedAnalyze() {
  const calls: string[] = [];
  const pending: (() => void)[] = [];
  const analyze = vi.fn(
    (request: AnalyzeRequest) =>
      new Promise<PageText>((resolve) => {
        calls.push(request.candidate.anchorId);
        pending.push(() => resolve(structuredClone(pageText)));
      }),
  );
  /** 放行最早開始、還沒放行的那一個，並等佇列往下走。 */
  async function finishNext() {
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
    pending.shift()!();
    await flush();
  }
  return { analyze, calls, finishNext };
}

describe('Series 還沒決定（啟動時正在猜作品原名，#186）', () => {
  /** getSeriesId 卡住，直到 decide(seriesId)。 */
  function pendingSeries() {
    let decide!: (seriesId: string) => void;
    const decided = new Promise<string>((r) => (decide = r));
    let pending = true;
    return {
      deps: { getSeriesId: () => decided, isSeriesPending: () => pending } satisfies Partial<TranscriberDeps>,
      decide(seriesId: string) {
        pending = false;
        decide(seriesId);
      },
    };
  }

  it('OCR 不等 Series 先跑；翻譯等 Series 決定才送，帶那部 Series 的 Notes', async () => {
    const series = pendingSeries();
    const calls: TranslateInput[] = [];
    const notes = memoryNotes([{ seriesId: 'series-x', 原文: '湊', 讀音: 'みなと', 譯文: '湊', 類別: '人名', locked: false }]);
    const { transcriber, deps } = setup({ ...series.deps, notes, getTranslator: () => translatorReturning('譯', calls) });

    const done = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(deps.analyze).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([]);

    series.decide('series-x');
    await done;

    expect(calls).toHaveLength(1);
    expect(calls[0]!.seriesNotes.map((n) => n.原文)).toEqual(['湊']);
  });

  it('Series 決定後先查它的快取：命中就用快取，不送翻譯', async () => {
    const cache = memoryCache();
    const first = setup({ cache, getSeriesId: async () => 'series-x', getTranslator: () => translatorReturning('快取裡的') });
    await first.transcriber.update(1, [thumb('a1')], capture);
    const series = pendingSeries();
    const calls: TranslateInput[] = [];
    const { transcriber, published } = setup({ ...series.deps, cache, getTranslator: () => translatorReturning('新翻的', calls) });

    const done = transcriber.update(2, [thumb('a1')], capture);
    series.decide('series-x');
    await done;

    expect(calls).toEqual([]);
    const last = published.at(-1)![0]!.transcript;
    expect(last.state === 'done' && last.text.balloons[0]!.譯文).toBe('快取裡的-b1');
  });
});

describe('翻譯佇列（#34）', () => {
  it('後進先出：本機段一次一個，新出現的可見 Page 先做', async () => {
    const gate = gatedAnalyze();
    const { transcriber } = setup({ analyze: gate.analyze });

    detach(transcriber.update(1, [thumb('a1')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await vi.waitFor(() => expect(gate.calls).toEqual(['a1']));
    detach(transcriber.update(1, [thumb('a1'), thumb('a2')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    detach(transcriber.update(1, [thumb('a1'), thumb('a2'), thumb('a3')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await flush();
    expect(gate.calls).toEqual(['a1']);

    await gate.finishNext();
    expect(gate.calls).toEqual(['a1', 'a3']);
    await gate.finishNext();
    expect(gate.calls).toEqual(['a1', 'a3', 'a2']);
  });

  it('翻太快：已不在畫面上、還沒開始的工作丟掉；之後再出現時重新排', async () => {
    const gate = gatedAnalyze();
    const { transcriber } = setup({ analyze: gate.analyze });

    detach(transcriber.update(1, [thumb('a1')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await vi.waitFor(() => expect(gate.calls).toEqual(['a1']));
    detach(transcriber.update(1, [thumb('a2')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    detach(transcriber.update(1, [thumb('a3')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await flush();
    await gate.finishNext();
    await gate.finishNext();
    expect(gate.calls).toEqual(['a1', 'a3']);

    detach(transcriber.update(1, [thumb('a2')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await gate.finishNext();
    expect(gate.calls).toEqual(['a1', 'a3', 'a2']);
  });

  it('已排進佇列、還沒開始的工作，翻走之後也丟掉', async () => {
    const gate = gatedAnalyze();
    const { transcriber } = setup({ analyze: gate.analyze });

    detach(transcriber.update(1, [thumb('a1')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await vi.waitFor(() => expect(gate.calls).toEqual(['a1']));
    // 每翻一頁都等它排進佇列（查完快取），才翻下一頁
    detach(transcriber.update(1, [thumb('a2')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await flush();
    detach(transcriber.update(1, [thumb('a3')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await flush();
    await gate.finishNext();
    await gate.finishNext();
    await flush();

    expect(gate.calls).toEqual(['a1', 'a3']);
  });

  it('已開始的工作翻走後照樣做完、寫進快取，但不顯示也不覆蓋', async () => {
    const gate = gatedAnalyze();
    const cache = memoryCache();
    const { transcriber, published } = setup({ analyze: gate.analyze, cache, getTranslator: () => translatorReturning('今天') });

    detach(transcriber.update(1, [thumb('a1')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await vi.waitFor(() => expect(gate.calls).toEqual(['a1']));
    detach(transcriber.update(1, [thumb('a2')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await flush();
    published.length = 0;
    await gate.finishNext();
    await flush();

    expect(cache.saved.map((t) => t.pageHash)).toEqual([HASHES.a1]);
    expect(published.flat().some((p) => p.anchorId === 'a1')).toBe(false);
    expect(transcriber.get(1).map((p) => p.anchorId)).toEqual(['a2']);
  });

  it('同一個 Page（hash 在門檻內）已有工作在跑：不重複排，等那份結果', async () => {
    const gate = gatedAnalyze();
    const { transcriber } = setup({ analyze: gate.analyze });
    // 跟 a1 差 1 bit：同一頁重新截圖
    const nearlyA1 = '1' + '0'.repeat(63);

    const first = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(gate.calls).toEqual(['a1']));
    const second = transcriber.update(1, [thumb('a9', nearlyA1)], capture);
    await gate.finishNext();
    await Promise.all([first, second]);

    expect(gate.analyze).toHaveBeenCalledTimes(1);
    expect(transcriber.get(1).map((p) => [p.anchorId, p.transcript.state])).toEqual([['a9', 'done']]);
  });

  it('翻走再翻回來：命中快取（狀態是「快取」），不再翻譯', async () => {
    const translator = { ...noNotes, translatePage: vi.fn(async () => ok(translatedOutput())) } satisfies Translator;
    const { transcriber } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.update(1, [thumb('a2')], capture);

    await transcriber.update(1, [thumb('a1')], capture);

    expect(translator.translatePage).toHaveBeenCalledTimes(2);
    const t = transcriber.get(1)[0]!.transcript;
    expect(t.state === 'done' && t.translation?.source).toBe('cache');
  });

  it('本機流水線失敗的 Page 下次擷取時重跑（例如修好模型後按重試）', async () => {
    let fail = true;
    const { transcriber } = setup({ analyze: async () => (fail ? Promise.reject(new Error('模型檔 SHA-256 不符')) : structuredClone(pageText)) });
    await transcriber.update(1, [thumb('a1')], capture);
    expect(transcriber.get(1)[0]!.transcript.state).toBe('error');

    fail = false;
    await transcriber.update(1, [thumb('a1')], capture);

    expect(transcriber.get(1)[0]!.transcript.state).toBe('done');
  });

  it('Series 換了 ID（reassignSeries，#36 合併）：之後重新翻譯寫進新的 ID', async () => {
    const translator = { ...noNotes, translatePage: vi.fn(async () => ok(translatedOutput())) } satisfies Translator;
    const cache = memoryCache();
    const { transcriber } = setup({ getTranslator: () => translator, cache });
    await transcriber.update(1, [thumb('a1')], capture);
    expect(cache.saved.map((t) => t.seriesId)).toEqual(['series-1']);

    transcriber.reassignSeries(1, 'series-2');
    // 翻好的頁只能單頁重翻（過時提示的「重新翻譯」）
    await transcriber.translate(1, transcriber.get(1)[0]!.pageHash);

    expect(cache.saved.map((t) => t.seriesId)).toEqual(['series-1', 'series-2']);
  });

  it('重新翻譯（retranslate）：畫面上的頁當作第一次看到，重跑 OCR、不查快取，新的結果蓋掉快取', async () => {
    const cache = memoryCache();
    let zh = '舊';
    const translator: Translator = { ...noNotes, translatePage: (input) => translatorReturning(zh).translatePage(input) };
    const { transcriber, deps } = setup({ cache, getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);

    zh = '新';
    transcriber.retranslate(1);
    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);

    expect(deps.analyze).toHaveBeenCalledTimes(4);
    const shown = transcriber.get(1).map((p) => p.transcript);
    expect(shown.map((t) => t.state === 'done' && [t.translation?.source, t.text.balloons[0]!.譯文])).toEqual([
      ['translated', '新-b1'],
      ['translated', '新-b1'],
    ]);
    expect(cache.saved.map((t) => t.balloons[0]!.譯文)).toEqual(['新-b1', '新-b1']);
  });

  it('按了重新翻譯後的擷取沒藏覆蓋層（早就開始的那次掃描）：不拿它重新辨識，等下一次藏了覆蓋層的擷取', async () => {
    const { transcriber, deps } = setup({ getTranslator: () => translatorReturning('譯') });
    await transcriber.update(1, [thumb('a1')], capture);

    transcriber.retranslate(1);
    await transcriber.update(1, [thumb('a1')], { ...capture, screenshot: 'data:with-overlay', overlayShown: true });
    expect(deps.analyze).toHaveBeenCalledTimes(1);

    await transcriber.update(1, [thumb('a1')], capture);
    expect(deps.analyze).toHaveBeenCalledTimes(2);
    expect(vi.mocked(deps.analyze).mock.calls.map(([request]) => request.screenshot)).toEqual(['data:shot', 'data:shot']);
  });

  it('按了重新翻譯、但重新擷取沒有結果（例如截不到圖）：畫面維持原樣，不會卡在辨識中', async () => {
    const { transcriber } = setup({ getTranslator: () => translatorReturning('譯') });
    await transcriber.update(1, [thumb('a1')], capture);

    transcriber.retranslate(1);

    const t = transcriber.get(1)[0]!.transcript;
    expect(t.state === 'done' && t.translated).toBe(true);
  });

  it('按了重新翻譯、擷取前就翻頁（同一個 anchor 換成別頁）：新的那頁照常用快取，不多翻', async () => {
    const translator = { ...noNotes, translatePage: vi.fn(async () => ok(translatedOutput())) } satisfies Translator;
    const { transcriber } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1', HASHES.a2)], capture);
    await transcriber.update(1, [thumb('a1')], capture);

    transcriber.retranslate(1);
    await transcriber.update(1, [thumb('a1', HASHES.a2)], capture);

    expect(translator.translatePage).toHaveBeenCalledTimes(2);
    const t = transcriber.get(1)[0]!.transcript;
    expect(t.state === 'done' && t.translation?.source).toBe('cache');
  });

  it('重新翻譯只管按下時畫面上的頁：之後翻走再翻回來照樣用快取（新的那份）', async () => {
    let zh = '舊';
    const translator: Translator = { ...noNotes, translatePage: vi.fn((input: TranslateInput) => translatorReturning(zh).translatePage(input)) };
    const { transcriber } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1')], capture);
    zh = '新';
    transcriber.retranslate(1);
    await transcriber.update(1, [thumb('a1')], capture);

    await transcriber.update(1, [thumb('a2')], capture);
    await transcriber.update(1, [thumb('a1')], capture);

    expect(translator.translatePage).toHaveBeenCalledTimes(3);
    const t = transcriber.get(1)[0]!.transcript;
    expect(t.state === 'done' && [t.translation?.source, t.text.balloons[0]!.譯文]).toEqual(['cache', '新-b1']);
  });

  it('同 origin 重新整理（resetPages）：同一頁重新從快取拿', async () => {
    const translator = { ...noNotes, translatePage: vi.fn(async () => ok(translatedOutput())) } satisfies Translator;
    const { transcriber, published } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1')], capture);

    transcriber.resetPages(1);
    expect(published.at(-1)).toEqual([]);
    await transcriber.update(1, [thumb('a5', HASHES.a1)], capture);

    const t = transcriber.get(1)[0]!.transcript;
    expect(t.state === 'done' && t.translation?.source).toBe('cache');
  });

  // 同一批的頁依閱讀順序一頁一頁送 ①（Prior Pages），併發要用不同 tab 的頁來看（佇列跨 tab 共用）
  it('LLM 段併發 2；等 LLM 時本機段繼續做下一頁', async () => {
    const llmCalls: (() => void)[] = [];
    const translator: Translator = {
      ...noNotes,
      translatePage: (input) =>
        new Promise((resolve) => llmCalls.push(() => detach(translatorReturning('x').translatePage(input).then(resolve), '測試放行時才回應'))),
    };
    const { transcriber, deps } = setup({ getTranslator: () => translator });

    const running = Promise.all([1, 2, 3].map((tabId) => transcriber.update(tabId, [thumb(`a${tabId}`)], capture)));
    await vi.waitFor(() => expect(deps.analyze).toHaveBeenCalledTimes(3));
    await flush();
    expect(llmCalls).toHaveLength(2);

    llmCalls[0]!();
    await vi.waitFor(() => expect(llmCalls).toHaveLength(3));
    llmCalls[1]!();
    llmCalls[2]!();
    await running;
    expect([1, 2, 3].every((tabId) => transcriber.get(tabId).every((p) => p.transcript.state === 'done' && p.transcript.translated))).toBe(true);
  });

  it('LLM 段同時最多 2 個，本機段同時最多 1 個', async () => {
    let localInFlight = 0;
    let localMax = 0;
    const analyze = async () => {
      localMax = Math.max(localMax, ++localInFlight);
      await flush();
      localInFlight--;
      return structuredClone(pageText);
    };
    let llmInFlight = 0;
    let llmMax = 0;
    const translator: Translator = {
      ...noNotes,
      async translatePage(input) {
        llmMax = Math.max(llmMax, ++llmInFlight);
        await flush();
        await flush();
        llmInFlight--;
        return translatorReturning('x').translatePage(input);
      },
    };
    const { transcriber } = setup({ analyze, getTranslator: () => translator });

    const tabIds = [1, 2, 3, 4, 5];
    await Promise.all(tabIds.map((tabId) => transcriber.update(tabId, [thumb(`a${tabId}`)], capture)));

    expect(localMax).toBe(1);
    expect(llmMax).toBe(2);
    expect(tabIds.every((tabId) => transcriber.get(tabId).every((p) => p.transcript.state === 'done' && p.transcript.translated))).toBe(true);
  });

  it('429：依 retry-after 等待後重試，最多 3 次；等待期間這頁仍是「辨識中」，之後顯示錯誤', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(
        async () =>
          new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), {
            status: 429,
            headers: { 'content-type': 'application/json', 'retry-after': '7' },
          }),
      );
      const translator = createClaudeTranslator({
        apiKey: 'sk-ant-test',
        fetch,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
      });
      const { transcriber } = setup({ getTranslator: () => translator });

      const running = transcriber.update(1, [thumb('a1')], capture);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetch).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(6999);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(transcriber.get(1)[0]!.transcript.state).toBe('analyzing');
      await vi.advanceTimersByTimeAsync(1);
      expect(fetch).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(14_000);
      await running;
      expect(fetch).toHaveBeenCalledTimes(4);
      const t = transcriber.get(1)[0]!.transcript;
      expect(t.state === 'done' && t.translateError).toBe('Claude API 429：slow down');

      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('429 重試後仍失敗：顯示錯誤；按「重試」只重送 LLM、不重跑本機流水線', async () => {
    let translator: Translator = { ...noNotes, translatePage: async () => Promise.reject(new Error('Claude API 429：rate limited')) };
    const { transcriber, deps } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1')], capture);
    const failed = transcriber.get(1)[0]!.transcript;
    expect(failed.state === 'done' && failed.translateError).toBe('Claude API 429：rate limited');

    translator = translatorReturning('今天');
    await transcriber.translate(1);

    expect(deps.analyze).toHaveBeenCalledTimes(1);
    const retried = transcriber.get(1)[0]!.transcript;
    expect(retried.state === 'done' && retried.translated && !retried.translateError).toBe(true);
  });
});

const note = (原文: string, 譯文: string, more: Partial<NotesEntry> = {}): NotesEntry => ({
  seriesId: 'series-1',
  原文,
  讀音: '',
  譯文,
  類別: '用語',
  locked: false,
  ...more,
});

/**
 * ① 回傳「譯-id」；② 每次呼叫依序回傳 changes 裡的一份 notes_changes。
 * inputs 記下每次 ① 送出的內容，notesInputs 記下每次 ② 送出的內容。
 */
function translatorWithNotes(changes: NotesChanges[], inputs: TranslateInput[] = [], notesInputs: NotesInput[] = []): Translator {
  let call = 0;
  return {
    ...noNotes,
    translatePage: (input) => translatorReturning('譯', inputs).translatePage(input),
    async proposeNotes(input) {
      notesInputs.push(structuredClone(input));
      return ok({ ...(await value(noNotes.proposeNotes(input))), notes_changes: changes[call++] ?? noChanges() });
    },
  };
}

/** ② 由測試一個一個回覆；sent 依 ② 送出順序。 */
function gatedNotes(sent: { input: NotesInput; reply(changes: NotesChanges): void; fail(): void }[]): Translator {
  return {
    ...noNotes,
    translatePage: (input) => translatorReturning('譯').translatePage(input),
    proposeNotes: (input) =>
      new Promise((resolve, reject) =>
        sent.push({
          input,
          reply: (changes) => detach(value(noNotes.proposeNotes(input)).then((output) => resolve(ok({ ...output, notes_changes: changes }))), '測試放行時才回應'),
          fail: () => reject(new Error('Claude API 500')),
        }),
      ),
  };
}

const adds = (原文: string, 譯文: string, 讀音 = ''): NotesChanges => ({ ...noChanges(), added: [{ 原文, 讀音, 譯文, 類別: '用語' }] });

describe('Series Notes 累積（#37、ADR 0005）', () => {
  it('第 1 頁背景整理 Notes（②）新增的條目存進 Notes，第 2 頁翻譯時就帶著它', async () => {
    const inputs: TranslateInput[] = [];
    const notes = memoryNotes();
    const translator = translatorWithNotes([adds('今日', '今天', 'きょう')], inputs);
    const { transcriber } = setup({ getTranslator: () => translator, notes });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();
    await transcriber.update(1, [thumb('a2')], capture);

    expect(inputs.map((i) => i.seriesNotes)).toEqual([[], [note('今日', '今天', { 讀音: 'きょう' })]]);
    expect(notes.entries).toEqual([note('今日', '今天', { 讀音: 'きょう' })]);
  });

  it('② 送這頁的原文與 ① 的譯文（依閱讀順序，跳過 unreadable），帶送出時的 Notes', async () => {
    const notesInputs: NotesInput[] = [];
    const translator = translatorWithNotes([], [], notesInputs);
    const unreadableLoose: Translator = {
      ...translator,
      async translatePage(input) {
        const output = await value(translator.translatePage(input));
        return ok({ ...output, items: output.items.map((i) => (i.id === 'l1' ? { ...i, 譯文: '', unreadable: true } : i)) });
      },
    };
    const { transcriber } = setup({ getTranslator: () => unreadableLoose, notes: memoryNotes([note('明日', '明天')]) });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    expect(notesInputs).toEqual([
      {
        seriesNotes: [note('明日', '明天')],
        items: [{ kind: 'balloon', 原文: '今日は', 譯文: '譯-b1' }],
        seriesId: 'series-1',
        notesEntries: 1,
        retranslation: false,
      },
    ]);
  });

  it('① 帶回用量紀錄 id（Hosted Translation）時，② 把它帶回去，Notes 的用量歸到這一頁', async () => {
    const notesInputs: NotesInput[] = [];
    const translator = translatorWithNotes([], [], notesInputs);
    const hosted: Translator = { ...translator, translatePage: async (input) => ok({ ...(await value(translator.translatePage(input))), usageRecordId: 42 }) };
    const { transcriber } = setup({ getTranslator: () => hosted, notes: memoryNotes() });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    expect(notesInputs.map((i) => i.pageUsageRecordId)).toEqual([42]);
  });

  it('① 回來就顯示、寫快取，不等 ②', async () => {
    const cache = memoryCache();
    const sent: Parameters<typeof gatedNotes>[0] = [];
    const { transcriber, published } = setup({ getTranslator: () => gatedNotes(sent), cache });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(sent).toHaveLength(1); // ② 還沒回來
    expect(published.at(-1)![0]!.transcript).toMatchObject({ state: 'done', translated: true, translation: { source: 'translated' } });
    expect(cache.saved).toHaveLength(1);
  });

  it('依 ② 送出的順序套用：後送出的先回來也要等，同一個原文先送出的那頁先贏', async () => {
    const notes = memoryNotes();
    const sent: Parameters<typeof gatedNotes>[0] = [];
    const { transcriber } = setup({ getTranslator: () => gatedNotes(sent), notes });

    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    expect(sent).toHaveLength(2);
    sent[1]!.reply(adds('今日', '今兒'));
    await flush();
    expect(notes.entries).toEqual([]);

    sent[0]!.reply(adds('今日', '今天'));
    await transcriber.notesSettled();
    expect(notes.entries).toEqual([note('今日', '今天')]);
    expect(notes.suggestions).toEqual([{ seriesId: 'series-1', 原文: '今日', 建議譯文: '今兒', 來源: { pageHash: HASHES.a2 } }]);
  });

  it('② 失敗：跳過、不重試，譯文照常；不擋住後面的', async () => {
    const notes = memoryNotes();
    const sent: Parameters<typeof gatedNotes>[0] = [];
    const { transcriber, published } = setup({ getTranslator: () => gatedNotes(sent), notes });

    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    sent[1]!.reply(adds('今日', '今天'));
    sent[0]!.fail();
    await transcriber.notesSettled();

    expect(sent).toHaveLength(2);
    expect(notes.entries).toEqual([note('今日', '今天')]);
    expect(published.at(-1)!.map((p) => p.transcript.state === 'done' && p.transcript.translated)).toEqual([true, true]);
  });

  it('① 失敗就不送 ②', async () => {
    const translator: Translator = { ...noNotes, proposeNotes: vi.fn(noNotes.proposeNotes), translatePage: async () => Promise.reject(new Error('Claude API 500')) };
    const { transcriber } = setup({ getTranslator: () => translator });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    expect(translator.proposeNotes).not.toHaveBeenCalled();
  });

  it('快取記錄 ① 送出時 Notes 裡、這頁原文出現的條目（usedNotes），這頁 ② 才新增的不算', async () => {
    const cache = memoryCache();
    const notes = memoryNotes([note('ドン', '咚', { 類別: '狀聲詞' }), note('明日', '明天')]);
    const translator = translatorWithNotes([adds('今日', '今天', 'きょう')]);
    const { transcriber } = setup({ getTranslator: () => translator, notes, cache });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    expect(cache.saved[0]!.usedNotes).toEqual([{ 原文: 'ドン', 譯文: '咚' }]);
    expect(notes.entries).toContainEqual(note('今日', '今天', { 讀音: 'きょう' }));
  });
});

describe('Prior Pages（ADR 0005）', () => {
  /** 原文標上是哪個 anchor，看 Prior Pages 帶了哪幾頁。 */
  const analyzeByAnchor = async (request: AnalyzeRequest): Promise<PageText> => {
    const text = structuredClone(pageText);
    text.balloons[0]!.原文 = request.candidate.anchorId;
    return text;
  };
  /** 每次 ① 送出時帶的 Prior Pages，只看每頁第一句的原文。 */
  const priorOf = (inputs: TranslateInput[]) => inputs.map((i) => i.priorPages.map((p) => p[0]!.原文));

  it('帶這一批之前最近看過的 2 頁，依看過的順序；每句只有 kind、原文、譯文', async () => {
    const inputs: TranslateInput[] = [];
    const { transcriber } = setup({ analyze: analyzeByAnchor, getTranslator: () => translatorWithNotes([], inputs) });

    for (const anchor of ['a1', 'a2', 'a3', 'a4']) await transcriber.update(1, [thumb(anchor)], capture);

    expect(priorOf(inputs)).toEqual([[], ['a1'], ['a1', 'a2'], ['a2', 'a3']]);
    expect(inputs[1]!.priorPages).toEqual([
      [
        { kind: 'balloon', 原文: 'a1', 譯文: '譯-b1' },
        { kind: 'loose', 原文: 'ドン', 譯文: '譯-l1' },
      ],
    ]);
  });

  it('依讀者看過的順序：往回翻時，前頁是剛剛看的那頁', async () => {
    const inputs: TranslateInput[] = [];
    const cache = memoryCache();
    const { transcriber } = setup({ cache, analyze: analyzeByAnchor, getTranslator: () => translatorWithNotes([], inputs) });

    for (const anchor of ['a3', 'a2']) await transcriber.update(1, [thumb(anchor)], capture);
    await transcriber.update(1, [thumb('a1')], capture);

    expect(priorOf(inputs)).toEqual([[], ['a3'], ['a3', 'a2']]);
  });

  it('同一批裡閱讀順序在前的頁也算：Spread 的左頁帶同一個 Spread 的右頁＋上一個 Spread 的左頁', async () => {
    const inputs: TranslateInput[] = [];
    const { transcriber } = setup({ analyze: analyzeByAnchor, getTranslator: () => translatorWithNotes([], inputs) });

    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    await transcriber.update(1, [thumb('a3'), thumb('a4')], capture);

    expect(priorOf(inputs)).toEqual([[], ['a1'], ['a1', 'a2'], ['a2', 'a3']]);
  });

  it('同一批裡在後的頁等前頁的 ① 回來才送出', async () => {
    const inputs: TranslateInput[] = [];
    let releaseFirst!: () => void;
    const firstReturns = new Promise<void>((resolve) => (releaseFirst = resolve));
    const translator = translatorWithNotes([], inputs);
    const { transcriber, published } = setup({
      analyze: analyzeByAnchor,
      getTranslator: () => ({
        ...translator,
        async translatePage(input) {
          const output = await translator.translatePage(input);
          if (input.items[0]!.原文 === 'a1') await firstReturns;
          return output;
        },
      }),
    });

    const running = transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    await vi.waitFor(() => expect(inputs).toHaveLength(1));
    await flush();
    await flush();
    expect(inputs).toHaveLength(1);

    releaseFirst();
    await running;
    expect(priorOf(inputs)).toEqual([[], ['a1']]);
    expect(published.at(-1)!.map((p) => p.transcript)).toMatchObject([
      { state: 'done', translated: true },
      { state: 'done', translated: true },
    ]);
  });

  it('只等同一次擷取裡在前的頁：前一次擷取還在翻的頁不等（spec D2「前一批的頁維持現狀」）', async () => {
    const inputs: TranslateInput[] = [];
    let releaseFirst!: () => void;
    const firstReturns = new Promise<void>((resolve) => (releaseFirst = resolve));
    const translator = translatorWithNotes([], inputs);
    const { transcriber } = setup({
      analyze: analyzeByAnchor,
      getTranslator: () => ({
        ...translator,
        async translatePage(input) {
          const output = await translator.translatePage(input);
          if (input.items[0]!.原文 === 'a1') await firstReturns;
          return output;
        },
      }),
    });

    const first = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(inputs).toHaveLength(1));
    // 捲動後 a1 還在畫面上、a2 露出來：a1 是前一次擷取的工作，a2 不等它
    const second = transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    await vi.waitFor(() => expect(inputs).toHaveLength(2));
    expect(transcriber.get(1)[1]!.transcript).toMatchObject({ state: 'done', translated: true });

    releaseFirst();
    await Promise.all([first, second]);
  });

  it('前頁翻譯失敗：後頁照樣送出，不帶它', async () => {
    const inputs: TranslateInput[] = [];
    const translator = translatorWithNotes([], inputs);
    const { transcriber } = setup({
      analyze: analyzeByAnchor,
      getTranslator: () => ({
        ...translator,
        async translatePage(input) {
          if (input.items[0]!.原文 === 'a1') throw new Error('Claude API 500');
          return translator.translatePage(input);
        },
      }),
    });

    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);

    expect(priorOf(inputs)).toEqual([[]]);
    expect(transcriber.get(1)[1]!.transcript).toMatchObject({ state: 'done', translated: true });
  });

  it('前頁還沒開始就被丟掉（讀者翻走它）：還在畫面上的後頁照樣送出', async () => {
    const inputs: TranslateInput[] = [];
    const gate = gatedAnalyze();
    const { transcriber } = setup({ analyze: gate.analyze, getTranslator: () => translatorWithNotes([], inputs) });

    detach(transcriber.update(1, [thumb('a3')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await vi.waitFor(() => expect(gate.calls).toEqual(['a3']));
    const spread = transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    await flush();
    // a1、a2 都還在本機段排隊；a1 捲出畫面被丟掉，a2 還在
    const turned = transcriber.update(1, [thumb('a2')], capture);
    await flush();
    await gate.finishNext();
    await gate.finishNext();
    await Promise.all([spread, turned]);

    expect(gate.calls).toEqual(['a3', 'a2']);
    // a2 帶 a3（a1 沒翻）
    expect(inputs.map((i) => i.priorPages.length)).toEqual([0, 1]);
    expect(transcriber.get(1)[0]!.transcript).toMatchObject({ state: 'done', translated: true });
  });

  it('命中快取的頁也算看過', async () => {
    const inputs: TranslateInput[] = [];
    const cache = memoryCache();
    const first = setup({ cache, analyze: analyzeByAnchor, getTranslator: () => translatorWithNotes([]) });
    await first.transcriber.update(1, [thumb('a1')], capture);

    const { transcriber } = setup({ cache, analyze: analyzeByAnchor, getTranslator: () => translatorWithNotes([], inputs) });
    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.update(1, [thumb('a2')], capture);

    expect(priorOf(inputs)).toEqual([['a1']]);
  });

  it('前頁還沒翻完就不等，只帶已經翻好的', async () => {
    const inputs: TranslateInput[] = [];
    let releaseFirst!: () => void;
    const firstReturns = new Promise<void>((resolve) => (releaseFirst = resolve));
    const translator = translatorWithNotes([], inputs);
    const { transcriber } = setup({
      analyze: analyzeByAnchor,
      getTranslator: () => ({
        ...translator,
        async translatePage(input) {
          const output = await translator.translatePage(input);
          if (input.items[0]!.原文 === 'a1') await firstReturns;
          return output;
        },
      }),
    });

    const firstRunning = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(inputs).toHaveLength(1));
    // 翻走：a1 已開始，照樣做完
    await transcriber.update(1, [thumb('a2')], capture);
    releaseFirst();
    await firstRunning;
    await transcriber.update(1, [thumb('a3')], capture);

    expect(priorOf(inputs)).toEqual([[], [], ['a1', 'a2']]);
  });

  it('整頁都 unreadable 的頁（話末推薦縮圖、空白頁）不佔名額：往前補到有句子的頁', async () => {
    const inputs: TranslateInput[] = [];
    const translator = translatorWithNotes([], inputs);
    const empty = new Set(['a3', 'a4']);
    const { transcriber } = setup({
      analyze: analyzeByAnchor,
      getTranslator: () => ({
        ...translator,
        async translatePage(input) {
          const output = await value(translator.translatePage(input));
          if (!empty.has(input.items[0]!.原文)) return ok(output);
          return ok({ ...output, items: output.items.map((i) => ({ ...i, 譯文: '', unreadable: true })) });
        },
      }),
    });

    for (const anchor of ['a1', 'a2', 'a3', 'a4', 'a5']) await transcriber.update(1, [thumb(anchor)], capture);

    expect(inputs.at(-1)!.priorPages.map((p) => p[0]?.原文)).toEqual(['a1', 'a2']);
  });

  it('同一批裡在前的頁翻完才知道是空白頁：送出時略過，不送空頁', async () => {
    const inputs: TranslateInput[] = [];
    const translator = translatorWithNotes([], inputs);
    const { transcriber } = setup({
      analyze: analyzeByAnchor,
      getTranslator: () => ({
        ...translator,
        async translatePage(input) {
          const output = await value(translator.translatePage(input));
          if (input.items[0]!.原文 !== 'a2') return ok(output);
          return ok({ ...output, items: output.items.map((i) => ({ ...i, 譯文: '', unreadable: true })) });
        },
      }),
    });

    await transcriber.update(1, [thumb('a1')], capture);
    // Spread：右頁 a2 是空白頁
    await transcriber.update(1, [thumb('a2'), thumb('a3')], capture);

    expect(inputs.at(-1)!.priorPages.map((p) => p[0]?.原文)).toEqual(['a1']);
  });

  it('跳過 unreadable 的句子', async () => {
    const inputs: TranslateInput[] = [];
    const translator = translatorWithNotes([], inputs);
    const { transcriber } = setup({
      analyze: analyzeByAnchor,
      getTranslator: () => ({
        ...translator,
        async translatePage(input) {
          const output = await value(translator.translatePage(input));
          return ok({ ...output, items: output.items.map((i) => (i.id === 'l1' ? { ...i, 譯文: '', unreadable: true } : i)) });
        },
      }),
    });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.update(1, [thumb('a2')], capture);

    expect(inputs[1]!.priorPages).toEqual([[{ kind: 'balloon', 原文: 'a1', 譯文: '譯-b1' }]]);
  });

  it('Series 換了就清空；同一部 Series 同 origin 重新整理（換話）保留；停止就忘掉', async () => {
    const inputs: TranslateInput[] = [];
    let seriesId = 'series-1';
    const { transcriber } = setup({ analyze: analyzeByAnchor, getSeriesId: async () => seriesId, getTranslator: () => translatorWithNotes([], inputs) });

    await transcriber.update(1, [thumb('a1')], capture);
    transcriber.resetPages(1);
    await transcriber.update(1, [thumb('a2')], capture);
    seriesId = 'series-2';
    await transcriber.update(1, [thumb('a3')], capture);
    transcriber.clear(1);
    await transcriber.update(1, [thumb('a4')], capture);

    expect(priorOf(inputs)).toEqual([[], ['a1'], [], []]);
  });

  describe('換網址後重猜作品（#186）：Series 還在猜時排的頁', () => {
    /** 先在 series-1 看完 a1、a2，再換網址：之後的 getSeriesId 卡住，直到 decide(seriesId)。 */
    async function navigated() {
      const inputs: TranslateInput[] = [];
      let pending = false;
      let decided: Promise<string> = Promise.resolve('series-1');
      let decide!: (seriesId: string) => void;
      const { transcriber } = setup({
        analyze: analyzeByAnchor,
        getSeriesId: () => decided,
        isSeriesPending: () => pending,
        getTranslator: () => translatorWithNotes([], inputs),
      });
      for (const anchor of ['a1', 'a2']) await transcriber.update(1, [thumb(anchor)], capture);
      pending = true;
      decided = new Promise<string>((r) => (decide = r));
      return {
        inputs,
        transcriber,
        decide(seriesId: string) {
          pending = false;
          decide(seriesId);
        },
      };
    }

    it('猜到另一部 Series：第一頁不帶上一部的頁（#222）', async () => {
      const { inputs, transcriber, decide } = await navigated();

      const done = transcriber.update(1, [thumb('a3')], capture);
      decide('series-2');
      await done;
      await transcriber.update(1, [thumb('a4')], capture);

      expect(priorOf(inputs)).toEqual([[], ['a1'], [], ['a3']]);
    });

    it('猜到同一部 Series：照樣帶前面看過的頁', async () => {
      const { inputs, transcriber, decide } = await navigated();

      const done = transcriber.update(1, [thumb('a3')], capture);
      decide('series-1');
      await done;

      expect(priorOf(inputs)).toEqual([[], ['a1'], ['a1', 'a2']]);
    });
  });

  it('沒有 Series 時不帶（分不出前頁是不是同一部作品）', async () => {
    const inputs: TranslateInput[] = [];
    const { transcriber } = setup({ analyze: analyzeByAnchor, getSeriesId: async () => undefined, getTranslator: () => translatorWithNotes([], inputs) });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.update(1, [thumb('a2')], capture);

    expect(priorOf(inputs)).toEqual([[], []]);
  });

  it('每個 tab 各自記', async () => {
    const inputs: TranslateInput[] = [];
    const { transcriber } = setup({ analyze: analyzeByAnchor, getTranslator: () => translatorWithNotes([], inputs) });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.update(2, [thumb('a2')], capture);

    expect(priorOf(inputs)).toEqual([[], []]);
  });

  it('重新翻譯：同樣帶這頁之前最近看過的頁，含同一批裡在前的頁', async () => {
    const inputs: TranslateInput[] = [];
    const { transcriber } = setup({ analyze: analyzeByAnchor, getTranslator: () => translatorWithNotes([], inputs) });
    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.update(1, [thumb('a2'), thumb('a3')], capture);

    await transcriber.translate(1, HASHES.a3);

    expect(priorOf(inputs).at(-1)).toEqual(['a1', 'a2']);
  });
});

describe('Spread（#35）', () => {
  const RIGHT = { x: 0.5, y: 0, w: 0.5, h: 1 };
  const LEFT = { x: 0, y: 0, w: 0.5, h: 1 };
  /** 同一個 anchor 切出來的兩個 Page，依閱讀順序先右後左。 */
  const spread = (): PageThumb[] => [
    { ...thumb('a1', HASHES.a1), subRect: RIGHT },
    { ...thumb('a1', HASHES.a2), subRect: LEFT },
  ];

  it('兩個 Page 各自帶 subRect 給本機流水線（同一個 anchor）', async () => {
    const { transcriber, deps } = setup();

    await transcriber.update(1, spread(), capture);

    expect(vi.mocked(deps.analyze).mock.calls.map(([request]) => [request.candidate.anchorId, request.subRect])).toEqual([
      ['a1', RIGHT],
      ['a1', LEFT],
    ]);
  });

  it('本機段忙著時翻到 Spread：兩頁依閱讀順序排，右頁先做', async () => {
    const gate = gatedAnalyze();
    const { transcriber } = setup({ analyze: gate.analyze });

    detach(transcriber.update(1, [thumb('a3')], capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await vi.waitFor(() => expect(gate.calls).toEqual(['a3']));
    detach(transcriber.update(1, spread(), capture), '翻頁：不等這一批做完，看佇列怎麼排');
    await flush();
    await gate.finishNext();
    await gate.finishNext();

    expect(gate.analyze.mock.calls.slice(1).map(([request]) => request.subRect)).toEqual([RIGHT, LEFT]);
  });

  it('右頁先送出 LLM，即使左頁的快取查詢先回來', async () => {
    const calls: TranslateInput[] = [];
    const cache = memoryCache();
    let releaseRight!: () => void;
    const rightLookup = new Promise<void>((resolve) => (releaseRight = resolve));
    const { transcriber } = setup({
      cache: {
        ...cache,
        async find(seriesId, pageHash) {
          if (pageHash === HASHES.a1) await rightLookup;
          return cache.find(seriesId, pageHash);
        },
      },
      // 原文標上是哪一頁，看送出 LLM 的順序
      analyze: async (request) => {
        const text = structuredClone(pageText);
        text.balloons[0]!.原文 = request.subRect === RIGHT ? '右' : '左';
        return text;
      },
      getTranslator: () => translatorReturning('譯', calls),
    });

    const running = transcriber.update(1, spread(), capture);
    await flush();
    releaseRight();
    await running;

    expect(calls.map((input) => input.items[0]!.原文)).toEqual(['右', '左']);
  });

  it('兩頁的 ② 拿到同一份 Notes 快照：右頁的變更在左頁送出前就套用了，左頁仍送右頁送出時的 Notes；左頁看不到的新增不變成建議', async () => {
    const notesInputs: NotesInput[] = [];
    const notes = memoryNotes([note('明日', '明天')]);
    let releaseLeft!: () => void;
    const leftAnalyzed = new Promise<void>((resolve) => (releaseLeft = resolve));
    const translator = translatorWithNotes([adds('今日', '今天'), adds('今日', '今兒', 'きょう')], [], notesInputs);
    const { transcriber } = setup({
      notes,
      getTranslator: () => translator,
      analyze: async (request) => {
        if (request.subRect === LEFT) await leftAnalyzed;
        return structuredClone(pageText);
      },
    });

    const running = transcriber.update(1, spread(), capture);
    await vi.waitFor(() => expect(notes.entries).toHaveLength(2));
    releaseLeft();
    await running;
    await transcriber.notesSettled();

    expect(notesInputs.map((i) => i.seriesNotes)).toEqual([[note('明日', '明天')], [note('明日', '明天')]]);
    // 套用仍依送出順序：右頁先贏。左頁的快照裡沒有右頁剛新增的條目，給不同譯名不算想改它：丟掉，空欄位照補
    expect(notes.entries).toEqual([note('明日', '明天'), note('今日', '今天', { 讀音: 'きょう' })]);
    expect(notes.suggestions).toEqual([]);
  });

  it('不同 anchor 的兩頁不共用快照：後送出的帶著前一頁套用後的 Notes', async () => {
    const inputs: TranslateInput[] = [];
    const notesInputs: NotesInput[] = [];
    const notes = memoryNotes();
    let releaseSecond!: () => void;
    const secondAnalyzed = new Promise<void>((resolve) => (releaseSecond = resolve));
    const translator = translatorWithNotes([adds('今日', '今天')], inputs, notesInputs);
    const { transcriber } = setup({
      notes,
      getTranslator: () => translator,
      analyze: async (request) => {
        if (request.candidate.anchorId === 'a2') await secondAnalyzed;
        return structuredClone(pageText);
      },
    });

    const running = transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    await vi.waitFor(() => expect(notes.entries).toHaveLength(1));
    releaseSecond();
    await running;
    await transcriber.notesSettled();

    expect(inputs.map((i) => i.seriesNotes)).toEqual([[], [note('今日', '今天')]]);
    expect(notesInputs.map((i) => i.seriesNotes)).toEqual([[], [note('今日', '今天')]]);
  });
});

describe('過時提示（#38）', () => {
  /** 用 Notes 裡「今日＝今天」翻好的快取。 */
  const cachedPage = (pageHash: string, more: Partial<PageTranslation> = {}): PageTranslation => ({
    ...structuredClone(pageText),
    seriesId: 'series-1',
    pageHash,
    usedNotes: [{ 原文: '今日', 譯文: '今天' }],
    model: 'claude-haiku-5-5',
    promptVersion: 'v2',
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, costUsd: 0 },
    latencyMs: 1,
    translatedAt: 0,
    ...more,
  });
  const staleOf = (pages: PageView[]) => pages.map((p) => (p.transcript.state === 'done' ? p.transcript.stale : p.transcript.state));

  it('快取命中時，這頁用到的條目譯文被改了：標成過時；只新增條目不算', async () => {
    const cache = memoryCache();
    cache.saved.push(cachedPage(HASHES.a1!), cachedPage(HASHES.a2!));
    const notes = memoryNotes([note('今日', '今兒', { locked: true }), note('明日', '明天')]);
    const { transcriber, published } = setup({ cache, notes });
    await transcriber.update(1, [thumb('a1')], capture);
    expect(staleOf(published.at(-1)!)).toEqual(['notes']);

    notes.entries = [note('今日', '今天'), note('明日', '明天'), note('ドン', '咚')];
    await transcriber.update(1, [thumb('a2')], capture);
    expect(staleOf(published.at(-1)!)).toEqual([undefined]);
  });

  it('模型或 prompt 版本跟目前的不同也標成過時；翻譯時寫進快取的是目前的 prompt 版本', async () => {
    const cache = memoryCache();
    cache.saved.push(cachedPage(HASHES.a1!, { promptVersion: 'v1' }));
    const version = { model: 'claude-haiku-5-5', promptVersion: 'v2' };
    const { transcriber, published } = setup({
      cache,
      notes: memoryNotes([note('今日', '今天')]),
      getTranslator: () => translatorReturning('譯'),
      translatorVersion: () => version,
    });

    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);

    expect(staleOf(published.at(-1)!)).toEqual(['version', undefined]);
    expect(cache.saved.find((t) => t.pageHash === HASHES.a2)?.promptVersion).toBe('v2');
  });

  it('API 回報的模型 ID 跟送出時的不同（例如帶日期）：快取記的是送出時的版本，之後命中不算過時', async () => {
    const cache = memoryCache();
    const version = { model: 'claude-haiku-5-5', promptVersion: 'v2' };
    const dated: Translator = {
      ...noNotes,
      async translatePage(input) {
        return ok({ ...(await value(translatorReturning('譯').translatePage(input))), model: 'claude-haiku-5-5-20261001' });
      },
    };
    const first = setup({ cache, notes: memoryNotes(), getTranslator: () => dated, translatorVersion: () => version });
    await first.transcriber.update(1, [thumb('a1')], capture);

    const second = setup({ cache, notes: memoryNotes(), getTranslator: () => dated, translatorVersion: () => version });
    await second.transcriber.update(1, [thumb('a1')], capture);

    expect(second.published.at(-1)![0]!.transcript).toMatchObject({ state: 'done', translation: { source: 'cache' } });
    expect(staleOf(second.published.at(-1)!)).toEqual([undefined]);
  });

  it('Notes 改了（notesChanged）：畫面上用到那個條目的頁馬上更新提示，改回來就消失', async () => {
    const notes = memoryNotes([note('今日', '今天')]);
    const { transcriber, published } = setup({ notes, getTranslator: () => translatorReturning('譯') });
    await transcriber.update(1, [thumb('a1')], capture);
    expect(staleOf(published.at(-1)!)).toEqual([undefined]);

    notes.entries = [note('今日', '今兒', { locked: true })];
    await transcriber.notesChanged('series-1');
    expect(staleOf(published.at(-1)!)).toEqual(['notes']);
    expect(staleOf(transcriber.get(1))).toEqual(['notes']);

    notes.entries = [note('今日', '今天', { locked: true })];
    await transcriber.notesChanged('series-1');
    expect(staleOf(published.at(-1)!)).toEqual([undefined]);
  });

  it('notesChanged 時快取讀不出來（IndexedDB 壞掉）：記錄錯誤，這頁當成快取沒命中、提示不變', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cache = memoryCache();
    const notes = memoryNotes([note('今日', '今天')]);
    const { transcriber } = setup({ cache, notes, getTranslator: () => translatorReturning('譯') });
    await transcriber.update(1, [thumb('a1')], capture);
    const blocked = new Error('database blocked');
    cache.find = async () => {
      throw blocked;
    };

    notes.entries = [note('今日', '今兒', { locked: true })];
    await transcriber.notesChanged('series-1');

    expect(staleOf(transcriber.get(1))).toEqual([undefined]);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('[sw]'), blocked);
    errors.mockRestore();
  });

  it('只重翻指定的那頁：命中快取的頁用快取裡的原文送出（不重跑 OCR），翻完不再過時、快取換成新的', async () => {
    const cache = memoryCache();
    cache.saved.push(cachedPage(HASHES.a1!), cachedPage(HASHES.a2!));
    const notes = memoryNotes([note('今日', '今兒', { locked: true })]);
    const calls: TranslateInput[] = [];
    const { transcriber, published, deps } = setup({ cache, notes, getTranslator: () => translatorReturning('新', calls) });
    await transcriber.update(1, [thumb('a1'), thumb('a2')], capture);
    expect(staleOf(published.at(-1)!)).toEqual(['notes', 'notes']);

    await transcriber.translate(1, HASHES.a1);

    expect(deps.analyze).not.toHaveBeenCalled();
    expect(calls.map((c) => c.items.map((i) => i.原文))).toEqual([['今日は', 'ドン']]);
    expect(calls[0]!.seriesNotes).toEqual([note('今日', '今兒', { locked: true })]);
    const [first, second] = published.at(-1)!;
    expect(first!.transcript).toMatchObject({ state: 'done', translation: { source: 'translated' } });
    expect(staleOf([first!, second!])).toEqual([undefined, 'notes']);
    expect(cache.saved.find((t) => t.pageHash === HASHES.a1)!.usedNotes).toEqual([{ 原文: '今日', 譯文: '今兒' }]);
  });

  it('updateNotes：人的修改寫進 Notes，畫面上用到那個條目的頁馬上標成過時', async () => {
    const notes = memoryNotes([note('今日', '今天')]);
    const { transcriber, published } = setup({ notes, getTranslator: () => translatorReturning('譯') });
    await transcriber.update(1, [thumb('a1')], capture);

    await transcriber.updateNotes('series-1', (current) => ({ ...current, entries: editEntry(current.entries, '今日', { 譯文: '今兒' }) }));

    expect(notes.entries).toEqual([note('今日', '今兒', { locked: true })]);
    expect(staleOf(published.at(-1)!)).toEqual(['notes']);
  });
});

describe('直式捲動的長 Page（spec #142）', () => {
  /** 長 Page 上的一個 Balloon，Page 座標。 */
  const balloonAt = (y: number, 原文: string): PageText['balloons'][number] => ({
    ...pageText.balloons[0]!,
    balloonBbox: { x: 0.1, y, w: 0.3, h: 0.05 },
    textBbox: { x: 0.15, y, w: 0.2, h: 0.05 },
    原文,
  });
  const sliceText = (...balloons: PageText['balloons']): PageText => ({ balloons: balloons.map((b, i) => ({ ...b, id: `b${i + 1}`, order: i + 1 })), looseText: [] });

  /** 長 canvas 捲到 Page 的 top～top+0.3 這一截；stripes 是這一截裡的橫條（第幾條＝hash 表裡的位置）。 */
  const longThumb = (anchorId: string, top: number, stripes: [number, string][]): PageThumb => ({
    anchorId,
    rect: { x: 0, y: -top * 2000, width: 400, height: 2000 },
    visible: { x: 0, y: 0, width: 400, height: 600 },
    thumbnail: `data:${anchorId}`,
    pageHash: stripes[0]?.[1] ?? '',
    stripes: stripes.map(([index, hash]) => ({ index, hash })),
  });

  it('每一截新收的 Line 併進同一個 Page，只翻新收的；下一截帶著已收 Line 的外框送去辨識', async () => {
    const calls: TranslateInput[] = [];
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.4, 'した')));
    const { transcriber, published } = setup({ analyze, getTranslator: () => translatorReturning('譯', calls) });

    await transcriber.update(1, [longThumb('a1', 0, [[0, HASHES.a1!], [1, HASHES.a2!]])], capture);
    await transcriber.update(1, [longThumb('a1', 0.3, [[3, HASHES.a3!]])], capture);

    expect(calls.map((c) => c.items.map((i) => [i.id, i.原文]))).toEqual([[['b1', 'うえ']], [['b2', 'した']]]);
    expect(analyze.mock.calls[1]![0].collected).toEqual([balloonAt(0.1, '').balloonBbox]);
    const pages = published.at(-1)!;
    expect(pages).toHaveLength(1);
    const { transcript } = pages[0]!;
    expect(transcript.state === 'done' && transcript.text.balloons.map((b) => [b.原文, b.譯文, b.order])).toEqual([
      ['うえ', '譯-b1', 1],
      ['した', '譯-b2', 2],
    ]);
  });

  it('同一個 Page 前面翻好的段算一頁 Prior Pages（在 2 頁上限內，放在最後）', async () => {
    const calls: TranslateInput[] = [];
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'まえ1')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'まえ2')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.4, 'なか')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.7, 'した')));
    const { transcriber } = setup({ analyze, getTranslator: () => translatorReturning('譯', calls) });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.update(1, [thumb('a2')], capture);
    await transcriber.update(1, [longThumb('a3', 0, [[0, HASHES.a3!]])], capture);
    await transcriber.update(1, [longThumb('a3', 0.3, [[3, HASHES.a4!]])], capture);
    await transcriber.update(1, [longThumb('a3', 0.6, [[5, HASHES.a5!]])], capture);

    expect(calls.map((c) => c.priorPages.map((p) => p.map((l) => l.原文)))).toEqual([
      [],
      [['まえ1']],
      [['まえ1'], ['まえ2']],
      [['まえ2'], ['うえ']],
      [['まえ2'], ['うえ', 'なか']],
    ]);
    expect(calls[3]!.priorPages[1]).toEqual([{ kind: 'balloon', 原文: 'うえ', 譯文: '譯-b1' }]);
  });

  it('Hosted Translation 的接續：後面的段帶這一頁的 usageRecordId；重新翻譯整個 Page 不帶，之後的段改帶它回的', async () => {
    const calls: TranslateInput[] = [];
    // Worker 回的是這一頁扣頁那次的紀錄 id：接續的回原本的，不帶的（扣一頁）回新的
    let records = 0;
    const base = translatorReturning('譯', calls);
    const translator: Translator = {
      ...base,
      async translatePage(input) {
        return ok({ ...(await value(base.translatePage(input))), usageRecordId: input.pageUsageRecordId ?? ++records });
      },
    };
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.4, 'なか')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.7, 'した')));
    const { transcriber } = setup({ analyze, getTranslator: () => translator });

    await transcriber.update(1, [longThumb('a1', 0, [[0, HASHES.a1!]])], capture);
    await transcriber.update(1, [longThumb('a1', 0.3, [[3, HASHES.a3!]])], capture);
    // 翻好的頁只能單頁重翻（過時提示的「重新翻譯」）
    await transcriber.translate(1, transcriber.get(1)[0]!.pageHash);
    await transcriber.update(1, [longThumb('a1', 0.6, [[5, HASHES.a5!]])], capture);

    expect(calls.map((c) => [c.items.length, c.pageUsageRecordId])).toEqual([
      [1, undefined],
      [1, 1],
      [2, undefined],
      [1, 2],
    ]);
  });

  it('重新翻譯：別截收過的 Line 丟掉，只重收畫面上這一截、扣一頁（不帶 usageRecordId）並蓋掉快取；之後捲到的截接續新的那次', async () => {
    const calls: TranslateInput[] = [];
    let records = 0;
    const base = translatorReturning('譯', calls);
    const translator: Translator = {
      ...base,
      async translatePage(input) {
        return ok({ ...(await value(base.translatePage(input))), usageRecordId: input.pageUsageRecordId ?? ++records });
      },
    };
    const cache = memoryCache();
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.4, 'なか')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.4, 'なか2')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.7, 'した')));
    const { transcriber } = setup({ cache, analyze, getTranslator: () => translator });
    await transcriber.update(1, [longThumb('a1', 0, [[0, HASHES.a1!]])], capture);
    await transcriber.update(1, [longThumb('a1', 0.3, [[3, HASHES.a3!]])], capture);

    transcriber.retranslate(1);
    await transcriber.update(1, [longThumb('a1', 0.3, [[3, HASHES.a3!]])], capture);

    expect(analyze.mock.calls[2]![0].collected).toEqual([]);
    expect(cache.saved).toHaveLength(1);
    expect(cache.saved[0]!.balloons.map((b) => b.原文)).toEqual(['なか2']);

    await transcriber.update(1, [longThumb('a1', 0.6, [[5, HASHES.a5!]])], capture);
    expect(calls.map((c) => [c.items.map((i) => i.原文), c.pageUsageRecordId])).toEqual([
      [['うえ'], undefined],
      [['なか'], 1],
      [['なか2'], undefined],
      [['した'], 2],
    ]);
  });

  it('扣頁紀錄存進快取：重新整理（或 SW 被回收）後接續照樣帶原本的 usageRecordId，扣頁超過 1 小時就不帶', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const calls: TranslateInput[] = [];
      let records = 0;
      const base = translatorReturning('譯', calls);
      const translator: Translator = {
        ...base,
        async translatePage(input) {
          return ok({ ...(await value(base.translatePage(input))), usageRecordId: input.pageUsageRecordId ?? ++records });
        },
      };
      const cache = memoryCache();
      const analyze = vi
        .fn<(request: AnalyzeRequest) => Promise<PageText>>()
        .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'うえ')))
        .mockResolvedValueOnce(sliceText(balloonAt(0.4, 'なか')))
        .mockResolvedValueOnce(sliceText(balloonAt(0.7, 'した')));
      const scan = async (anchorId: string, top: number, stripes: [number, string][]) => {
        // 每次都是新的 transcriber：記憶體裡什麼都沒有，只剩快取
        const { transcriber } = setup({ cache, analyze, getTranslator: () => translator });
        await transcriber.update(1, [longThumb(anchorId, top, stripes)], capture);
      };

      vi.setSystemTime(0);
      await scan('a1', 0, [[0, HASHES.a1!]]);
      vi.setSystemTime(59 * 60_000);
      await scan('a8', 0.3, [[0, HASHES.a1!], [3, HASHES.a3!]]);
      vi.setSystemTime(61 * 60_000);
      await scan('a9', 0.6, [[3, HASHES.a3!], [5, HASHES.a5!]]);

      expect(calls.map((c) => c.pageUsageRecordId)).toEqual([undefined, 1, undefined]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('同一截再出現（例如覆蓋層畫好後再掃一次）不重新辨識', async () => {
    const { transcriber, deps } = setup();
    await transcriber.update(1, [longThumb('a1', 0, [[0, HASHES.a1!]])], capture);
    await transcriber.update(1, [longThumb('a1', 0, [[0, HASHES.a1!]])], capture);
    expect(deps.analyze).toHaveBeenCalledTimes(1);
  });

  it('快取存整個 Page 的 Line 與看過的橫條；重新整理後任何一條橫條對得上就命中，沒有新的 Line 就不翻譯', async () => {
    const cache = memoryCache();
    const calls: TranslateInput[] = [];
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.4, 'した')))
      .mockResolvedValue({ balloons: [], looseText: [] });
    const { transcriber, published } = setup({ cache, analyze, getTranslator: () => translatorReturning('譯', calls) });
    await transcriber.update(1, [longThumb('a1', 0, [[0, HASHES.a1!]])], capture);
    await transcriber.update(1, [longThumb('a1', 0.3, [[3, HASHES.a3!]])], capture);
    expect(cache.saved).toHaveLength(1);
    expect(cache.saved[0]!.balloons.map((b) => b.原文)).toEqual(['うえ', 'した']);
    expect(cache.saved[0]!.stripes).toEqual([
      { index: 0, hash: HASHES.a1 },
      { index: 3, hash: HASHES.a3 },
    ]);

    // 重新整理：anchor 換了，只靠橫條認
    transcriber.resetPages(1);
    await transcriber.update(1, [longThumb('a9', 0.3, [[3, HASHES.a3!]])], capture);

    expect(calls).toHaveLength(2);
    expect(analyze.mock.calls[2]![0].collected).toHaveLength(2);
    const { transcript } = published.at(-1)![0]!;
    expect(transcript).toMatchObject({ state: 'done', translated: true, translation: { source: 'cache' } });
    expect(transcript.state === 'done' && transcript.text.balloons.map((b) => b.譯文)).toEqual(['譯-b1', '譯-b2']);
  });

  it('看不到任何有內容的橫條、anchor 也還沒認出 Page 時，先不處理', async () => {
    const { transcriber, published, deps } = setup();
    await transcriber.update(1, [longThumb('a1', 0, [])], capture);
    expect(deps.analyze).not.toHaveBeenCalled();
    expect(published.at(-1)).toEqual([]);
  });
});

describe('OCR 用 Series Notes 的名字修形近字（#228）', () => {
  const entry = (原文: string, seriesId = 'series-1'): NotesEntry => ({ seriesId, 原文, 讀音: '', 譯文: 原文, 類別: '人名', locked: false });

  it('本機流水線的請求帶這部 Series 的 Notes 原文，別部 Series 的不帶', async () => {
    const { transcriber, deps } = setup({ notes: memoryNotes([entry('桜井'), entry('柏木'), entry('別人', 'series-2')]) });

    await transcriber.update(1, [thumb('a1')], capture);

    expect(vi.mocked(deps.analyze).mock.calls.map(([request]) => request.notesNames)).toEqual([['桜井', '柏木']]);
  });

  it('Series 還在猜時先跑的 OCR 拿不到 Notes，不帶名字', async () => {
    let decide!: (seriesId: string) => void;
    const decided = new Promise<string>((r) => (decide = r));
    const { transcriber, deps } = setup({ getSeriesId: () => decided, isSeriesPending: () => true, notes: memoryNotes([entry('桜井')]) });

    const done = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(deps.analyze).toHaveBeenCalledTimes(1));
    decide('series-1');
    await done;

    expect(vi.mocked(deps.analyze).mock.calls[0]![0].notesNames).toBeUndefined();
  });
});

describe('直式排版的一串與 Strip（#282）', () => {
  const VIEW = 600;
  const balloonAt = (y: number, 原文: string): PageText['balloons'][number] => ({
    ...pageText.balloons[0]!,
    balloonBbox: { x: 0.1, y, w: 0.3, h: 0.05 },
    textBbox: { x: 0.15, y, w: 0.2, h: 0.05 },
    原文,
  });
  const sliceText = (...balloons: PageText['balloons']): PageText => ({ balloons: balloons.map((b, i) => ({ ...b, id: `b${i + 1}`, order: i + 1 })), looseText: [] });

  /**
   * 一串裡高 1000 的元素，上緣在畫面的 y；可見範圍是 0～600，整串看得到的範圍就是整個可見範圍。
   * junctionAbove：跟上面那個元素的交界出現在截圖上時量到的樣子。
   */
  const member = (anchorId: string, y: number, hash: string, junctionAbove?: PageThumb['junctionAbove']): PageThumb => {
    const top = Math.max(0, y);
    return {
      anchorId,
      rect: { x: 0, y, width: 400, height: 1000 },
      visible: { x: 0, y: top, width: 400, height: Math.min(VIEW, y + 1000) - top },
      thumbnail: `data:${anchorId}`,
      pageHash: hash,
      stripes: [{ index: 0, hash }],
      column: { id: 'c1', region: { x: 0, y: 0, width: 400, height: VIEW }, cutTop: true, cutBottom: true },
      ...(junctionAbove ? { junctionAbove } : {}),
    };
  };

  /** Worker 的 Strip 計費：照句數累計，回這一串第一筆的 id；不是 Strip 的請求照長 Page 的接續。 */
  function hostedTranslator(calls: TranslateInput[]): Translator {
    const base = translatorReturning('譯', calls);
    let records = 0;
    const chains = new Map<number, number>();
    return {
      ...base,
      async translatePage(input) {
        const output = await value(base.translatePage(input));
        if (!input.strip) return ok({ ...output, usageRecordId: input.pageUsageRecordId ?? ++records });
        const root = input.stripUsageRecordId !== undefined && chains.has(input.stripUsageRecordId) ? input.stripUsageRecordId : ++records;
        const lines = (chains.get(root) ?? 0) + input.items.length;
        chains.set(root, lines);
        return ok({ ...output, usageRecordId: root, strip: { lines, pages: Math.ceil(lines / 8) } });
      },
    };
  }

  it('一串裡的元素送去辨識的是整串看得到的範圍；捲動後帶上一次的截圖與捲了多少，讓 offscreen 拼接被切到的框', async () => {
    const analyze = vi.fn<(request: AnalyzeRequest) => Promise<PageText>>().mockResolvedValue({ balloons: [], looseText: [] });
    const { transcriber } = setup({ analyze });
    const first: Capture = { ...capture, screenshot: 'data:first' };
    const second: Capture = { ...capture, screenshot: 'data:second' };

    await transcriber.update(1, [member('a1', -500, HASHES.a1!), member('a2', 500, HASHES.a2!)], first);
    // 讀者往下捲了 300
    await transcriber.update(1, [member('a1', -800, HASHES.a1!), member('a2', 200, HASHES.a2!)], second);

    const requests = analyze.mock.calls.map(([r]) => r);
    expect(requests.map((r) => [r.candidate.anchorId, r.candidate.visible, r.column?.cutTop, r.column?.cutBottom])).toEqual([
      ['a1', { x: 0, y: 0, width: 400, height: VIEW }, true, true],
      ['a2', { x: 0, y: 0, width: 400, height: VIEW }, true, true],
      ['a1', { x: 0, y: 0, width: 400, height: VIEW }, true, true],
      ['a2', { x: 0, y: 0, width: 400, height: VIEW }, true, true],
    ]);
    expect(requests.slice(0, 2).map((r) => r.column?.previous)).toEqual([undefined, undefined]);
    for (const request of requests.slice(2))
      expect(request.column?.previous).toEqual({
        screenshot: 'data:first',
        frameMark: 0,
        viewport: capture.viewport,
        region: { x: 0, y: 0, width: 400, height: VIEW },
        cutTop: true,
        cutBottom: true,
        dy: 300,
      });
  });

  it('同一個位置又截了一次：不拼接，下一次捲動還是跟捲動前那次拼', async () => {
    const analyze = vi.fn<(request: AnalyzeRequest) => Promise<PageText>>().mockResolvedValue({ balloons: [], looseText: [] });
    const { transcriber } = setup({ analyze });

    await transcriber.update(1, [member('a1', -500, HASHES.a1!)], { ...capture, screenshot: 'data:first' });
    await transcriber.update(1, [member('a1', -500, HASHES.a1!)], { ...capture, screenshot: 'data:again' });
    await transcriber.update(1, [member('a1', -600, HASHES.a1!)], { ...capture, screenshot: 'data:third' });

    expect(analyze.mock.calls.map(([r]) => r.column?.previous?.screenshot)).toEqual([undefined, 'data:first']);
  });

  it('真的頁疊成直式（交界接不起來）：每個元素照長 Page 計費，接續帶自己那一頁的 usageRecordId，不通知 Strip', async () => {
    const calls: TranslateInput[] = [];
    const strips: unknown[] = [];
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.6, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'した')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.9, 'うえ2')))
      .mockResolvedValue({ balloons: [], looseText: [] });
    const translator = hostedTranslator(calls);
    const { transcriber } = setup({ analyze, getTranslator: () => translator, publish: (_tabId, _pages, strip) => strips.push(strip) });

    await transcriber.update(1, [member('a1', -500, HASHES.a1!), member('a2', 500, HASHES.a2!, 'break')], capture);
    await transcriber.update(1, [member('a1', -800, HASHES.a1!), member('a2', 200, HASHES.a2!, 'blank')], capture);

    expect(calls.map((c) => [c.items[0]!.原文, c.strip, c.pageUsageRecordId])).toEqual([
      ['うえ', undefined, undefined],
      ['した', undefined, undefined],
      ['うえ2', undefined, 1],
    ]);
    expect(strips.every((s) => s === undefined)).toBe(true);
  });

  it('看到接得起來的交界就是 Strip：之後的翻譯照句數計頁，接著同一串累計，並告訴 side panel 目前計了幾句、幾頁', async () => {
    const calls: TranslateInput[] = [];
    const strips: unknown[] = [];
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.6, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.1, 'した'), balloonAt(0.2, 'した2')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.9, 'うえ2')))
      .mockResolvedValue({ balloons: [], looseText: [] });
    const translator = hostedTranslator(calls);
    const { transcriber } = setup({ analyze, getTranslator: () => translator, publish: (_tabId, _pages, strip) => strips.push(strip) });

    await transcriber.update(1, [member('a1', -500, HASHES.a1!), member('a2', 500, HASHES.a2!, 'continuous')], capture);
    await transcriber.update(1, [member('a1', -800, HASHES.a1!), member('a2', 200, HASHES.a2!)], capture);

    expect(calls.map((c) => [c.items.map((i) => i.原文), c.strip, c.stripUsageRecordId, c.pageUsageRecordId])).toEqual([
      [['うえ'], true, undefined, undefined],
      [['した', 'した2'], true, 1, undefined],
      [['うえ2'], true, 1, undefined],
    ]);
    expect(strips[0]).toEqual({ lines: 0, pages: 0 });
    expect(strips.at(-1)).toEqual({ lines: 4, pages: 1 });
    expect(transcriber.getStrip(1)).toEqual({ lines: 4, pages: 1 });
  });

  it('認定 Strip 之前照一個元素一頁扣的不動；認定之後才改照句數', async () => {
    const calls: TranslateInput[] = [];
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.6, 'うえ')))
      .mockResolvedValueOnce(sliceText(balloonAt(0.9, 'うえ2')))
      .mockResolvedValue({ balloons: [], looseText: [] });
    const translator = hostedTranslator(calls);
    const { transcriber } = setup({ analyze, getTranslator: () => translator });

    // 交界還沒出現在畫面上
    await transcriber.update(1, [member('a1', 0, HASHES.a1!)], capture);
    await transcriber.update(1, [member('a1', -500, HASHES.a1!), member('a2', 500, HASHES.a2!, 'continuous')], capture);

    expect(calls.map((c) => [c.items[0]!.原文, c.strip, c.stripUsageRecordId, c.pageUsageRecordId])).toEqual([
      ['うえ', undefined, undefined, undefined],
      ['うえ2', true, undefined, undefined],
    ]);
  });

  it('Strip 的累計存進每個元素的快取：重新整理（或 SW 被回收）後從快取認出是 Strip，接著同一串累計', async () => {
    const calls: TranslateInput[] = [];
    const translator = hostedTranslator(calls);
    const analyze = vi
      .fn<(request: AnalyzeRequest) => Promise<PageText>>()
      .mockResolvedValueOnce(sliceText(balloonAt(0.6, 'うえ')))
      .mockResolvedValueOnce({ balloons: [], looseText: [] })
      .mockResolvedValueOnce(sliceText(balloonAt(0.9, 'うえ2')))
      .mockResolvedValue({ balloons: [], looseText: [] });
    const { transcriber, deps } = setup({ analyze, getTranslator: () => translator });
    await transcriber.update(1, [member('a1', -500, HASHES.a1!), member('a2', 500, HASHES.a2!, 'continuous')], capture);
    expect((deps.cache as ReturnType<typeof memoryCache>).saved[0]!.strip).toMatchObject({ usageRecordId: 1, lines: 1, pages: 1 });

    transcriber.resetPages(1);
    // 重新整理後交界不在畫面上，anchor 與這一串的 id 也都換了
    const again = { ...member('b1', -700, HASHES.a1!), column: { ...member('b1', -700, HASHES.a1!).column!, id: 'c9' } };
    await transcriber.update(1, [again], capture);

    expect(calls.at(-1)).toMatchObject({ strip: true, stripUsageRecordId: 1 });
    expect(transcriber.getStrip(1)).toEqual({ lines: 2, pages: 1 });
  });

  it('快取裡 #282 之前被交界切成兩半的 Line 不要：這一截辨識時不拿它們擋完整的框，收到的那一句照常翻譯', async () => {
    const calls: TranslateInput[] = [];
    const cache = memoryCache();
    const half = { ...balloonAt(0.705, 'はんぶん'), balloonBbox: { x: 0.27, y: 0.705, w: 0.49, h: 0.295 }, unreadable: true };
    await cache.save({
      balloons: [half],
      looseText: [],
      seriesId: 'series-1',
      pageHash: HASHES.a1!,
      stripes: [{ index: 0, hash: HASHES.a1! }],
      usedNotes: [],
      model: 'claude-haiku-5-5',
      promptVersion: '',
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      latencyMs: 0,
      translatedAt: 0,
    });
    const whole = { ...balloonAt(0.705, 'ぜんぶ'), balloonBbox: { x: 0.27, y: 0.705, w: 0.49, h: 0.52 } };
    const analyze = vi.fn<(request: AnalyzeRequest) => Promise<PageText>>().mockResolvedValueOnce(sliceText(whole));
    const { transcriber, published } = setup({ analyze, cache, getTranslator: () => translatorReturning('譯', calls) });

    await transcriber.update(1, [member('a1', -500, HASHES.a1!)], capture);

    expect(analyze.mock.calls[0]![0].collected).toEqual([]);
    expect(calls.map((c) => c.items.map((i) => i.原文))).toEqual([['ぜんぶ']]);
    const { transcript } = published.at(-1)![0]!;
    expect(transcript.state === 'done' && transcript.text.balloons.map((b) => b.原文)).toEqual(['ぜんぶ']);
  });
});

describe('Page 上的外圈（#285、#283）', () => {
  /** 等 release() 才回應的 Translator。 */
  function gatedTranslator() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = translatorReturning('譯');
    const translator: Translator = { ...base, translatePage: async (input) => (await gate, base.translatePage(input)) };
    return { translator, release };
  }

  const longThumb = (top: number, hash: string): PageThumb => ({
    anchorId: 'a1',
    rect: { x: 0, y: -top * 2000, width: 400, height: 2000 },
    visible: { x: 0, y: 0, width: 400, height: 600 },
    thumbnail: 'data:a1',
    pageHash: hash,
    stripes: [{ index: Math.round(top * 20), hash }],
  });
  const balloonAt = (y: number, 原文: string): PageText => ({
    balloons: [{ ...pageText.balloons[0]!, balloonBbox: { x: 0.1, y, w: 0.3, h: 0.05 }, textBbox: { x: 0.15, y, w: 0.2, h: 0.05 }, 原文 }],
    looseText: [],
  });
  const cutBox = (y: number): LineBox => ({ id: 'w1', kind: 'balloon', box: { x: 0.1, y, w: 0.3, h: 0.02 }, order: 1 });

  it('送出翻譯到譯文回來之間，列出這次送去翻的句子；回來就不列', async () => {
    const { translator, release } = gatedTranslator();
    const { transcriber, published } = setup({ getTranslator: () => translator });

    const done = transcriber.update(1, [thumb('a1')], capture);
    await vi.waitFor(() => expect(published.at(-1)![0]!.translatingLines).toBeDefined());
    // 還在辨識時沒有：這時還不知道框在哪
    expect(published[0]![0]!.translatingLines).toBeUndefined();
    expect(published.at(-1)![0]!.translatingLines!.map((l) => [l.id, l.kind, l.order])).toEqual([
      ['b1', 'balloon', 1],
      ['l1', 'loose', 2],
    ]);

    release();
    await done;
    expect(published.at(-1)![0]!.translatingLines).toBeUndefined();
  });

  it('長 Page 只列這一截新收的句子，前面翻好的不列', async () => {
    const { translator, release } = gatedTranslator();
    const analyze = vi
      .fn<TranscriberDeps['analyze']>()
      .mockResolvedValueOnce(balloonAt(0.1, 'うえ'))
      .mockResolvedValueOnce(balloonAt(0.4, 'した'));
    const { transcriber, published } = setup({ analyze, getTranslator: () => translator });
    release();
    await transcriber.update(1, [longThumb(0, HASHES.a1!)], capture);

    await transcriber.update(1, [longThumb(0.3, HASHES.a2!)], capture);

    const sending = published.flatMap((pages) => pages.map((p) => p.translatingLines?.map((l) => l.box.y))).filter((ys) => ys !== undefined);
    expect(sending.at(-1)).toEqual([0.4]);
  });

  it('被可見範圍邊緣切到、先不收的框列成等待中；下一截辨識完整個換掉', async () => {
    const analyze = vi
      .fn<TranscriberDeps['analyze']>()
      .mockResolvedValueOnce({ ...balloonAt(0.1, 'うえ'), waiting: [cutBox(0.29)] })
      .mockResolvedValueOnce(balloonAt(0.29, 'した'));
    const { transcriber, published, deps } = setup({ analyze, getTranslator: () => translatorReturning('譯') });

    await transcriber.update(1, [longThumb(0, HASHES.a1!)], capture);
    expect(published.at(-1)![0]!.waitingLines).toEqual([cutBox(0.29)]);
    // 等待中的框不進逐字稿、也不進快取
    const { transcript } = published.at(-1)![0]!;
    expect(transcript.state === 'done' && transcript.text.balloons.map((b) => b.原文)).toEqual(['うえ']);
    expect((deps.cache as ReturnType<typeof memoryCache>).saved[0]).not.toHaveProperty('waiting');

    await transcriber.update(1, [longThumb(0.3, HASHES.a2!)], capture);
    expect(published.at(-1)![0]!.waitingLines).toBeUndefined();
  });
});

describe('用量紀錄的觀察欄位（#341）', () => {
  /** 每次 ① 與 ② 送出的觀察欄位。 */
  const observed = ({ seriesId, notesEntries, retranslation }: TranslateInput | NotesInput) => ({ seriesId, notesEntries, retranslation });

  it('① 與 ② 都帶作品 ID 與這部作品目前的 Notes 總條數；第一次翻譯不是 Retranslation', async () => {
    const inputs: TranslateInput[] = [];
    const notesInputs: NotesInput[] = [];
    const translator = translatorWithNotes([], inputs, notesInputs);
    const { transcriber } = setup({ getTranslator: () => translator, notes: memoryNotes([note('明日', '明天'), note('今日', '今天')]) });

    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    expect([...inputs, ...notesInputs].map(observed)).toEqual([
      { seriesId: 'series-1', notesEntries: 2, retranslation: false },
      { seriesId: 'series-1', notesEntries: 2, retranslation: false },
    ]);
  });

  it('側邊欄的「重新翻譯」：重新來過的 ① 與 ② 是 Retranslation', async () => {
    const inputs: TranslateInput[] = [];
    const notesInputs: NotesInput[] = [];
    const { transcriber } = setup({ getTranslator: () => translatorWithNotes([], inputs, notesInputs) });
    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    transcriber.retranslate(1);
    await transcriber.update(1, [thumb('a1')], capture);
    await transcriber.notesSettled();

    expect(inputs.map((i) => i.retranslation)).toEqual([false, true]);
    expect(notesInputs.map((i) => i.retranslation)).toEqual([false, true]);
  });

  it('過時提示的「重新翻譯」重翻已經翻好的那一頁：是 Retranslation', async () => {
    const inputs: TranslateInput[] = [];
    const { transcriber } = setup({ getTranslator: () => translatorReturning('譯', inputs) });
    await transcriber.update(1, [thumb('a1')], capture);

    await transcriber.translate(1, transcriber.get(1)[0]!.pageHash);

    expect(inputs.map((i) => i.retranslation)).toEqual([false, true]);
  });

  it('翻譯失敗後按「重試」：那頁還沒翻好過，不是 Retranslation', async () => {
    const inputs: TranslateInput[] = [];
    let translator: Translator = { ...noNotes, translatePage: async () => Promise.reject(new Error('Claude API 500：boom')) };
    const { transcriber } = setup({ getTranslator: () => translator });
    await transcriber.update(1, [thumb('a1')], capture);

    translator = translatorReturning('譯', inputs);
    await transcriber.translate(1, transcriber.get(1)[0]!.pageHash);

    expect(inputs.map((i) => i.retranslation)).toEqual([false]);
  });
});
