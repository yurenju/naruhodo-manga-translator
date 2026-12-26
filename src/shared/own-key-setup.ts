/**
 * 「同意並儲存」：存 Claude API key、測試連線，成功才記下同意、改用自備金鑰（#410）。onboarding 第 2 步與「改用自備 API Key」共用。
 * 測試連線由 offscreen 讀存好的 key（訊息裡不帶 key），所以要先存；失敗就放回原本的 key，
 * 還在用內建翻譯的讀者、原本就有一組能用的 key 的讀者都不會因為貼錯而翻不了。
 */
import { indexedDbApiKeyStore, type ApiKeyStore } from './api-key-store.ts';
import { grantDataConsent } from './data-consent.ts';
import { detach, toFailure } from './errors.ts';
import type { Message, TestConnectionResponse } from './messages.ts';
import { saveKeySkipped } from './onboarding.ts';
import { saveTranslationMode } from './translation-mode.ts';

export interface OwnKeySetupDeps {
  keys: Pick<ApiKeyStore, 'get' | 'set' | 'delete'>;
  testConnection(): Promise<TestConnectionResponse>;
  /** 記下自備金鑰的同意、改用自備金鑰，並通知其他頁面 key 換了。 */
  activate(): Promise<void>;
}

export type OwnKeySetupResult = { ok: true } | { ok: false; problem: string };

/** draft＝讀者貼上的 key；空的就用已經存著的那一組（停止日期之後，讀者按一次確認才開始用以前存的 key）。 */
export async function setUpOwnKey(draft: string, deps: OwnKeySetupDeps): Promise<OwnKeySetupResult> {
  const key = draft.trim();
  const previous = await deps.keys.get();
  if (key) await deps.keys.set(key);
  // SW 剛好重新啟動時 sendMessage 會 reject：一樣當作連線失敗，才會放回原本的 key 並說明原因
  const connection = await deps.testConnection().catch((e: unknown): TestConnectionResponse => ({ ok: false, error: toFailure(e) }));
  if (connection.ok) {
    await deps.activate();
    return { ok: true };
  }
  if (key) await (previous ? deps.keys.set(previous) : deps.keys.delete());
  return { ok: false, problem: connectionProblem('error' in connection ? connection.error.message : undefined) };
}

/** 測試連線失敗的原因，寫成讀者知道下一步要做什麼的話；認不得的照樣附上原本的訊息。undefined＝沒有 key。 */
export function connectionProblem(message: string | undefined): string {
  if (message === undefined) return '還沒有 API key，請先貼上一組。';
  const status = /^Claude API (\d{3})/.exec(message)?.[1];
  if (status === '401') return '這組 key 不能用。請確認整串字都有貼上，而且 key 沒有過期或被刪除。';
  if (/credit balance/i.test(message)) return '帳戶餘額不足。請先到 Billing 頁買額度，再按一次「同意並儲存」。';
  if (/not scoped to a workspace/i.test(message)) return '這組 key 沒有指定 workspace。請重新建立一組，「Scope」選一個 workspace。';
  if (status === undefined && /fetch|network/i.test(message)) return '連不上 Anthropic。請確認網路正常，再試一次。';
  return `連線失敗：${message}`;
}

const send = <R>(message: Message) => chrome.runtime.sendMessage<Message, R>(message);

/** 外掛頁面用的：真的 IndexedDB、chrome.storage 與 SW。 */
export const ownKeySetupDeps: OwnKeySetupDeps = {
  keys: indexedDbApiKeyStore(),
  testConnection: () => send<TestConnectionResponse>({ type: 'panel:testConnection' }),
  async activate() {
    // 模式最後寫；key 換了由下面的 apiKey:changed 通知，SW 接著翻已啟動分頁裡還沒翻的頁
    await saveKeySkipped(false);
    await grantDataConsent('ownKey');
    await saveTranslationMode('ownKey');
    detach(send({ type: 'apiKey:changed' }), '通知 SW 與其他頁面 API key 改了');
  },
};
