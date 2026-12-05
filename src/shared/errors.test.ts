import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { detach, fromFailure, ignoreFailure, installErrorBoundary, readerMessage, toFailure } from './errors.ts';

/** 等所有已排進去的 Promise callback 跑完。 */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 跨 context 的訊息會被序列化，Failure 要經得起這一趟。 */
const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('toFailure → fromFailure', () => {
  it('來回轉換保留 name、message、stack', () => {
    const original = new TypeError('讀不到 width');

    const restored = fromFailure(overTheWire(toFailure(original)));

    expect(restored).toBeInstanceOf(Error);
    expect(restored.name).toBe('TypeError');
    expect(restored.message).toBe('讀不到 width');
    expect(restored.stack).toBe(original.stack);
  });

  it.each([
    ['字串', '連線中斷', '連線中斷'],
    ['undefined', undefined, 'undefined'],
    ['物件', { code: 42 }, '{"code":42}'],
  ])('不是 Error 的值（%s）也能轉換，message 看得出原本的值', (_label, thrown, message) => {
    const failure = overTheWire(toFailure(thrown));

    expect(failure).toEqual({ kind: 'unexpected', name: 'NonError', message });
    expect(fromFailure(failure).message).toBe(message);
  });

  it('別的 realm 傳來、instanceof 認不出的 Error 也照樣保留 name 與 stack', () => {
    const foreign = { name: 'DbBlockedError', message: '資料庫被舊分頁擋住', stack: 'DbBlockedError: 資料庫被舊分頁擋住\n    at open' };

    expect(toFailure(foreign)).toEqual({ kind: 'unexpected', ...foreign });
  });

  it('沒有 stack 的 Failure 還原後，stack 不會指到還原它的這一行', () => {
    const restored = fromFailure({ kind: 'unexpected', name: 'RangeError', message: '超出範圍' });

    expect(restored.stack).toBe('RangeError: 超出範圍');
  });
});

describe('detach', () => {
  let consoleError: MockInstance<typeof console.error>;
  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => consoleError.mockRestore());

  it('Promise reject 時記錄錯誤，記錄裡看得到 label 與原本的錯誤', async () => {
    const boom = new Error('IndexedDB 打不開');

    detach(Promise.reject(boom), '更新快取');
    await settled();

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0]?.join(' ')).toContain('更新快取');
    expect(consoleError.mock.calls[0]).toContain(boom);
  });

  it('Promise resolve 時不記錄任何東西', async () => {
    detach(Promise.resolve('ok'), '更新快取');
    await settled();

    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe('ignoreFailure', () => {
  it('吞掉 reject，拿到 undefined', async () => {
    await expect(ignoreFailure(Promise.reject(new Error('分頁已經關了')), '分頁關了就不用通知')).resolves.toBeUndefined();
  });

  it('成功時照樣拿到值', async () => {
    await expect(ignoreFailure(Promise.resolve({ ok: true }), '後面的驗證會擋')).resolves.toEqual({ ok: true });
  });
});

describe('installErrorBoundary', () => {
  let consoleError: MockInstance<typeof console.error>;
  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => consoleError.mockRestore());

  /** 模擬一個 context 的全域物件（self／window）。 */
  const fakeGlobal = () => new EventTarget();

  it('沒人接的例外（error 事件）記錄成這個 context 的錯誤', () => {
    const target = fakeGlobal();
    installErrorBoundary('offscreen', target);
    const boom = new Error('模型載入失敗');

    target.dispatchEvent(Object.assign(new Event('error'), { error: boom, message: 'Uncaught Error: 模型載入失敗' }));

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls[0]?.join(' ')).toContain('[offscreen]');
    expect(consoleError.mock.calls[0]).toContain(boom);
  });

  it('沒人接的 rejection（unhandledrejection 事件）記錄成這個 context 的錯誤', () => {
    const target = fakeGlobal();
    installErrorBoundary('sidepanel', target);
    const boom = new Error('sendMessage 失敗');

    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: boom }));

    expect(consoleError.mock.calls[0]?.join(' ')).toContain('[sidepanel]');
    expect(consoleError.mock.calls[0]).toContain(boom);
  });

  it('跨來源 script 的 error 事件沒有 error 物件時，記錄 message', () => {
    const target = fakeGlobal();
    installErrorBoundary('content', target);

    target.dispatchEvent(Object.assign(new Event('error'), { error: null, message: 'Script error.' }));

    expect(consoleError.mock.calls[0]).toContain('Script error.');
  });

  it('之後 detach 的失敗也標上這個 context', async () => {
    installErrorBoundary('sw', fakeGlobal());

    detach(Promise.reject(new Error('寫入失敗')), '存 Page 狀態');
    await settled();

    expect(consoleError.mock.calls[0]?.join(' ')).toContain('[sw] 存 Page 狀態');
  });
});

describe('readerMessage：讀者看到的錯誤文字', () => {
  it('一般的 Error 用它自己的 message', () => {
    expect(readerMessage(new Error('Claude API 529：overloaded'))).toBe('Claude API 529：overloaded');
  });

  it('跨 context 接回來的錯誤用原本的 message，不是「<步驟>失敗」', () => {
    const wrapped = new Error('翻譯失敗', { cause: fromFailure(toFailure(new Error('尚未設定 API key'))) });
    expect(readerMessage(wrapped)).toBe('尚未設定 API key');
  });

  it('不是 Error 的值轉成字串', () => {
    expect(readerMessage('逾時')).toBe('逾時');
  });
});
