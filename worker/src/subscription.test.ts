/**
 * Subscription（spec #86「額度規則」「Worker API」、#94）：Paddle webhook、管理訂閱，以及不再開始新的訂閱（#411）。
 * 從 HTTP 觀察：webhook 套用之後，GET /v1/account 的方案與剩餘頁數。Paddle API 用 vi.spyOn(fetch) 假的，webhook 用測試的 secret 簽。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_PATH,
  CHECKOUT_PATH,
  DEV_FREE_PAGES_PATH,
  LEGACY_CHECKOUT_PATH,
  PORTAL_PATH,
  TRANSLATE_PATH,
  type AccountResponse,
  type Quota,
} from '../../src/shared/hosted-api.ts';
import type { TranslateInput } from '../../src/shared/translator.ts';
import { fakeAnthropic, reply } from './test/anthropic.ts';
import { accountIdOf, freshEmail, get, post, signIn } from './test/http.ts';
import { fakePaddle, paddleSignature, subscriptionEvent, webhook, type SubscriptionFields } from './test/paddle.ts';

const quota = async (token: string): Promise<Quota> => ((await (await get(ACCOUNT_PATH, token)).json()) as AccountResponse).quota;

/** 把時間固定在 iso（session、webhook 簽章的 ts、本月週期都看這個時間）。 */
const at = (iso: string) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
};

/** 登入，回傳 email、token 與 Account id。 */
async function subscriber(): Promise<{ email: string; token: string; accountId: string }> {
  const email = freshEmail();
  const token = await signIn(email);
  return { email, token, accountId: await accountIdOf(token) };
}

const input: TranslateInput = { seriesNotes: [], priorPages: [], items: [{ id: 'b1', kind: 'balloon', 原文: 'おはよう', orientation: 'vertical' }] };
const ok = reply({ items: [{ id: 'b1', zh: '早安', unreadable: false, sfx: false }] });

/** 依序翻譯 n 頁（Anthropic 都成功），回傳每次的 status。 */
async function translate(token: string, n = 1): Promise<number[]> {
  fakeAnthropic(Array.from({ length: n }, () => ok));
  const statuses: number[] = [];
  for (let i = 0; i < n; i++) statuses.push((await post(TRANSLATE_PATH, input, { token })).status);
  vi.restoreAllMocks();
  return statuses;
}

/** 送一個簽好的 subscription 事件，確認 Worker 回 200。 */
async function send(fields: SubscriptionFields): Promise<void> {
  const response = await webhook(subscriptionEvent(fields));
  expect(response.status).toBe(200);
}

/** 訂閱中的額度；Monthly Page Limit 在測試是 3（vitest.config.ts）。 */
const subscribed = (fields: Partial<Extract<Quota, { plan: 'subscribed' }>> = {}): Quota => ({
  plan: 'subscribed',
  remaining: 3,
  limit: 3,
  resetsAt: Date.parse('2026-11-15T03:00:00Z'),
  status: 'active',
  cancelScheduled: false,
  periodEndsAt: Date.parse('2027-10-15T03:00:00Z'),
  billingPeriod: 'yearly',
  renewalPriceUsd: 48,
  freePages: 100,
  ...fields,
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('不再開始新的訂閱（#411）', () => {
  const refusal = { reason: 'serviceEnding', error: 'Naruhodo 即將停止免費試用與訂閱服務，未來僅支援自備 API Key' };

  it.each([
    ['checkout', CHECKOUT_PATH, { locale: 'zh-tw', billingPeriod: 'yearly' }],
    ['舊版外掛的 checkout', LEGACY_CHECKOUT_PATH, { locale: 'zh-tw' }],
  ])('%s 一律回 403 serviceEnding，不呼叫 Paddle', async (_, path, body) => {
    const token = await signIn();
    const paddle = vi.spyOn(globalThis, 'fetch');

    const response = await post(path, body, { token });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(refusal);
    expect(paddle).not.toHaveBeenCalled();
  });

  it('沒登入照樣回 401', async () => {
    expect((await post(CHECKOUT_PATH, { locale: 'zh-tw', billingPeriod: 'yearly' })).status).toBe(401);
  });
});

describe('Paddle webhook', () => {
  it('subscription.created（active）之後是訂閱中：本月額度全滿、從開始日起下個月同一天重置', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();

    await send({ accountId, eventType: 'subscription.created', startedAt: '2026-10-15T03:00:00Z' });

    expect(await quota(token)).toEqual(subscribed());
  });

  it('簽章錯誤回 401，不套用', async () => {
    const { token, accountId } = await subscriber();
    const event = subscriptionEvent({ accountId });

    const response = await webhook(event, { signature: await paddleSignature(JSON.stringify(event), { secret: 'pdl_ntfset_wrong' }) });

    expect(response.status).toBe(401);
    expect(await quota(token)).toEqual({ plan: 'free', remaining: 100 });
  });

  it('沒有簽章、或 body 被改過回 401', async () => {
    const { token, accountId } = await subscriber();
    const event = subscriptionEvent({ accountId });
    const signedForOther = await paddleSignature(JSON.stringify({ ...event, event_id: 'evt_other' }));

    expect((await webhook(event, { signature: '' })).status).toBe(401);
    expect((await webhook(event, { signature: signedForOther })).status).toBe(401);
    expect(await quota(token)).toEqual({ plan: 'free', remaining: 100 });
  });

  it('簽章的時間差超過 5 分鐘回 401（擋重送舊的請求）', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    const event = subscriptionEvent({ accountId });
    const ts = Math.floor(Date.parse('2026-10-30T11:54:00Z') / 1000);

    const response = await webhook(event, { signature: await paddleSignature(JSON.stringify(event), { ts }) });

    expect(response.status).toBe(401);
    expect(await quota(token)).toEqual({ plan: 'free', remaining: 100 });
  });
});

describe('Paddle webhook：重複與亂序', () => {
  it('同一個 event_id 重送只套用一次（回 200，不再改狀態）', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, eventId: 'evt_dup_1', occurredAt: '2026-10-30T11:00:00Z' });

    await send({ accountId, eventId: 'evt_dup_1', occurredAt: '2026-10-30T11:30:00Z', status: 'canceled' });

    expect(await quota(token)).toEqual(subscribed());
  });

  it('比已經套用的事件舊的事件不會覆蓋新狀態', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, occurredAt: '2026-10-30T11:30:00Z', cancelScheduled: true });

    await send({ accountId, eventType: 'subscription.created', occurredAt: '2026-10-30T11:00:00Z' });

    expect(await quota(token)).toEqual(subscribed({ cancelScheduled: true }));
  });

  it('其他事件（transaction.completed）與不存在的 Account 都回 200、不改狀態', async () => {
    const { token } = await subscriber();

    const other = { event_id: 'evt_txn_1', event_type: 'transaction.completed', occurred_at: new Date().toISOString(), data: {} };
    expect((await webhook(other)).status).toBe(200);
    expect((await webhook(subscriptionEvent({ accountId: 'no-such-account' }))).status).toBe(200);
    expect(await quota(token)).toEqual({ plan: 'free', remaining: 100 });
  });
});

describe('Paddle webhook：重新訂閱（舊訂閱與新訂閱的事件交錯）', () => {
  it('paused 之後重新訂閱：新訂閱生效；之後才送來的舊訂閱事件（取消）不會把新訂閱蓋掉', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, subscriptionId: 'sub_old', eventType: 'subscription.paused', status: 'paused', occurredAt: '2026-10-30T10:00:00Z' });
    await send({ accountId, subscriptionId: 'sub_new', eventType: 'subscription.created', occurredAt: '2026-10-30T11:00:00Z' });

    await send({ accountId, subscriptionId: 'sub_old', eventType: 'subscription.canceled', status: 'canceled', occurredAt: '2026-10-30T11:30:00Z' });

    expect(await quota(token)).toEqual(subscribed());
  });

  it('新訂閱的事件比舊訂閱最後一個事件還早發生（送達順序顛倒）也照樣生效', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, subscriptionId: 'sub_old', eventType: 'subscription.paused', status: 'paused', occurredAt: '2026-10-30T10:00:00Z' });
    await send({ accountId, subscriptionId: 'sub_old', eventType: 'subscription.canceled', status: 'canceled', occurredAt: '2026-10-30T11:30:00Z' });

    await send({ accountId, subscriptionId: 'sub_new', eventType: 'subscription.created', occurredAt: '2026-10-30T11:00:00Z' });

    expect(await quota(token)).toEqual(subscribed());
  });

  it('目前的訂閱有權限時，其他訂閱的事件一律不套用（即使也是 active）', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, subscriptionId: 'sub_new', eventType: 'subscription.created', occurredAt: '2026-10-30T10:00:00Z' });

    await send({ accountId, subscriptionId: 'sub_other', cancelScheduled: true, occurredAt: '2026-10-30T11:00:00Z' });

    expect(await quota(token)).toEqual(subscribed());
  });
});

describe('扣款週期與下次續訂金額（#259）', () => {
  it('季繳的 price：扣款週期是季繳，下次續訂 US$15', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();

    await send({ accountId, priceId: 'pri_worker_test_quarterly', endsAt: '2027-01-15T03:00:00Z' });

    expect(await quota(token)).toEqual(subscribed({ billingPeriod: 'quarterly', renewalPriceUsd: 15, periodEndsAt: Date.parse('2027-01-15T03:00:00Z') }));
  });

  it('年繳的 price：扣款週期是年繳，下次續訂 US$48', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();

    await send({ accountId, priceId: 'pri_worker_test_yearly' });

    expect(await quota(token)).toMatchObject({ billingPeriod: 'yearly', renewalPriceUsd: 48 });
  });

  it('事件沒帶 unit_price（例如舊訂閱者不認得的 price）：當年繳，下次續訂退回定價常數 US$48', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();

    await send({ accountId, priceId: 'pri_legacy_yearly_20' });

    expect(await quota(token)).toMatchObject({ billingPeriod: 'yearly', renewalPriceUsd: 48 });
  });

  it('下次續訂金額取自事件裡 price 的 unit_price：Paddle 上換了價格，不用改程式碼就跟著變', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();

    await send({ accountId, priceId: 'pri_worker_test_quarterly', unitPriceCents: '1800' });

    expect(await quota(token)).toMatchObject({ billingPeriod: 'quarterly', renewalPriceUsd: 18 });
  });

  it('舊訂閱者還沒換成新的年繳 price（事件帶 US$20 的 unit_price）：下次續訂照 Paddle 會扣的 US$20', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();

    await send({ accountId, priceId: 'pri_legacy_yearly_20', unitPriceCents: '2000' });

    expect(await quota(token)).toMatchObject({ billingPeriod: 'yearly', renewalPriceUsd: 20 });
  });

  it('從季繳換成年繳（之後的事件帶年繳的 price）：扣款週期跟著換', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, priceId: 'pri_worker_test_quarterly', occurredAt: '2026-10-30T10:00:00Z' });

    await send({ accountId, priceId: 'pri_worker_test_yearly', occurredAt: '2026-10-30T11:00:00Z' });

    expect(await quota(token)).toMatchObject({ billingPeriod: 'yearly', renewalPriceUsd: 48 });
  });
});

describe('訂閱狀態與權限', () => {
  it('排定取消：這一年結束前照常訂閱中（不會續訂）；subscription.canceled 之後才回到只剩 Free Pages', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, occurredAt: '2026-10-30T10:00:00Z' });

    await send({ accountId, occurredAt: '2026-10-30T11:00:00Z', cancelScheduled: true });
    expect(await quota(token)).toEqual(subscribed({ cancelScheduled: true }));
    expect(await translate(token)).toEqual([200]);

    // 這一年結束時 Paddle 送 subscription.canceled（session 閒置 180 天會失效，所以時間不真的往後跳一年）
    await send({ accountId, eventType: 'subscription.canceled', status: 'canceled', occurredAt: '2026-10-30T11:30:00Z' });
    expect(await quota(token)).toEqual({ plan: 'free', remaining: 100 });
  });

  it('past_due（扣款失敗重試中）仍然有權限、可以翻譯', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();

    await send({ accountId, eventType: 'subscription.past_due', status: 'past_due' });

    expect(await quota(token)).toEqual(subscribed({ status: 'pastDue' }));
    expect(await translate(token)).toEqual([200]);
  });

  it('paused 沒有權限，只剩 Free Pages', async () => {
    const { token, accountId } = await subscriber();

    await send({ accountId, eventType: 'subscription.paused', status: 'paused' });

    expect(await quota(token)).toEqual({ plan: 'free', remaining: 100 });
  });
});

describe('Monthly Page Limit', () => {
  it('訂閱中只扣本月額度，Free Pages 不動；訂閱結束後剩下的 Free Pages 照常可用', async () => {
    at('2026-10-30T12:00:00Z');
    const { email, token, accountId } = await subscriber();
    expect((await post(DEV_FREE_PAGES_PATH, { email, remaining: 10 })).status).toBe(204);
    await send({ accountId, occurredAt: '2026-10-30T10:00:00Z' });

    expect(await translate(token, 2)).toEqual([200, 200]);
    expect(await quota(token)).toEqual(subscribed({ remaining: 1, freePages: 10 }));

    await send({ accountId, eventType: 'subscription.canceled', status: 'canceled', occurredAt: '2026-10-30T11:00:00Z' });
    expect(await quota(token)).toEqual({ plan: 'free', remaining: 10 });
    expect(await translate(token)).toEqual([200]);
    expect(await quota(token)).toEqual({ plan: 'free', remaining: 9 });
  });

  it('本月額度用完就拒絕：402 monthlyLimitReached，不呼叫 Anthropic', async () => {
    at('2026-10-30T12:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId });
    expect(await translate(token, 3)).toEqual([200, 200, 200]);
    const anthropic = vi.spyOn(globalThis, 'fetch');

    const response = await post(TRANSLATE_PATH, input, { token });

    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ reason: 'monthlyLimitReached' });
    expect(anthropic).not.toHaveBeenCalled();
    expect(await quota(token)).toEqual(subscribed({ remaining: 0 }));
  });

  it('從開始日起每個月同一天同一時刻重置', async () => {
    at('2026-11-15T02:59:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, startedAt: '2026-10-15T03:00:00Z', occurredAt: '2026-10-15T03:00:00Z' });
    expect(await translate(token, 3)).toEqual([200, 200, 200]);
    expect(await quota(token)).toEqual(subscribed({ remaining: 0 }));

    at('2026-11-15T03:00:00Z');
    const december = Date.parse('2026-12-15T03:00:00Z');
    expect(await quota(token)).toEqual(subscribed({ remaining: 3, resetsAt: december }));
    expect(await translate(token)).toEqual([200]);
    expect(await quota(token)).toEqual(subscribed({ remaining: 2, resetsAt: december }));
  });

  it('31 號開始的訂閱：沒有 31 號的月份在月底重置，下個月回到 31 號', async () => {
    const startedAt = '2027-01-31T08:00:00Z';
    const periodEndsAt = Date.parse('2028-01-31T08:00:00Z');
    at('2027-02-10T00:00:00Z');
    const { token, accountId } = await subscriber();
    await send({ accountId, startedAt, endsAt: '2028-01-31T08:00:00Z', occurredAt: startedAt });
    expect(await translate(token, 3)).toEqual([200, 200, 200]);
    expect(await quota(token)).toEqual(subscribed({ remaining: 0, resetsAt: Date.parse('2027-02-28T08:00:00Z'), periodEndsAt }));

    at('2027-02-28T08:00:00Z');
    expect(await quota(token)).toEqual(subscribed({ remaining: 3, resetsAt: Date.parse('2027-03-31T08:00:00Z'), periodEndsAt }));

    at('2027-04-30T09:00:00Z');
    expect(await quota(token)).toEqual(subscribed({ remaining: 3, resetsAt: Date.parse('2027-05-31T08:00:00Z'), periodEndsAt }));
  });
});

describe('管理訂閱', () => {
  it('管理訂閱：替這個 Account 的 customer 建立 customer portal session，回傳網址', async () => {
    const { token, accountId } = await subscriber();
    await send({ accountId, subscriptionId: 'sub_01portal' });
    const portal = { id: 'cpls_01', urls: { general: { overview: 'https://customer-portal.paddle.com/cpl_01' } } };
    const paddle = fakePaddle([() => Response.json({ data: portal }, { status: 201 })]);

    const response = await post(PORTAL_PATH, {}, { token });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: 'https://customer-portal.paddle.com/cpl_01' });
    expect(paddle.calls[0]!.url).toBe(`https://paddle.test/customers/ctm_test_${accountId}/portal-sessions`);
    expect(paddle.calls[0]!.body).toEqual({ subscription_ids: ['sub_01portal'] });
  });

  it('沒訂閱過的 Account 管理訂閱回 404，不呼叫 Paddle', async () => {
    const token = await signIn();
    const paddle = vi.spyOn(globalThis, 'fetch');

    expect((await post(PORTAL_PATH, {}, { token })).status).toBe(404);
    expect(paddle).not.toHaveBeenCalled();
  });
});
