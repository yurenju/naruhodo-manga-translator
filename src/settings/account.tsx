/**
 * 帳號與訂閱（#213，prototype/account-status 的方案 B）：所有帳號狀態的家。設定頁「翻譯與帳號」底下的子畫面 settings.html#account（#326），
 * 原本是獨立的 account.html。圖示右鍵選單「帳號與訂閱」、設定的「管理帳號與訂閱」直接打開；
 * 額度用完時 Page 上的紅色小標籤與點圖示帶著漫畫分頁打開（?from=N，「回到漫畫」切回去）。
 *
 * 由上到下：狀態說明（需要時）、付款中（需要時）、登入的帳號＋登出、目前方案（設計稿 B 版：狀態 Badge、扣款週期、下次續訂、本月額度的進度條，#259；
 * 底部的退款區塊與確認對話框，#260）、
 * 訂閱（只有免費方案；年繳、季繳兩張並排的卡片，#257）、刪除帳號。
 * 要顯示什麼由 view.ts 的 accountPageView 決定；這裡只接上 chrome、Worker 與畫面。
 */
import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { deleteAccount, signOut } from '../shared/account-exit.ts';
import { accountRequest } from '../shared/account-page.ts';
import { grantDataConsent } from '../shared/data-consent.ts';
import type { BillingPeriod } from '../shared/hosted-api.ts';
import {
  accountExit,
  broadcastSessionChanged,
  hostedAccount,
  managePlan,
  requestRefund,
  subscribe,
  useHostedAccount,
  useHostedSession,
  usePaymentAction,
  useTranslationMode,
} from '../shared/hosted-account-hooks.ts';
import { detach, reportUnexpected } from '../shared/errors.ts';
import { saveHostedSession, type HostedSession } from '../shared/hosted-session.ts';
import type { Message } from '../shared/messages.ts';
import { ownPaymentChange, watchPendingPayment, type PendingPayment } from '../shared/payment-return.ts';
import type { TranslationMode } from '../shared/translation-mode.ts';
import { Badge, Button, Callout } from '../ui/components.tsx';
import { DeleteAccount } from '../ui/delete-account.tsx';
import { CONTACT_EMAIL } from '../ui/links.ts';
import { SignIn } from '../ui/sign-in.tsx';
import { RefundDialog } from '../ui/refund-dialog.tsx';
import { OfferPrice, OfferText, PaymentUnavailable } from '../ui/subscribe-button.tsx';
import { accountPageView, refundDialogView, signedOutText } from '../ui/view.ts';

const { from } = accountRequest(location.search);

/** 「回到漫畫」：SW 切回那個分頁、接著翻還沒翻的頁（跟 onboarding 的「回到漫畫」同一個訊息），然後關掉這一頁。 */
function backToManga(tabId: number) {
  detach(
    chrome.runtime
      .sendMessage({ type: 'onboarding:return', tabId } satisfies Message)
      // 送不到也照樣關掉這一頁（改成顯示錯誤畫面是另一個 UX 決定），只是先留下紀錄
      .catch((e: unknown) => reportUnexpected('settings', e, '「回到漫畫」的訊息沒送到 SW'))
      .then(() => window.close()),
    '「回到漫畫」',
  );
}

/**
 * 這一頁發起的付款：pending＝還在等的付款（SW 記的狀態），settled＝SW 清掉了（確認了或放棄）時那筆付款的扣款週期，
 * 由額度決定是不是「訂閱完成」。
 */
function useAccountPayment(): { pending: PendingPayment | undefined; settled: BillingPeriod | undefined } {
  const [state, setState] = useState<{ pending: PendingPayment | undefined; settled: BillingPeriod | undefined }>({ pending: undefined, settled: undefined });
  useEffect(() => {
    let previous: PendingPayment | undefined;
    return watchPendingPayment((next) => {
      const { mine, action } = ownPaymentChange('account', previous, next);
      if (action === 'wait') setState({ pending: mine, settled: undefined });
      if (action === 'settled') setState({ pending: undefined, settled: previous?.billingPeriod });
      previous = mine;
    });
  }, []);
  return state;
}

function SignedOut({ text, onSignedIn }: { text: string; onSignedIn: () => void }) {
  const [signingIn, setSigningIn] = useState(false);
  if (signingIn)
    return (
      <SignIn
        auth={hostedAccount}
        onConsent={() => grantDataConsent('hosted')}
        onSignedIn={async (signedIn) => {
          await saveHostedSession(signedIn);
          broadcastSessionChanged();
          onSignedIn();
        }}
        emailFooter={
          <p class="ac-back">
            <Button variant="link" onClick={() => setSigningIn(false)}>
              ← 取消
            </Button>
          </p>
        }
      />
    );
  return (
    <>
      <p>{text}</p>
      <div>
        <Button variant="primary" class="ac-big" onClick={() => setSigningIn(true)}>
          登入
        </Button>
      </div>
    </>
  );
}

function Account({ session, mode, justSignedIn }: { session: HostedSession; mode: TranslationMode; justSignedIn: boolean }) {
  const account = useHostedAccount(session);
  const quota = account?.quota;
  const payment = useAccountPayment();
  const [paymentFailed, runPayment] = usePaymentAction();
  const [deleting, setDeleting] = useState<'confirm' | 'busy' | undefined>(undefined);
  const [deleteFailed, setDeleteFailed] = useState(false);
  /** 確認退款的對話框：confirm＝打開著，busy＝送出中。 */
  const [refunding, setRefunding] = useState<'confirm' | 'busy' | undefined>(undefined);
  const [refundFailed, setRefundFailed] = useState(false);

  if (deleting)
    return (
      <DeleteAccount
        email={session.email}
        deleting={deleting === 'busy'}
        failed={deleteFailed}
        onConfirm={() => {
          setDeleting('busy');
          setDeleteFailed(false);
          detach(
            deleteAccount(accountExit, session.token).then((result) => {
              if (result.ok) return;
              console.error('刪除帳號失敗', result.message);
              setDeleting('confirm');
              setDeleteFailed(true);
            }),
            '刪除帳號',
          );
        }}
        onCancel={() => setDeleting(undefined)}
      />
    );

  const view = accountPageView({
    mode,
    signedIn: true,
    quota,
    payment: payment.pending && { billingPeriod: payment.pending.billingPeriod, checkoutClosed: payment.pending.checkoutTabId === null },
    justPaid: quota?.plan === 'subscribed' ? payment.settled : undefined,
    justSignedIn,
    hasOrigin: from !== undefined,
    refund: account?.refund,
    now: Date.now(),
  });
  const refundDialog = quota?.plan === 'subscribed' && account?.refund && view.plan?.refund?.kind === 'offer' ? refundDialogView(quota, account.refund) : undefined;
  const confirmRefund = () => {
    setRefunding('busy');
    setRefundFailed(false);
    detach(
      requestRefund(session).then((ok) => {
        setRefunding(ok ? undefined : 'confirm');
        setRefundFailed(!ok);
      }),
      '申請退款',
    );
  };
  /** 打開這個扣款週期的付款頁：付款分頁還開著的話 SW 切過去，不開第二個。 */
  const pay = (billingPeriod: BillingPeriod) => runPayment(() => subscribe(session, 'account', billingPeriod));
  return (
    <>
      {view.notice && (
        <Callout tone={view.notice.tone} class="naru-callout--stack" role="status">
          <p>
            <strong>{view.notice.title}</strong>
          </p>
          <p>{view.notice.body}</p>
          {view.notice.backToManga && from !== undefined && (
            <div>
              <Button variant={view.notice.tone === 'info' ? 'primary' : 'secondary'} onClick={() => backToManga(from)}>
                回到漫畫
              </Button>
            </div>
          )}
        </Callout>
      )}
      {view.payment && (
        <Callout tone="info" class="naru-callout--stack" role="status" aria-label={view.payment.title}>
          <p>
            <strong>{view.payment.title}</strong>
          </p>
          <p>
            {view.payment.chosen && (
              <>
                你選的是 <OfferText offer={view.payment.chosen} />。
              </>
            )}
            {view.payment.body}
          </p>
          <div>
            <Button onClick={() => pay(view.payment!.billingPeriod)}>{view.payment.button}</Button>
          </div>
        </Callout>
      )}
      {view.ownKeyNote && (
        <Callout tone="info">
          <p>目前用自備金鑰翻譯，不會用到這個帳號的頁數。</p>
        </Callout>
      )}
      <section class="ac-sec" aria-label="登入的帳號">
        <h2>登入的帳號</h2>
        <div class="ac-split">
          <strong>{session.email}</strong>
          <Button onClick={() => detach(signOut(accountExit, session.token), '登出')}>登出</Button>
        </div>
      </section>
      {view.plan && (
        <section class="ac-sec ac-plan" aria-label="目前方案">
          <div class="ac-split">
            <h2>目前方案</h2>
            {view.plan.manage && <Button onClick={() => runPayment(() => managePlan(session))}>管理訂閱（付款方式、取消）</Button>}
          </div>
          <div class="ac-plan-head">
            <span class="ac-plan-name">{view.plan.name}</span>
            {view.plan.badge && <Badge tone={view.plan.badge.tone}>{view.plan.badge.text}</Badge>}
            {view.plan.note && <span class="hint">{view.plan.note}</span>}
          </div>
          <dl class="ac-plan-rows">
            {view.plan.rows.map((row) => (
              <Fragment key={row.label}>
                <dt>{row.label}</dt>
                <dd class={row.warn ? 'ac-warn' : undefined}>{row.value}</dd>
              </Fragment>
            ))}
            <dt>{view.plan.quotaLabel}</dt>
            <dd class="ac-plan-quota">
              <span class="ac-split">
                <span class={view.plan.warn ? 'ac-warn' : undefined}>{view.plan.left}</span>
                {view.plan.reset && <span class="ac-muted">{view.plan.reset}</span>}
              </span>
              <span class={view.plan.warn ? 'ac-meter ac-meter--warn' : 'ac-meter'} role="presentation">
                <i style={{ width: `${Math.round(view.plan.fraction * 100)}%` }} />
              </span>
            </dd>
          </dl>
          {view.plan.refund?.kind === 'offer' && (
            <div class="ac-refund" role="group" aria-label="退款">
              <div class="ac-refund__text">
                <strong>{view.plan.refund.title}</strong>
                <span class="ac-refund__detail">{view.plan.refund.detail}</span>
              </div>
              <Button
                onClick={() => {
                  setRefundFailed(false);
                  setRefunding('confirm');
                }}
              >
                申請退款
              </Button>
            </div>
          )}
          {view.plan.refund?.kind === 'byEmail' && (
            <div class="ac-refund" role="group" aria-label="退款">
              <div class="ac-refund__text">
                <strong>{view.plan.refund.title}</strong>
                <span class="ac-refund__detail">{view.plan.refund.detail}</span>
                <span class="ac-refund__detail">{view.plan.refund.body}</span>
              </div>
              <a class="naru-btn naru-btn--secondary" href={`mailto:${CONTACT_EMAIL}`}>
                寫信申請
              </a>
            </div>
          )}
          {(view.plan.refund?.kind === 'pending' || view.plan.refund?.kind === 'rejected') && (
            <Callout tone={view.plan.refund.kind === 'pending' ? 'warn' : 'danger'} class="naru-callout--stack" role="status" aria-label={view.plan.refund.title}>
              <p>
                <strong>{view.plan.refund.title}</strong>
              </p>
              <p>{view.plan.refund.body}</p>
            </Callout>
          )}
          {refunding && refundDialog && (
            <RefundDialog view={refundDialog} sending={refunding === 'busy'} failed={refundFailed} onConfirm={confirmRefund} onCancel={() => setRefunding(undefined)} />
          )}
        </section>
      )}
      {view.subscribe && (
        <section class="ac-sec" aria-label="訂閱">
          <h2>訂閱</h2>
          <p>{view.subscribe.headline}</p>
          <div class="ac-offers">
            {view.subscribe.offers.map((offer) => (
              <div key={offer.billingPeriod} class={offer.recommended ? 'ac-offer ac-offer--recommended' : 'ac-offer'}>
                {offer.recommended ? <Badge tone="solid">推薦</Badge> : <span class="ac-offer__badge-space" aria-hidden="true" />}
                <OfferPrice offer={offer} />
                <Button variant={offer.recommended ? 'primary' : 'secondary'} class="ac-big ac-offer__button" onClick={() => pay(offer.billingPeriod)}>
                  {offer.subscribe}
                </Button>
              </div>
            ))}
          </div>
          <p class="hint">{view.subscribe.note}</p>
        </section>
      )}
      {paymentFailed && <PaymentUnavailable />}
      <section class="ac-sec ac-end" aria-label="刪除帳號">
        <Button variant="ghost" class="naru-text-danger" onClick={() => setDeleting('confirm')}>
          刪除帳號
        </Button>
      </section>
    </>
  );
}

/** 子畫面的內容（標題與麵包屑在 settings/main.tsx）。 */
export function AccountScreen() {
  const session = useHostedSession();
  const mode = useTranslationMode();
  /** 在這一頁登入了：從漫畫來的顯示「✓ 已登入」與「回到漫畫」。 */
  const [justSignedIn, setJustSignedIn] = useState(false);
  if (session === undefined || mode === undefined) return null;
  return session ? (
    <Account key={session.token} session={session} mode={mode} justSignedIn={justSignedIn} />
  ) : (
    <SignedOut text={signedOutText(mode)} onSignedIn={() => setJustSignedIn(true)} />
  );
}
