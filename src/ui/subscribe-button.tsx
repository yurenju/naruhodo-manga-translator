import { Callout } from './components.tsx';
import type { BillingPeriodOffer } from './pricing.ts';

/** 句子裡的一種 Billing Period：「<strong>年繳・每年扣款 US$48</strong>・平均每月 US$4・省 20%」。 */
export function OfferText({ offer }: { offer: BillingPeriodOffer }) {
  return (
    <>
      <strong>
        {offer.name}・{offer.charge}
      </strong>
      ・{offer.detail}
    </>
  );
}

/** 「訂閱」「管理訂閱」向 Worker 要網址失敗（連不上、Paddle 拒絕）：沒有打開新分頁，要讓讀者知道按了有反應（#156）。 */
export function PaymentUnavailable() {
  return (
    <Callout tone="danger" role="alert">
      <p>付款服務暫時無法使用，請稍後再試。</p>
    </Callout>
  );
}
