/**
 * 全頁 onboarding（#93 的單欄步驟精靈，#410 改成只用自己的 API key）。全新安裝時 SW 用新分頁打開；side panel 的「完成設定」
 * 回到停下來的那一步，「設定 API Key」（?step=ownKey）與內建翻譯現有帳號的「登入」（?step=signIn）只處理那一件事。
 *
 * 1 說明 → 2 設定 API Key（key-setup.tsx；存 key、同意、測試連線）→ 3 到網站的試翻頁試翻一頁（#169），按「完成」關掉分頁。
 * 按下「開始設定」（或回到 onboarding 後那一步的主要按鈕）就請 SW 在背景下載辨識模型，右下角的藥丸顯示進度（#169）。
 * 連線成功或選了「先不設定，只看原文和讀音」就算設定完成（side panel 不再顯示「完成設定」）；之後的同意、登入、模式切換由 SW 接著翻已啟動的分頁。
 */
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { grantDataConsent, loadConsentState, type ConsentState } from '../shared/data-consent.ts';
import { createHostedAccountClient } from '../shared/hosted-account-client.ts';
import { HOSTED_API_URL, loadHostedSession, saveHostedSession, type HostedSession } from '../shared/hosted-session.ts';
import { useHostedStopped } from '../shared/hosted-clock.ts';
import { hostedStopText } from '../shared/hosted-stop.ts';
import type { Message, ModelStatus, ModelStatusResponse } from '../shared/messages.ts';
import { downloadNotice, downloadPill } from '../shared/model-download.ts';
import { loadOnboarding, onboardingRequest, saveKeySkipped, saveOnboarding, startStep, type OnboardingProgress, type OnboardingStep, type RequestedStep } from '../shared/onboarding.ts';
import { ownKeySetupDeps, setUpOwnKey } from '../shared/own-key-setup.ts';
import { savePageMode } from '../shared/page-mode.ts';
import { loadTranslationMode, saveTranslationMode, type TranslationMode } from '../shared/translation-mode.ts';
import { Button, Callout } from '../ui/components.tsx';
import { ConsentDisclosure, PolicyLinks } from '../ui/data-flow.tsx';
import { KeySetup } from '../ui/key-setup.tsx';
import { ANNOUNCEMENT_URL, PRACTICE_URL } from '../ui/links.ts';
import { SignIn } from '../ui/sign-in.tsx';
import { detach, installErrorBoundary, reportUnexpected } from '../shared/errors.ts';

installErrorBoundary('onboarding');

const hostedAccount = createHostedAccountClient({ apiUrl: HOSTED_API_URL, fetch: (url, init) => fetch(url, init) });

const LOGO = 'icons/naruhodo-small.svg';

/** 進度點上的三步。 */
const STEPS: { step: OnboardingStep; title: string }[] = [
  { step: 'intro', title: '說明' },
  { step: 'ownKey', title: '設定 API Key' },
  { step: 'tutorial', title: '試翻一頁' },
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
      <div class="ob-explain">
        <p>
          <strong>翻譯需要 Claude API Key</strong>
        </p>
        <p>Naruhodo 會使用你的 API Key 進行翻譯。你需要先在 Anthropic 儲值，再建立一組 API Key，下一步會帶你完成。</p>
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
 * 走完 onboarding 的新讀者從「閱讀」開始（#185）。Side Panel on Activation 不動（#269）：沒存過值就是開的，
 * 只想看漫畫的人在側邊欄的 ⚙ 設定關掉。進到試翻那一步就寫好，Practice Spread 試翻也照這個設定走。
 */
function useReadingDefaults() {
  useEffect(() => {
    detach(savePageMode('read'), '新讀者的 Page Mode 從「閱讀」開始');
  }, []);
}

/** 請 SW 切回漫畫分頁，關掉這一頁。 */
const returnToManga = (from: number) =>
  detach(
    chrome.runtime
      .sendMessage({ type: 'onboarding:return', tabId: from } satisfies Message)
      // 送不到也照樣關掉這一頁（改成顯示錯誤畫面是另一個 UX 決定），只是先留下紀錄
      .catch((e: unknown) => reportUnexpected('onboarding', e, '「回到漫畫」的訊息沒送到 SW'))
      .then(() => window.close()),
    '「回到漫畫」',
  );

/** 點圖示時卡住、在這裡解決之後（#185）：回到漫畫分頁，SW 接著翻畫面上還沒翻的頁（#93），不必再點一次圖示。 */
function ReturnToManga({ from }: { from: number }) {
  return (
    <>
      <h2 class="ob-h2">設定好了</h2>
      <p>回到漫畫後會自動接著翻譯，不用再點一次圖示。</p>
      <Button variant="primary" class="ob-big" onClick={() => returnToManga(from)}>
        回到漫畫
      </Button>
    </>
  );
}

/** 只處理一件事、沒有漫畫分頁可以回去（讀者自己打開的）：做完就解決了。email＝剛登入的帳號。 */
function Done({ email }: { email: string | undefined }) {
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

function Connected() {
  return (
    <Callout tone="ok" role="status">
      <p>✓ 連線成功，這組 key 可以用。</p>
    </Callout>
  );
}

/** 第 3 步：到網站的試翻頁，用真的工具列圖示翻一次 Practice Spread（釘選圖示的教學在試翻頁上）。onboarding 分頁不自動關。 */
function TryPractice() {
  useReadingDefaults();
  return (
    <>
      <Connected />
      <h2 class="ob-h2">翻一頁試試看</h2>
      <p>我們準備了一張自己畫的漫畫。打開之後，點工具列上的 Naruhodo 圖示，對話框就會換成中文。</p>
      <img class="ob-practice" src="practice-spread.webp" alt="試翻頁的漫畫：兩頁日文漫畫" />
      <p>試翻也會用你的 key，兩頁的費用不到 US$0.01。</p>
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

/** 「先不設定，只看原文和讀音」：說明現在能做什麼、之後從哪裡再打開設定。 */
function Skipped({ from }: { from: number | undefined }) {
  return (
    <>
      <h2 class="ob-h2">先看原文和讀音</h2>
      <p>在日文漫畫網站點工具列上的 Naruhodo 圖示，側邊欄會列出每一句的原文和讀音，不會翻譯。</p>
      <p>想翻譯的時候，按側邊欄的「設定 API Key」就會回到剛才的步驟。</p>
      <Button variant="primary" class="ob-big" onClick={() => (from === undefined ? window.close() : returnToManga(from))}>
        {from === undefined ? '完成' : '回到漫畫'}
      </Button>
    </>
  );
}

/**
 * requested：只處理那一件事（登入、補同意、設定 API Key），不顯示進度點；做完就回到漫畫（from），沒有漫畫分頁就是「可以關掉這個分頁」。
 */
function Onboarding({ requested, from }: { requested: RequestedStep | undefined; from: number | undefined }) {
  const [progress, setProgress] = useState<OnboardingProgress | undefined>(undefined);
  const [session, setSession] = useState<HostedSession | null>(null);
  const [step, setStep] = useState<OnboardingStep | undefined>(undefined);
  const [modelStatus, setModelStatus] = useState<ModelStatus>({ state: 'idle' });
  const [downloadBytes, setDownloadBytes] = useState<number | undefined>(undefined);
  const [downloadStarted, setDownloadStarted] = useState(false);
  const stopped = useHostedStopped();
  const [mode, setMode] = useState<TranslationMode>('ownKey');
  const [keySuffix, setKeySuffix] = useState<string | undefined>(undefined);
  const [consent, setConsent] = useState<ConsentState>('none');

  useEffect(() => {
    detach(
      Promise.all([loadOnboarding(), loadHostedSession(), loadConsentState('hosted'), ownKeySetupDeps.keys.get(), loadTranslationMode()]).then(([stored, saved, consentState, key, currentMode]) => {
        setMode(currentMode);
        setProgress(stored);
        setSession(saved ?? null);
        setConsent(consentState);
        setKeySuffix(key?.slice(-4));
        // 已登入但沒同意（同意的版本更新了）：只補同意，不重收驗證碼
        setStep(startStep(stored, { signedIn: Boolean(saved), consented: consentState === 'agreed' }, requested));
      }),
      '讀 onboarding 進度、登入、同意、API key 與翻譯模式，決定從哪一步開始',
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

  /** 換到下一步，並記下停在哪裡（side panel 的「完成設定」回到這裡）；設定早就完成的（自己重開 onboarding）不改回未完成。 */
  function go(next: OnboardingStep) {
    setStep(next);
    if (progress !== 'done' && (next === 'intro' || next === 'ownKey')) {
      setProgress(next);
      detach(saveOnboarding(next), '記下 onboarding 停在哪一步');
    }
  }

  /** 設定完成：side panel 不再顯示「完成設定」。 */
  async function complete() {
    setProgress('done');
    await saveOnboarding('done');
  }

  /** 存 key、同意並測試連線；成功就算設定完成。 */
  async function saveKey(draft: string) {
    startDownload();
    const result = await setUpOwnKey(draft, ownKeySetupDeps);
    if (result.ok) {
      await complete();
      setStep(requested ? 'return' : 'tutorial');
    }
    return result;
  }

  /** 先不設定：只看原文和讀音。沒有帳號的讀者改成自備金鑰（更新前裝好、還沒登入過的是內建翻譯），才不會再請他登入。 */
  async function skipKey() {
    await saveKeySkipped(true);
    if (!session) await saveTranslationMode('ownKey');
    await complete();
    setStep('skipped');
  }

  /** 內建翻譯的讀者「之後再說」：模式不動，停止日期之前照常翻譯；點圖示時不再自動打開這一頁，通知還在。 */
  async function later() {
    await saveKeySkipped(true);
    if (from === undefined) window.close();
    else returnToManga(from);
  }

  if (step === undefined) return null;
  /** 內建翻譯的讀者從通知來（#412）。照打開時的模式：存好 key 之後模式就變了。 */
  const switching = requested === 'ownKey' && mode === 'hosted';
  return (
    <div class="ob">
      <header class="ob-brand">
        <img src={LOGO} alt="" width={24} height={24} />
        Naruhodo
      </header>
      {!requested && step !== 'skipped' && <Dots current={step} />}
      <main class="ob-card">
        {step === 'intro' && (
          <Intro
            downloadBytes={modelStatus.state === 'idle' ? downloadBytes : undefined}
            onNext={() => {
              startDownload();
              go('ownKey');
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
              setStep('return');
            }}
          />
        )}
        {step === 'consent' && (
          <ConsentUpdate
            updated={consent === 'outdated'}
            onAccept={() => {
              startDownload();
              // 同意寫進 chrome.storage 時 SW 就接著翻已啟動分頁裡還沒翻的頁
              detach(
                grantDataConsent('hosted').then(() => setStep('return')),
                '記下內建翻譯的同意',
              );
            }}
          />
        )}
        {step === 'ownKey' && (
          <>
            {switching ? (
              <>
                <h2 class="ob-h2">改用自備 API Key</h2>
                <p>
                  {hostedStopText(stopped).setup}
                  <a href={ANNOUNCEMENT_URL} target="_blank" rel="noreferrer">
                    為什麼停止？
                  </a>
                </p>
              </>
            ) : (
              <>
                <h2 class="ob-h2">設定 API Key</h2>
                <p>還沒有的話，照這三步申請，大約五分鐘。</p>
              </>
            )}
            <KeySetup savedSuffix={keySuffix} onSubmit={saveKey} />
            <p class="ob-back">
              {switching ? (
                <Button variant="link" onClick={() => detach(later(), '之後再設定 API key')}>
                  之後再說
                </Button>
              ) : (
                <Button variant="link" onClick={() => detach(skipKey(), '先不設定 API key')}>
                  先不設定，只看原文和讀音
                </Button>
              )}
            </p>
          </>
        )}
        {step === 'tutorial' && <TryPractice />}
        {step === 'skipped' && <Skipped from={from} />}
        {step === 'return' && (
          <>
            {requested === 'ownKey' && <Connected />}
            {from !== undefined ? <ReturnToManga from={from} /> : <Done email={requested === 'ownKey' ? undefined : session?.email} />}
          </>
        )}
      </main>
      <DownloadPill status={modelStatus} started={downloadStarted} />
    </div>
  );
}

const { step: requested, from } = onboardingRequest(location.search);
render(<Onboarding requested={requested} from={from} />, document.getElementById('app')!);
