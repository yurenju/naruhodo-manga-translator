/**
 * 全頁 onboarding（#93 畫面定案的版本 A：單欄步驟精靈）。全新安裝時 SW 用新分頁打開；side panel 的「完成設定」
 * 回到停下來的那一步，「登入」「改用內建翻譯」從第 2 步開始（?step=signIn）。
 *
 * 1 說明 → 2 同意並登入（SignIn；按「同意並寄送驗證碼」就記下內建翻譯的同意）→ 3 選擇方案 → 4 到網站的試翻頁試翻一頁（#169），按「完成」關掉分頁。
 * 按下「開始設定」（或回到 onboarding 後那一步的主要按鈕）就請 SW 在背景下載辨識模型，右下角的藥丸顯示進度（#169）。
 * 頁尾「使用自備金鑰」換成一個不在步驟裡的畫面：存 key 並同意自備金鑰的說明，完成後跳到第 4 步。
 * 選了方案或存了 key 就算設定完成（side panel 不再顯示「完成設定」）；之後的同意、登入、模式切換由 SW 接著翻已啟動的分頁。
 */
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { indexedDbApiKeyStore } from '../shared/api-key-store.ts';
import { grantDataConsent, loadConsentState, type ConsentState } from '../shared/data-consent.ts';
import { FREE_PAGES, MONTHLY_PAGES, pageCount, type BillingPeriod } from '../shared/hosted-api.ts';
import { createHostedAccountClient } from '../shared/hosted-account-client.ts';
import { HOSTED_API_URL, loadHostedSession, saveHostedSession, type HostedSession } from '../shared/hosted-session.ts';
import type { Message, ModelStatus, ModelStatusResponse } from '../shared/messages.ts';
import { downloadNotice, downloadPill } from '../shared/model-download.ts';
import { isReauth, loadOnboarding, onboardingRequest, saveOnboarding, startStep, type OnboardingProgress, type OnboardingStep, type RequestedStep } from '../shared/onboarding.ts';
import { savePageMode } from '../shared/page-mode.ts';
import { openPayment, ownPaymentChange, watchPendingPayment, type PendingPayment } from '../shared/payment-return.ts';
import { loadTranslationMode, saveTranslationMode } from '../shared/translation-mode.ts';
import { Badge, Button, Callout } from '../ui/components.tsx';
import { ConsentDisclosure, OwnKeyDataFlow, PolicyLinks } from '../ui/data-flow.tsx';
import { PRACTICE_URL } from '../ui/links.ts';
import { SignIn } from '../ui/sign-in.tsx';
import { billingPeriodOffer } from '../ui/pricing.ts';
import { OfferText } from '../ui/subscribe-button.tsx';
import { DEFAULT_PLAN_CHOICE, PLAN_CHOICES, planChoiceView, type PlanChoice } from './plan-choice.ts';
import { detach, installErrorBoundary, reportUnexpected } from '../shared/errors.ts';

installErrorBoundary('onboarding');

const hostedAccount = createHostedAccountClient({ apiUrl: HOSTED_API_URL, fetch: (url, init) => fetch(url, init) });

const apiKeys = indexedDbApiKeyStore();

const LOGO = 'icons/naruhodo-small.svg';

/** 進度點上的四步。 */
const STEPS: { step: OnboardingStep; title: string }[] = [
  { step: 'intro', title: '說明' },
  { step: 'signIn', title: '同意並登入' },
  { step: 'plan', title: '選擇方案' },
  { step: 'tutorial', title: '開始翻譯' },
];

function Dots({ current }: { current: OnboardingStep }) {
  const index = STEPS.findIndex((s) => s.step === current);
  return (
    <ol class="ob-dots" aria-label="步驟">
      {STEPS.map((s, i) => (
        <li key={s.step} class={i < index ? 'done' : i === index ? 'cur' : undefined} aria-current={i === index ? 'step' : undefined}>
          <span aria-hidden="true">{i + 1}</span>
          {s.title}
        </li>
      ))}
    </ol>
  );
}

/** downloadBytes：模型還沒下載時才有（第 1 步說明會在背景下載多少）。 */
function Intro({ downloadBytes, onNext }: { downloadBytes: number | undefined; onNext: () => void }) {
  return (
    <>
      <h1 class="ob-h1">歡迎使用 Naruhodo</h1>
      <p class="ob-lead">在日文漫畫網站上，把對話框直接換成中文；也可以保留日文、游標移到對話框上看讀音，拿來學日文。</p>
      <div class="ob-price">
        <ul>
          <li>
            用 email 註冊之後，有 <strong>{FREE_PAGES} 頁的免費額度</strong>（大約四話，不會過期），不用輸入付款資料。
          </li>
          <li>
            試用滿意的話，可以訂閱：<OfferText offer={billingPeriodOffer('yearly')} />，或 <OfferText offer={billingPeriodOffer('quarterly')} />，每月可翻 {pageCount(MONTHLY_PAGES)} 頁。
          </li>
          <li>回頭看已經翻過的頁面不會扣頁數；翻譯失敗也不扣。</li>
        </ul>
      </div>
      {downloadBytes !== undefined && <p class="ob-notice">{downloadNotice(downloadBytes)}</p>}
      <Button variant="primary" class="ob-big" onClick={onNext}>
        開始設定
      </Button>
    </>
  );
}

/** 右下角的下載進度（#169）。沒有暫停、取消。 */
function DownloadPill({ status, started }: { status: ModelStatus; started: boolean }) {
  const pill = downloadPill(status, started);
  if (!pill) return null;
  return (
    <p class={pill.done ? 'ob-pill ob-pill--done' : 'ob-pill'} role="status" title="外掛在背景下載辨識日文的模型，只需要一次">
      {!pill.done && <span class="ob-pill__spin" aria-hidden="true" />}
      {pill.text}
    </p>
  );
}

/**
 * 第 3 步的子畫面：向 Worker 讀方案 → 選方案 → 付款頁開在新分頁、等付款完成 → 訂閱中。
 * waitingPayment：url 是付款頁（重新整理後沒有），billingPeriod 是付款的扣款週期。
 * justPaid：在這裡付完款的是「訂閱完成」，本來就訂閱的是「已訂閱」（#167）；limit：讀不到（只知道 Worker 回了 alreadySubscribed）就不顯示頁數。
 */
type PlanState =
  | { kind: 'loading' }
  | { kind: 'choose' }
  | { kind: 'waitingPayment'; url: string; billingPeriod: BillingPeriod }
  | { kind: 'subscribed'; limit: number | undefined; justPaid: boolean };

/**
 * 第 3 步：選擇方案（spec #254 設計稿 C 版：單選清單＋一顆按鈕，選項與按鈕文字在 plan-choice.ts）。一進來先向 Worker 讀一次方案（#167）：
 * 已經訂閱中（剛登入，或已登入時重開 onboarding）就不顯示方案選擇，直接是「已訂閱」並呼叫 onSubscribed；讀不到就照常選方案。
 * 選年繳或季繳按下主按鈕，向 Worker 建立那個扣款週期的 checkout，請 SW 用新分頁打開產品網站的 checkout 頁（Paddle 處理付款）。
 * SW 每隔幾秒查一次方案，確認了就關掉付款分頁、帶讀者回到這裡（#176）。這裡看 SW 記的付款狀態：付款分頁還開著是「在付款分頁完成付款」，
 * 被關掉了是「付款頁已經關閉」；SW 清掉付款狀態時（確認了、或關掉 10 分鐘後放棄）向 Worker 讀一次方案，
 * 訂閱中就換成「訂閱完成」並呼叫 onSubscribed（設定完成），「下一步」才到第 4 步；不是就回到選方案。
 */
function Plan({
  session,
  onChoose,
  onFree,
  onSubscribed,
  onNext,
}: {
  session: HostedSession;
  /** 按了任一個方案（開始下載辨識模型，#169）。 */
  onChoose: () => void;
  onFree: () => void;
  onSubscribed: () => void;
  onNext: () => void;
}) {
  const [state, setState] = useState<PlanState>({ kind: 'loading' });
  const [choice, setChoice] = useState<PlanChoice>(DEFAULT_PLAN_CHOICE);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  /** SW 記的、從 onboarding 發起的付款；undefined＝沒有。 */
  const [pending, setPending] = useState<PendingPayment | undefined>(undefined);

  const free = () => {
    onChoose();
    onFree();
  };

  /** 向 Worker 讀方案：訂閱中回傳 Monthly Page Limit，不是或讀不到回 undefined。 */
  async function subscribedLimit(): Promise<number | undefined> {
    const r = await hostedAccount.account(session.token);
    return r.ok && r.account.quota.plan === 'subscribed' ? r.account.quota.limit : undefined;
  }

  const showSubscribed = (limit: number | undefined, justPaid: boolean) => {
    setState({ kind: 'subscribed', limit, justPaid });
    onSubscribed();
  };

  async function subscribe(billingPeriod: BillingPeriod) {
    onChoose();
    setFailure(undefined);
    const result = await hostedAccount.checkout(session.token, 'zh-tw', billingPeriod);
    if (result.ok) {
      setState({ kind: 'waitingPayment', url: result.url, billingPeriod });
      await openPayment(result.url, 'onboarding', billingPeriod);
    } else if (result.reason === 'alreadySubscribed') {
      // Worker 已經說訂閱中：讀不到頁數上限也照樣是「已訂閱」
      showSubscribed(await subscribedLimit(), false);
    } else setFailure(`付款頁沒有打開：${result.message}`);
  }

  useEffect(() => {
    // active：離開第 3 步（上一步、自備金鑰）之後才回來的結果不再改設定；paying：付款中（重新整理）交給付款狀態處理
    let active = true;
    let paying = false;
    detach(
      subscribedLimit().then((limit) => {
        if (!active || paying) return;
        if (limit !== undefined) showSubscribed(limit, false);
        else setState((s) => (s.kind === 'loading' ? { kind: 'choose' } : s));
      }),
      '打開第 3 步時查是不是已經訂閱',
    );

    let previous: PendingPayment | undefined;
    const stop = watchPendingPayment((next) => {
      const { mine, action } = ownPaymentChange('onboarding', previous, next);
      if (action === 'wait') {
        paying = true;
        setState((s) => (s.kind === 'choose' || s.kind === 'loading' ? { kind: 'waitingPayment', url: '', billingPeriod: next!.billingPeriod } : s));
      }
      if (action === 'settled')
        detach(
          subscribedLimit().then((limit) => {
            if (!active) return;
            if (limit !== undefined) showSubscribed(limit, true);
            else setState((s) => (s.kind === 'waitingPayment' ? { kind: 'choose' } : s));
          }),
          '付款有結果了，查訂閱成功了沒',
        );
      previous = mine;
      setPending(mine);
    });
    return () => {
      active = false;
      stop();
    };
  }, []);

  if (state.kind === 'waitingPayment') {
    // 扣款週期照 SW 記的付款分頁（付款頁開著時改選另一種，讀者付的還是那一頁的）
    const billingPeriod = pending?.billingPeriod ?? state.billingPeriod;
    // 付款頁的網址（重新整理後沒有）：沒有的話重新向 Worker 建一個
    const reopen = () =>
      state.url ? detach(openPayment(state.url, 'onboarding', billingPeriod), '重新打開付款頁') : detach(subscribe(billingPeriod), '重新向 Worker 建付款頁並打開');
    if (pending?.checkoutTabId === null)
      return (
        <>
          <h2 class="ob-h2">付款頁已經關閉</h2>
          <p>還沒付款的話，可以重新打開付款頁，或先用免費額度。</p>
          <div class="naru-row">
            <Button onClick={reopen}>重新打開付款頁</Button>
            <Button variant="ghost" onClick={free}>
              改成先用免費額度
            </Button>
          </div>
          <p class="hint" role="status">
            如果你已經付款，確認後這裡會自動更新。
          </p>
        </>
      );
    return (
      <>
        <h2 class="ob-h2">在付款分頁完成付款</h2>
        <p>
          你選的是 <OfferText offer={billingPeriodOffer(billingPeriod)} />。付款頁已經在另一個分頁打開（由 Paddle 處理付款）。付款完成後，會自動帶你回到這裡。
        </p>
        <div class="naru-row">
          <Button onClick={reopen}>回到付款頁</Button>
          <Button variant="ghost" onClick={free}>
            改成先用免費額度
          </Button>
        </div>
      </>
    );
  }
  if (state.kind === 'loading')
    return (
      <p class="hint" role="status">
        正在讀取方案…
      </p>
    );
  if (state.kind === 'subscribed')
    return (
      <>
        <h2 class="ob-h2">{state.justPaid ? '訂閱完成' : '已訂閱'}</h2>
        {!state.justPaid && (
          <p>
            已登入 <strong>{session.email}</strong>，這個帳號已經訂閱，不用再選方案。
          </p>
        )}
        <Callout tone="info">
          <p>
            {state.limit === undefined
              ? '✓ 已訂閱。'
              : `✓ 已訂閱：每月可翻 ${pageCount(state.limit)} 頁，${state.justPaid ? '每個月的今天重置' : '從訂閱那天起每月同一天重置'}。`}
          </p>
        </Callout>
        <Button variant="primary" class="ob-big" onClick={onNext}>
          下一步
        </Button>
      </>
    );
  const view = planChoiceView(choice);
  return (
    <>
      <h2 class="ob-h2">選擇方案</h2>
      <p>
        已登入 <strong>{session.email}</strong>。預設先用免費額度，之後隨時可以在「帳號與訂閱」訂閱。
      </p>
      <fieldset class="ob-choices">
        <legend class="ob-choices__legend">方案</legend>
        {PLAN_CHOICES.map((option) => (
          <label key={option.choice} class={option.choice === choice ? 'ob-choice ob-choice--on' : 'ob-choice'}>
            <input type="radio" name="plan" checked={option.choice === choice} onChange={() => setChoice(option.choice)} />
            <span class="ob-choice__text">
              <span>
                <strong>{option.title}</strong>
                {option.detail}
                {option.recommended && <Badge tone="solid">推薦</Badge>}
              </span>
              <span class="hint">{option.note}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div class="ob-choice-action">
        <Button variant="primary" class="ob-big" onClick={() => (view.billingPeriod ? detach(subscribe(view.billingPeriod), '選了付費方案，打開付款頁') : free())}>
          {view.button}
        </Button>
        <p class="hint">{view.note}</p>
      </div>
      {failure && (
        <Callout tone="danger" role="alert">
          <p>{failure}</p>
        </Callout>
      )}
    </>
  );
}

/**
 * 走完 onboarding 的新讀者從「閱讀」開始（#185）。Side Panel on Activation 不動（#269）：沒存過值就是開的，
 * 只想看漫畫的人在側邊欄的 ⚙ 設定關掉。進到第 4 步就寫好，Practice Spread 試翻也照這個設定走。
 */
function useReadingDefaults() {
  useEffect(() => {
    detach(savePageMode('read'), '新讀者的 Page Mode 從「閱讀」開始');
  }, []);
}

/** 點圖示時卡住、在這裡解決之後（#185）：回到漫畫分頁，SW 接著翻畫面上還沒翻的頁（#93），不必再點一次圖示。 */
function ReturnToManga({ from }: { from: number }) {
  return (
    <>
      <h2 class="ob-h2">設定好了</h2>
      <p>回到漫畫後會自動接著翻譯，不用再點一次圖示。</p>
      <Button
        variant="primary"
        class="ob-big"
        onClick={() =>
          detach(
            chrome.runtime
              .sendMessage({ type: 'onboarding:return', tabId: from } satisfies Message)
              // 送不到也照樣關掉這一頁（改成顯示錯誤畫面是另一個 UX 決定），只是先留下紀錄
              .catch((e: unknown) => reportUnexpected('onboarding', e, '「回到漫畫」的訊息沒送到 SW'))
              .then(() => window.close()),
            '「回到漫畫」',
          )
        }
      >
        回到漫畫
      </Button>
    </>
  );
}

/** 重新登入、沒有漫畫分頁可以回去（讀者自己打開 onboarding）：登入就解決了，不帶去選擇方案。 */
function SignedInDone({ email }: { email: string | undefined }) {
  return (
    <>
      <h2 class="ob-h2">{email ? `已登入 ${email}` : '設定好了'}</h2>
      <p>可以關掉這個分頁了。</p>
    </>
  );
}

/**
 * 補同意（Data Use Consent）：還登入著、只是內建翻譯的資料使用說明改版了。內容跟 side panel 的說明卡一樣（data-flow.tsx），
 * 同意就解決了，不用重收驗證碼。
 */
function ConsentUpdate({ updated, onAccept }: { updated: boolean; onAccept: () => void }) {
  return (
    <section aria-label="資料使用說明" class="sign-in">
      <ConsentDisclosure mode="hosted" updated={updated} />
      <p class="hint">
        <PolicyLinks />
      </p>
      <Button variant="primary" class="ob-big" onClick={onAccept}>
        同意並啟用翻譯
      </Button>
    </section>
  );
}

/** 第 4 步：到網站的試翻頁，用真的工具列圖示翻一次 Practice Spread（釘選圖示的教學在試翻頁上）。onboarding 分頁不自動關。 */
function TryPractice() {
  useReadingDefaults();
  return (
    <>
      <h2 class="ob-h2">設定完成，來試翻一頁吧</h2>
      <p>我們準備了一張試翻頁的日文漫畫，這一頁不會用到額度。</p>
      <div class="naru-row">
        <Button variant="primary" class="ob-big" onClick={() => detach(chrome.tabs.create({ url: PRACTICE_URL }), '打開試翻頁')}>
          到試翻頁試試看
        </Button>
        <Button class="ob-big" onClick={() => window.close()}>
          完成
        </Button>
      </div>
      <p class="hint">
        之後在任何日文漫畫網站，點工具列上的 Naruhodo 圖示或按 <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> 就能翻譯。
      </p>
      <p class="hint">點圖示時會一起打開側邊欄，列出讀音與譯文。只想看漫畫的話，可以在側邊欄的 ⚙ 設定關掉「點圖示時也打開側邊欄」。</p>
    </>
  );
}

/** 頁尾「使用自備金鑰」：按「同意並儲存」同時代表同意自備金鑰版的資料使用說明。 */
function OwnKey({ onSaved, onBack }: { onSaved: (key: string) => void; onBack: () => void }) {
  const [draft, setDraft] = useState('');
  return (
    <section aria-label="使用自備金鑰">
      <h2 class="ob-h2">使用自備金鑰</h2>
      <p>用你自己的 Anthropic API key 翻譯：不需要帳號，也沒有頁數限制，費用由 Anthropic 直接向你收取。</p>
      <OwnKeyDataFlow />
      <p class="hint">
        <PolicyLinks />
      </p>
      <form
        class="ob-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) onSaved(draft.trim());
        }}
      >
        <label class="ob-field">
          Claude API key
          <input type="password" autocomplete="off" spellcheck={false} required value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
        </label>
        <Button variant="primary" type="submit">
          同意並儲存
        </Button>
      </form>
      <p>
        <Button variant="link" onClick={onBack}>
          回到內建翻譯
        </Button>
      </p>
    </section>
  );
}

/**
 * requested＋from：點圖示時卡住（#185），解決了那一步就到「回到漫畫」，不走後面的步驟。
 * 重新登入（isReauth：設定早就完成、在用內建翻譯）也一樣，登入或補同意完直接回到漫畫，不顯示進度點與「← 上一步」。
 */
function Onboarding({ requested, from }: { requested: RequestedStep | undefined; from: number | undefined }) {
  const [progress, setProgress] = useState<OnboardingProgress | undefined>(undefined);
  const [session, setSession] = useState<HostedSession | null>(null);
  const [step, setStep] = useState<OnboardingStep | undefined>(undefined);
  const [modelStatus, setModelStatus] = useState<ModelStatus>({ state: 'idle' });
  const [downloadBytes, setDownloadBytes] = useState<number | undefined>(undefined);
  const [downloadStarted, setDownloadStarted] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [consent, setConsent] = useState<ConsentState>('none');

  useEffect(() => {
    detach(
      Promise.all([loadOnboarding(), loadHostedSession(), loadConsentState('hosted'), loadTranslationMode()]).then(([stored, saved, consentState, mode]) => {
        const again = isReauth(stored, mode);
        setProgress(stored);
        setSession(saved ?? null);
        setReauth(again);
        setConsent(consentState);
        // 已登入但沒同意（同意的版本更新了）：只補同意，不重收驗證碼
        setStep(startStep(stored, { signedIn: Boolean(saved), consented: consentState === 'agreed', reauth: again }, requested));
      }),
      '讀 onboarding 進度、登入、同意與翻譯模式，決定從哪一步開始',
    );
  }, []);

  // 模型狀態跟 side panel 一樣：先問一次，再聽 offscreen 的廣播
  useEffect(() => {
    const listener = (message: Message) => {
      if (message.type === 'models:status') setModelStatus(message.status);
    };
    chrome.runtime.onMessage.addListener(listener);
    detach(
      chrome.runtime.sendMessage<Message, ModelStatusResponse>({ type: 'panel:getModelStatus' }).then((r) => {
        setModelStatus(r.status);
        setDownloadBytes(r.downloadBytes);
      }),
      '問 SW 模型下載到哪了',
    );
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  /** 在背景下載辨識模型（#169）：每一步的主要按鈕都會呼叫；已經在下載或已下載就不再請求。 */
  function startDownload() {
    if (downloadStarted || modelStatus.state !== 'idle') return;
    setDownloadStarted(true);
    detach(chrome.runtime.sendMessage({ type: 'onboarding:prefetchModels' } satisfies Message), '請 SW 在背景下載辨識模型');
  }

  /** 換到下一步，並記下停在哪裡（side panel 的「完成設定」回到這裡）；設定早就完成的（例如從設定頁來登入）不改回未完成。 */
  function go(next: OnboardingStep) {
    setStep(next);
    if (progress !== 'done' && (next === 'intro' || next === 'signIn' || next === 'plan')) {
      setProgress(next);
      detach(saveOnboarding(next), '記下 onboarding 停在哪一步');
    }
  }

  /** 設定完成：side panel 不再顯示「完成設定」。 */
  async function complete() {
    setProgress('done');
    await saveOnboarding('done');
  }

  /** 登入或補同意之後：重新登入的回到漫畫（沒有漫畫分頁就是「可以關掉這個分頁」），其他到選擇方案。 */
  const afterAccess = (): OnboardingStep => (reauth ? 'return' : 'plan');

  /** 設定完成之後：從漫畫分頁卡住來的回到漫畫，其他照常到第 4 步。 */
  const afterSetup = (): OnboardingStep => (from === undefined ? 'tutorial' : 'return');

  async function finish() {
    await complete();
    setStep(afterSetup());
  }

  if (step === undefined) return null;
  const back = (to: OnboardingStep) => (
    <p class="ob-back">
      <Button variant="link" onClick={() => go(to)}>
        ← 上一步
      </Button>
    </p>
  );
  return (
    <div class="ob">
      <header class="ob-brand">
        <img src={LOGO} alt="" width={24} height={24} />
        Naruhodo
      </header>
      {!(reauth || step === 'consent' || step === 'ownKey' || step === 'return') && <Dots current={step} />}
      <main class="ob-card">
        {step === 'intro' && (
          <Intro
            downloadBytes={modelStatus.state === 'idle' ? downloadBytes : undefined}
            onNext={() => {
              startDownload();
              go(session ? 'plan' : 'signIn');
            }}
          />
        )}
        {step === 'signIn' && (
          <SignIn
            auth={hostedAccount}
            onConsent={() => {
              startDownload();
              return grantDataConsent('hosted');
            }}
            onSignedIn={async (signedIn) => {
              await saveHostedSession(signedIn);
              // side panel 重新讀 session；SW 接著翻已啟動分頁裡還沒翻的頁
              detach(chrome.runtime.sendMessage({ type: 'session:changed' } satisfies Message), '通知 SW 與 side panel 登入了');
              setSession(signedIn);
              // 設定早就完成、在用內建翻譯（只是登出過）：登入就解決了
              go(afterAccess());
            }}
            emailFooter={reauth ? undefined : back('intro')}
          />
        )}
        {step === 'consent' && (
          <ConsentUpdate
            updated={consent === 'outdated'}
            onAccept={() => {
              startDownload();
              // 同意寫進 chrome.storage 時 SW 就接著翻已啟動分頁裡還沒翻的頁
              detach(
                grantDataConsent('hosted').then(() => go(afterAccess())),
                '記下內建翻譯的同意，往下一步',
              );
            }}
          />
        )}
        {step === 'plan' && session && (
          <>
            <Plan
              session={session}
              onChoose={startDownload}
              onFree={() => detach(saveTranslationMode('hosted').then(finish), '選了免費方案，完成設定')}
              // 付款完成或本來就訂閱就算設定完成，就算沒按「下一步」就關掉分頁也一樣
              onSubscribed={() => detach(saveTranslationMode('hosted').then(complete), '已經訂閱，完成設定')}
              onNext={() => setStep(afterSetup())}
            />
            {back('signIn')}
          </>
        )}
        {step === 'tutorial' && <TryPractice />}
        {step === 'return' && (from !== undefined ? <ReturnToManga from={from} /> : <SignedInDone email={session?.email} />)}
        {step === 'ownKey' && (
          <OwnKey
            onSaved={(key) => {
              startDownload();
              // key 先存好，同意與模式寫進 chrome.storage 時 SW 才翻得了已啟動的分頁
              detach(
                apiKeys
                  .set(key)
                  .then(() => grantDataConsent('ownKey'))
                  .then(() => saveTranslationMode('ownKey'))
                  .then(finish),
                '存自備金鑰、同意與翻譯模式，完成設定',
              );
            }}
            onBack={() => go('intro')}
          />
        )}
      </main>
      {step !== 'ownKey' && step !== 'return' && step !== 'consent' && (
        <p class="ob-foot">
          已經有 Anthropic API key？
          <Button variant="link" onClick={() => setStep('ownKey')}>
            使用自備金鑰
          </Button>
        </p>
      )}
      <DownloadPill status={modelStatus} started={downloadStarted} />
    </div>
  );
}

const { step: requested, from } = onboardingRequest(location.search);
render(<Onboarding requested={requested} from={from} />, document.getElementById('app')!);
