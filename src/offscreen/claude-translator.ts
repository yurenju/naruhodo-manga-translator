/**
 * Translator 的 Claude 實作（spec #27 第 5 節、#15）：offscreen document 直接 fetch Messages API，
 * 帶 anthropic-dangerous-direct-browser-access，不宣告 api.anthropic.com 的 host_permissions。
 * request body 的組法與回應的解析在共用模組 claude-request.ts（Worker 也 import 它，ADR 0006）；
 * 這裡只負責 HTTP：header、429／5xx 重試、量延遲，以及翻譯回答有問題時再問一次。
 *
 * API key 只在 offscreen document 裡用（ADR 0001）；錯誤訊息只帶 API 回的訊息，不帶 key。
 */
import {
  addUsage,
  CLAUDE_MODEL,
  mergeRetranslated,
  notesRequest,
  retranslateRequest,
  suspectLines,
  parseNotesResponse,
  parseSeriesGuessResponse,
  parseTranslateResponse,
  seriesGuessRequest,
  translateRequest,
  type ApiResponse,
} from '../shared/claude-request.ts';
import { ok, type Result } from '../shared/errors.ts';
import type { BilledFailure, TitleSignals, Translator } from '../shared/translator.ts';

export { CLAUDE_MODEL, PROMPT_VERSION, costUsd, type ApiUsage } from '../shared/claude-request.ts';

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
/** spec 第 3.4 節：429 最多重試 3 次。529／5xx 同樣處理。 */
const MAX_RETRIES = 3;

/**
 * 換掉 Messages API 的位置：本地開發與測試一律經 Cloudflare AI Gateway（ADR 0019），只有正式版直接打 api.anthropic.com（沒給就是這樣）。
 * url 是完整的 /v1/messages 網址，headers 是 gateway 自己要的驗證。Anthropic key 由 gateway 保管（ADR 0020），
 * 所以有 endpoint 就不送 x-api-key：帶了的話 gateway 會直接轉送那個值，不用它存的 key。
 */
export interface ClaudeEndpoint {
  url: string;
  headers: Record<string, string>;
}

/** AI Gateway 的 Anthropic 前綴（…/anthropic）與 token → endpoint：後面接 /v1/messages，帶 cf-aig-authorization。 */
export function gatewayEndpoint(baseUrl: string, token: string): ClaudeEndpoint {
  return { url: `${baseUrl.replace(/\/+$/, '')}/v1/messages`, headers: { 'cf-aig-authorization': `Bearer ${token}` } };
}

/** 直接打 Anthropic 要 apiKey；有 endpoint（AI Gateway）時不需要，給了也不送出去。 */
export type ClaudeDeps = ({ apiKey: string; endpoint?: ClaudeEndpoint } | { apiKey?: undefined; endpoint: ClaudeEndpoint }) & {
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** 重試前等待；signal 中止時應該 reject。 */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  now(): number;
};

function requestHeaders(deps: ClaudeDeps): Record<string, string> {
  return {
    'content-type': 'application/json',
    'anthropic-version': API_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
    // 沒有 endpoint 時型別保證有 apiKey
    ...(deps.endpoint?.headers ?? { 'x-api-key': deps.apiKey ?? '' }),
  };
}

/** Messages API（或中間的 AI Gateway）回了 HTTP 錯誤，重試後還是一樣。 */
export class ClaudeHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ClaudeHttpError';
    this.status = status;
  }
}

/** 經 gateway 時最常見的兩種設定問題；gateway 與 Anthropic 都可能回這兩個狀態碼，所以只說先檢查什麼。 */
const GATEWAY_HINTS: Record<number, string> = {
  401: '。檢查 gateway token 對不對，以及 gateway 有沒有存 Anthropic key（docs/agents/testing.md）',
  429: '。可能到了 gateway 的花費上限，到 Cloudflare 的 AI Gateway 看（docs/agents/testing.md）',
};

async function httpError(deps: ClaudeDeps, response: Response): Promise<ClaudeHttpError> {
  const message = await errorMessage(response);
  if (!deps.endpoint) return new ClaudeHttpError(response.status, `Claude API ${response.status}：${message}`);
  return new ClaudeHttpError(response.status, `Claude API ${response.status}（經 AI Gateway）：${message}${GATEWAY_HINTS[response.status] ?? ''}`);
}

/**
 * 送一個 Messages API request：header、429／5xx 重試都在這裡。翻譯（createClaudeTranslator）與
 * 翻譯回歸測試集的 LLM 判斷（claude-judge.ts）共用，endpoint 與 API 版本不外流。
 */
export async function postMessages(deps: ClaudeDeps, body: unknown, signal?: AbortSignal): Promise<ApiResponse> {
  for (let attempt = 0; ; attempt++) {
    const response = await deps.fetch(deps.endpoint?.url ?? API_URL, {
      method: 'POST',
      headers: requestHeaders(deps),
      body: JSON.stringify(body),
      signal,
    });
    if (response.ok) return (await response.json()) as ApiResponse;
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt >= MAX_RETRIES) throw await httpError(deps, response);
    const retryAfter = Number(response.headers.get('retry-after'));
    await deps.sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2 ** attempt * 2000, signal);
  }
}

export function createClaudeTranslator(deps: ClaudeDeps): Translator<BilledFailure> & { testConnection(): Promise<{ model: string }> } {
  const post = (body: unknown, signal?: AbortSignal) => postMessages(deps, body, signal);

  /** 送出並量延遲；回應的檢查與轉換交給 parse。 */
  async function call<T>(
    body: unknown,
    parse: (json: ApiResponse) => Result<T, BilledFailure>,
    signal?: AbortSignal,
  ): Promise<Result<T & { latencyMs: number }, BilledFailure>> {
    const started = deps.now();
    const json = await post(body, signal);
    const latencyMs = deps.now() - started;
    const parsed = parse(json);
    return parsed.ok ? ok({ ...parsed.value, latencyMs }) : parsed;
  }

  return {
    /**
     * 回答裡有句子沒照規則時，那幾句再問一次、併回去（claude-request.ts 的 suspectLines）。只問一次；Worker 也走這裡，
     * 所以 Hosted Translation 的補翻在同一個請求裡做完，只扣一頁，用量是兩次的總和。
     * 補翻失敗不讓整頁失敗：第一次的譯文已經付過錢、大部分是好的，照樣回傳。
     */
    async translatePage(input, signal) {
      const firstResult = await call(translateRequest(input), parseTranslateResponse, signal);
      if (!firstResult.ok) return firstResult;
      const first = firstResult.value;
      const suspects = suspectLines(input.items, first.items);
      if (suspects.length === 0) return firstResult;
      const asked = suspects.length;
      const unchanged = { ...first, recheck: { asked, replaced: 0 } };
      let second;
      try {
        second = await call(retranslateRequest(input, first.items, suspects), parseTranslateResponse, signal);
      } catch (e) {
        if (signal?.aborted) throw e;
        // 補翻的 HTTP 錯誤：沒有計費，用量只算第一次
        return ok(unchanged);
      }
      // Claude 回了答案卻不能用：錢已經花了，照樣算進這一頁的用量（#238）
      if (!second.ok) return ok({ ...unchanged, usage: addUsage(first.usage, second.error.call.usage) });
      const { items, replaced } = mergeRetranslated(first.items, second.value.items, suspects);
      return ok({
        ...first,
        items,
        usage: addUsage(first.usage, second.value.usage),
        latencyMs: first.latencyMs + second.value.latencyMs,
        recheck: { asked, replaced },
      });
    },

    async proposeNotes(input, signal) {
      return call(notesRequest(input), parseNotesResponse, signal);
    },

    async guessSeries(input: TitleSignals, signal) {
      return call(seriesGuessRequest(input), parseSeriesGuessResponse, signal);
    },

    /** side panel 的「測試連線」：同一個 endpoint 與 header，送最小的 request（費用約 $0.000002）。 */
    async testConnection() {
      const json = await post({
        model: CLAUDE_MODEL,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }],
        output_config: { effort: 'low' },
      });
      return { model: json.model };
    },
  };
}

async function errorMessage(response: Response): Promise<string> {
  try {
    // Anthropic 的 error 是物件；AI Gateway 自己的錯誤是陣列
    const { error } = (await response.json()) as { error?: { message?: string } | { message?: string }[] };
    return (Array.isArray(error) ? error[0] : error)?.message ?? response.statusText;
  } catch {
    return response.statusText;
  }
}
