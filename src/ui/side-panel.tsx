/**
 * side panel 的純畫面（#108）：只吃「現在要顯示什麼」與一組 callback，不碰 chrome.*、IndexedDB 或任何 store，
 * 外掛（src/sidepanel/main.tsx 的 container）與產品網站都 render 這一個。樣式在 side-panel.css，
 * 全部以根元素 .naru-side-panel 為範圍，放進 shadow root（再載入 tokens.css、components.css）就完整。
 */
import { Fragment, type ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { FREE_PAGES, pageCount, type BillingPeriod, type Quota } from '../shared/hosted-api.ts';
import type { LineRef, ModelStatus, PageView, StripStatus } from '../shared/messages.ts';
import { megabytes } from '../shared/model-download.ts';
import type { PageMode } from '../shared/page-mode.ts';
import { detach } from '../shared/errors.ts';
import { findReportedLine, reportedNotes } from '../shared/problem-report.ts';
import { loadPunctuationFont } from '../shared/punctuation-face.ts';
import type { StaleReason } from '../shared/series-notes.ts';
import { currentDisplay, lineDisplay, type LineDisplay, type TranscriptDisplay } from '../shared/transcript-display.ts';
import { DEFAULT_DISPLAY_SETTINGS, type DisplaySettings } from '../shared/display-settings.ts';
import type { TranslationMode } from '../shared/translation-mode.ts';
import type { UsedNote } from '../shared/translator.ts';
import { Button, Callout, PageHeader, SegmentedControl, type SegmentOption } from './components.tsx';
import type { ConsentState } from '../shared/data-consent.ts';
import { ConsentDisclosure } from './data-flow.tsx';
import { PRIVACY_URL } from './links.ts';
import { SubscriptionPrice } from './subscribe-button.tsx';
import { Transcript, TranscriptHeading } from './transcript.tsx';
import {
  canTranslate,
  chargeNote,
  hasUntranslated,
  panelLayout,
  pageTurn,
  panelNotices,
  quotaView,
  stripView,
  setupNotices,
  parentPage,
  sidePanelScreen,
  sidePanelView,
  subscribedNoticeText,
  type EndView,
  type FooterView,
  type PageTurn,
  type PanelNotice,
  type PanelPage,
  type PageEntry,
  type QuotaLineView,
  type QuotaView,
  type SeriesAsk,
  type ConsentCard,
  type SetupNotice,
  type TranslationAccess,
} from './view.ts';

/** 辨識模型無法使用：提示位置排第一（U14）。下載、載入中的進度在底部固定列（ModelProgress）。 */
function ModelErrorCallout({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Callout tone="danger" role="alert">
      <p>辨識模型無法使用：{message}</p>
      <Button onClick={onRetry}>重試</Button>
    </Callout>
  );
}

/** 底部固定列裡辨識模型的下載、載入進度（U14：不是要讀者做事的提示，不佔逐字稿上方）。 */
function ModelProgress({ model }: { model: NonNullable<FooterView['model']> }) {
  return (
    <div role="status" aria-label="辨識模型" class="model-row">
      {model === 'loading' ? (
        <span>載入辨識模型中…</span>
      ) : (
        <>
          <span>
            第一次使用，下載辨識模型中：{megabytes(model.loaded)} / {megabytes(model.total)} MB
          </span>
          <progress value={model.loaded} max={model.total} />
        </>
      )}
    </div>
  );
}

/** 逐字稿的共用狀態：每句顯示哪些部分（依 Page Mode 與設定，#76）與 hover 同步（#39）。 */
interface TranscriptSync {
  lines: LineDisplay;
  /** 頁面上滑鼠所在的那句。 */
  hovered: LineRef | undefined;
  /** 滑過 panel 的某行 → 頁面上那句高亮；null＝離開。 */
  onLineHover: (line: LineRef | null) => void;
  /** 朗讀（#379）；沒給就沒有朗讀鈕。 */
  readAloud: SidePanelReadAloud | undefined;
}

/** side panel 的朗讀：一次只唸一句，跨頁也一樣。 */
export interface SidePanelReadAloud {
  /** 正在唸的那句。 */
  speaking: LineRef | undefined;
  /** 有沒有日文語音。 */
  available: boolean;
  toggle: (line: LineRef, text: string) => void;
}

const STALE_TEXT: Record<StaleReason, string> = {
  notes: '角色與用語已更新，這頁是更新前翻的',
  version: '翻譯模型或 prompt 已更新，這頁是用舊版翻的',
};

/** 重翻要花什麼（view.ts 的 chargeNote）。 */
type Charge = ReturnType<typeof chargeNote>;

/** 「重新翻譯」＋按鈕下面扣多少的小字（不另外確認，按鈕放置方案）；disabled＝額度不夠。 */
function RetranslateButton({ note, disabled, onClick }: { note: string | undefined; disabled: boolean; onClick: () => void }) {
  const noteId = useId();
  return (
    <>
      <Button variant="secondary" onClick={onClick} disabled={disabled} aria-describedby={note && noteId}>
        重新翻譯
      </Button>
      {note && (
        <small id={noteId} class="charge-note">
          {note}
        </small>
      )}
    </>
  );
}

/** 過時只提示、不自動重翻（spec #27 第 4.3 節）；按「重新翻譯」只重翻這一頁。 */
function StaleHint({ reason, charge, onRetranslate }: { reason: StaleReason; charge: Charge; onRetranslate: () => void }) {
  return (
    <Callout tone="warn" role="group" aria-label="過時提示">
      <span>{STALE_TEXT[reason]}</span>
      <RetranslateButton note={charge?.text} disabled={charge?.enough === false} onClick={onRetranslate} />
    </Callout>
  );
}

/** 還在辨識：幾條灰色的骨架行，暗示句子等一下出現在這裡（進度的字在頁首）。 */
function TranscriptSkeleton() {
  return (
    <div class="transcript-skeleton" aria-hidden="true">
      {[
        [72, 48],
        [58, 36],
        [80, 52],
      ].map(([original, translation]) => (
        <div key={original} class="transcript-skeleton__row">
          <span class="transcript-skeleton__num" />
          <span class="transcript-skeleton__lines">
            <span style={{ width: `${original}%` }} />
            <span style={{ width: `${translation}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** 頁首右側的進度（辨識中、翻譯中）：跟翻好後的「快取・2.4 秒」同一個位置，同一件事只在這裡說一次。 */
function PageProgress({ text }: { text: string }) {
  return (
    <p class="page-progress" role="status" aria-label="進度">
      <span class="page-progress__dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {text}
    </p>
  );
}

function PageItem({
  entry: { page, side, heading, translationStatus, progress },
  onRetry,
  onRetranslate,
  staleCharge,
  sync,
  onReport,
}: {
  entry: PageEntry;
  onRetry: () => void;
  onRetranslate: () => void;
  staleCharge: Charge;
  sync: TranscriptSync;
  /** 某一句的旗子：進到「回報這一句」。 */
  onReport: ((line: LineRef) => void) | undefined;
}) {
  const { transcript } = page;
  const { lines, hovered, onLineHover, readAloud } = sync;
  const headingId = useId();
  return (
    <li aria-labelledby={headingId}>
      <PageHeader
        id={headingId}
        side={side}
        heading={heading}
        status={
          progress ? (
            <PageProgress text={progress} />
          ) : (
            translationStatus && (
              <p class="translation-status" role="status" aria-label="翻譯狀態">
                {translationStatus}
              </p>
            )
          )
        }
      />
      {transcript.state === 'analyzing' && <TranscriptSkeleton />}
      {transcript.state === 'error' && <Callout tone="danger">辨識失敗：{transcript.message}</Callout>}
      {transcript.state === 'done' && transcript.stale && !transcript.translating && (
        <StaleHint reason={transcript.stale} charge={staleCharge} onRetranslate={onRetranslate} />
      )}
      {transcript.state === 'done' && transcript.translateError && (
        <Callout tone="danger" role="alert">
          <p>翻譯失敗，改顯示 kuromoji 讀音：{transcript.translateError}</p>
          <Button onClick={onRetry}>重試</Button>
        </Callout>
      )}
      {transcript.state === 'done' && (
        <Transcript
          // 重新翻譯時換 key：收合列回到收起（U17：每頁從收起開始，重新翻譯也算）
          key={transcript.translating ? 'translating' : 'shown'}
          text={transcript.text}
          translated={transcript.translated}
          show={lines}
          hoveredId={hovered?.pageHash === page.pageHash ? hovered.lineId : undefined}
          onHover={(lineId) => onLineHover(lineId === null ? null : { pageHash: page.pageHash, lineId })}
          onReport={onReport && ((lineId) => onReport({ pageHash: page.pageHash, lineId }))}
          readAloud={
            readAloud && {
              speakingId: readAloud.speaking?.pageHash === page.pageHash ? readAloud.speaking.lineId : undefined,
              available: readAloud.available,
              onToggle: (lineId, text) => readAloud.toggle({ pageHash: page.pageHash, lineId }, text),
            }
          }
        />
      )}
    </li>
  );
}

/**
 * 資料使用說明卡（shared/data-consent.ts）：目前翻譯模式還沒同意就固定顯示在最上面，啟動前、從內建選單打開時都一樣。
 * 自備金鑰沒同意過、或兩種模式的說明改版時出現；內建翻譯還登入著的讀者在這裡補同意，不用重新登入。
 * 內容跟 onboarding 的補同意畫面共用（data-flow.tsx）。按了「同意並啟用翻譯」，已啟動的分頁直接開始翻譯（SW）。
 */
function DataConsentCard({ mode, card, onAccept }: { mode: TranslationMode; card: Exclude<ConsentCard, undefined>; onAccept: () => void }) {
  return (
    <section aria-label="資料使用說明">
      <Callout tone="warn">
        <ConsentDisclosure mode={mode} updated={card === 'updated'} />
        <p>
          詳見
          <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
            隱私權政策
          </a>
          。不同意也能使用，只會顯示原文與讀音。
        </p>
        <Button variant="primary" onClick={onAccept}>
          同意並啟用翻譯
        </Button>
      </Callout>
    </section>
  );
}

/**
 * 逐字稿上方的設定提示（view.ts 的 setupNotices 決定顯示哪一個）。「尚未登入」的版面與文案照 #91 畫面定案、
 * 內建翻譯提示照 #93：「登入」「改用內建翻譯」打開 onboarding 的第 2 步，「使用自備金鑰」打開設定頁。
 */
function SetupNoticeCallout({
  notice,
  onSignIn,
  onUseOwnKey,
  onDismissHostedHint,
}: {
  notice: SetupNotice;
  onSignIn: () => void;
  onUseOwnKey: () => void;
  onDismissHostedHint: () => void;
}) {
  if (notice === 'noKey')
    return <Callout tone="warn">尚未設定 API key：只顯示原文與讀音（kuromoji 推測），未翻譯。請按右上角的 ⚙ 打開設定，輸入 key。</Callout>;
  if (notice === 'hostedHint')
    return (
      <Callout class="naru-callout--stack" role="group" aria-label="內建翻譯提示">
        <p>現在也可以改用內建翻譯：用 email 登入就能翻，不用自備 API key。新帳號有 {FREE_PAGES} 頁免費額度。</p>
        <div class="naru-row">
          {/* 按任何一個都算關掉，不再出現 */}
          <Button
            onClick={() => {
              onDismissHostedHint();
              onSignIn();
            }}
          >
            改用內建翻譯
          </Button>
          <Button variant="ghost" onClick={onDismissHostedHint}>
            不用了
          </Button>
        </div>
      </Callout>
    );
  if (notice !== 'signedOut') return null;
  return (
    <Callout tone="warn" class="naru-callout--stack" role="group" aria-label="尚未登入">
      <p>
        <strong>尚未登入</strong>：只顯示原文與讀音。
      </p>
      <div class="naru-row">
        <Button variant="primary" onClick={onSignIn}>
          登入
        </Button>
        <Button variant="link" onClick={onUseOwnKey}>
          使用自備金鑰
        </Button>
      </div>
    </Callout>
  );
}

/** 「查看方案」：打開帳號頁（跟 Page 上的紅色標籤一樣）。沒給 onViewPlans（網站上的展示）時停用。 */
function ViewPlansButton({ variant, onViewPlans }: { variant: 'primary' | 'link'; onViewPlans: (() => void) | undefined }) {
  return (
    <Button variant={variant} disabled={!onViewPlans} onClick={onViewPlans}>
      查看方案
    </Button>
  );
}

/**
 * 額度用完（#92、#94 畫面定案）：逐字稿上方的 warn Callout。已翻過的頁照常顯示快取的譯文，新的頁只有原文與讀音。
 * 免費額度用完有年繳、季繳兩行價格與「查看方案」；本月額度用完只有「使用自備金鑰」（等重置）。
 */
function QuotaExhaustedCallout({
  exhausted,
  onViewPlans,
  onUseOwnKey,
}: {
  exhausted: NonNullable<QuotaView['exhausted']>;
  onViewPlans: (() => void) | undefined;
  onUseOwnKey: () => void;
}) {
  return (
    <Callout tone="warn" class="naru-callout--stack" role="group" aria-label="額度已用完">
      <p>
        <strong>{exhausted.title}</strong>
      </p>
      <p>{exhausted.body}</p>
      {exhausted.offers && <SubscriptionPrice offers={exhausted.offers} />}
      <div class="naru-row">
        {exhausted.offers && <ViewPlansButton variant="primary" onViewPlans={onViewPlans} />}
        <Button variant="link" onClick={onUseOwnKey}>
          使用自備金鑰
        </Button>
      </div>
    </Callout>
  );
}

/** 剩餘頁數那一行：平常在逐字稿最下面，快用完、用完時在固定列並用警告色（按鈕放置方案）。 */
function QuotaLine({ line, onViewPlans }: { line: QuotaLineView; onViewPlans: (() => void) | undefined }) {
  return (
    <div role="status" aria-label="剩餘額度" class={`status-row quota-row${line.warn ? ' quota-row--warn' : ''}`}>
      <span>{line.text}</span>
      {line.plansLink && <ViewPlansButton variant="link" onViewPlans={onViewPlans} />}
    </div>
  );
}

/**
 * 底部固定列（#77、#92；按鈕放置方案）：有事才出現，最多一顆按鈕——模型下載進度、「N 頁還沒翻譯」＋「翻譯此頁」、快用完或用完的額度。
 * 辨識中、翻譯中不在這裡：各頁的頁首已經說了。
 * 放在 main 外面才是 contentinfo landmark。
 */
function PanelFooter({ footer, onTranslate, onViewPlans }: { footer: FooterView; onTranslate: () => void; onViewPlans: (() => void) | undefined }) {
  const { quota, plans, model, row } = footer;
  return (
    <footer aria-label="狀態列">
      {model && <ModelProgress model={model} />}
      {quota && (
        // 免費額度用完：primary「查看方案」跟那行同一行，但放在 status 外面，狀態只念剩餘頁數
        <div class="status-row">
          <QuotaLine line={quota} onViewPlans={onViewPlans} />
          {plans && <ViewPlansButton variant="primary" onViewPlans={onViewPlans} />}
        </div>
      )}
      {row && (
        <div class="status-row">
          <span>{pageCount(row.untranslated)} 頁還沒翻譯</span>
          {/* 只翻辨識好、還沒翻的頁，不重新擷取（規則在 translateAction） */}
          <Button variant="primary" onClick={onTranslate}>
            翻譯此頁
          </Button>
        </div>
      )}
    </footer>
  );
}

/**
 * 逐字稿最下面的「這個畫面」（按鈕放置方案）：秒數（自備金鑰加模型、費用）、平常的剩餘頁數、條漫計頁合成一塊資訊，
 * 下面是「重新翻譯」（回報翻譯問題改在每一句的旗子）。「重新翻譯」會從辨識整個重來、扣頁，平常很少用，所以不放固定列；
 * 扣多少寫在按鈕下面的小字，不另外確認。
 */
function ScreenEnd({
  end,
  onRetranslate,
  onViewPlans,
}: {
  end: EndView;
  onRetranslate: () => void;
  onViewPlans: (() => void) | undefined;
}) {
  const { retranslate } = end;
  const noteId = useId();
  const info = end.summary || end.quota || end.strip;
  return (
    <section class="screen-end" aria-label="這個畫面">
      <h2 class="screen-end__title">這個畫面</h2>
      {info && (
        <div class="screen-end__info">
          {end.summary && (
            <p role="status" aria-label="翻譯摘要">
              {end.summary}
            </p>
          )}
          {end.quota && <QuotaLine line={end.quota} onViewPlans={onViewPlans} />}
          {end.strip && (
            <div role="status" aria-label="條漫計費" class="status-row quota-row">
              <span>{end.strip}</span>
            </div>
          )}
        </div>
      )}
      {retranslate && (
        <div class="screen-end__actions">
          <Button variant="secondary" onClick={onRetranslate} disabled={retranslate.disabled} aria-describedby={retranslate.note && noteId}>
            重新翻譯
          </Button>
        </div>
      )}
      {retranslate?.note && (
        <small id={noteId} class="charge-note">
          {retranslate.note}
        </small>
      )}
    </section>
  );
}

/** Page Mode 的兩個選項：側邊欄的「漫畫頁面」列與設定頁的「頁面模式」共用。 */
export const PAGE_MODES: readonly SegmentOption<PageMode>[] = [
  { value: 'read', label: '閱讀', description: '漫畫頁面直接顯示中文' },
  { value: 'learn', label: '學習', description: '漫畫頁面保留日文，游標移到對話框上看讀音；逐字稿的譯文也先收起來' },
];

/**
 * Page Mode 切換（spec #70、#73）：全域設定，外掛存在 chrome.storage.local；頁面上的 content script 自己聽變更。
 * 學習時頁面不擦字、不畫譯文，翻譯照常進行。一行寫著「漫畫頁面」，跟逐字稿標題列的顯示選單分開，各自標出管哪裡（U15）；
 * 名稱用小標的樣式、不加圖示（空心方框的圖示會被看成 checkbox）。兩種模式的說明在按鈕的 hover 提示裡。
 */
function PageModeSwitch({ mode, choose }: { mode: PageMode; choose: (mode: PageMode) => void }) {
  return (
    <div class="page-mode">
      <span class="page-mode__label" aria-hidden="true">
        漫畫頁面
      </span>
      <SegmentedControl label="頁面模式" options={PAGE_MODES} value={mode} onChange={choose} />
    </div>
  );
}

/** 標題：logo（外掛 icon 的小尺寸母檔）＋名稱。 */
function Title({ logoSrc }: { logoSrc: string }) {
  return (
    <h1 class="title">
      <img src={logoSrc} alt="" width={24} height={24} />
      Naruhodo
    </h1>
  );
}

/** 齒輪圖示（⚙：打開設定頁）。 */
function GearIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

/** ⚙：直接打開設定頁（不常用的功能都在設定頁裡）。 */
function SettingsButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Button variant="icon" aria-label="設定" onClick={onOpen}>
      <GearIcon />
    </Button>
  );
}

/** 標題列的作品（U13：原本的作品卡）：作品名稱，日文原名用淺色小字放第二行；整顆按鈕打開作品頁。 */
export interface SeriesHeader {
  title: string;
  subtitle: string | undefined;
  /** 還沒確認的作品（view.ts 的 seriesActions）：提示位置顯示作品確認。 */
  ask: SeriesAsk | undefined;
}

/**
 * 標題列左邊的作品名稱（U13）。Chrome 自己的側邊面板標題列已經寫了 Naruhodo，所以啟動後這裡換成作品，作品卡不再另外佔一塊。
 * 包在 h1 裡：作品名稱是這個畫面的標題。
 */
function SeriesTitle({ series, onOpen }: { series: SeriesHeader; onOpen: () => void }) {
  return (
    <h1 class="panel-header__series">
      <button type="button" class="series-title" aria-label={`作品：${series.title}`} onClick={onOpen}>
        <span class="series-card__names">
          {/* 名稱最多兩行；› 緊接在名稱後面（放在截斷的元素外面，長名稱截掉的是名稱，› 還在），看得出整個名稱是一顆按鈕 */}
          <span class="series-title__line">
            <span class="series-title__name">{series.title}</span>
            <span class="series-title__chevron" aria-hidden="true">
              ›
            </span>
          </span>
          {series.subtitle && (
            <span class="series-card__original" lang="ja">
              {series.subtitle}
            </span>
          )}
        </span>
      </button>
    </h1>
  );
}

/**
 * 作品確認（#186 的問句列，U14 從作品卡搬到提示位置）：猜到原名是［是］［換一部］，猜不出來是［取名字］［選一部］。
 * 名稱就在正上方的標題列，這裡不再重複，只是一條窄的問句列。
 * 不擋翻譯，所以排在額度用完、已訂閱後面（順序在 view.ts 的 panelNotices）。
 */
function SeriesAskCallout({
  ask,
  onConfirm,
  onRename,
  onPick,
}: {
  ask: SeriesAsk;
  onConfirm: () => void;
  onRename: () => void;
  onPick: () => void;
}) {
  return (
    <Callout class="series-ask" role="group" aria-label="確認作品">
      <span class="series-ask__question">{ask === 'confirm' ? '上面的作品對嗎？' : '看不出是哪部作品'}</span>
      <div class="naru-row">
        {ask === 'confirm' ? (
          <Button variant="primary" onClick={onConfirm}>
            是
          </Button>
        ) : (
          <Button variant="primary" onClick={onRename}>
            取名字
          </Button>
        )}
        <Button onClick={onPick}>{ask === 'confirm' ? '換一部' : '選一部'}</Button>
      </div>
    </Callout>
  );
}

/** 條漫計頁的說明（#282）：按「知道了」之後不再出現（U14），只留逐字稿最下面「本話已計 N 頁」。沒給 onDismiss（網站的展示）就沒有按鈕。 */
function StripNoticeCallout({ text, onDismiss }: { text: string; onDismiss: (() => void) | undefined }) {
  return (
    <Callout class="naru-callout--stack" role="group" aria-label="條漫計頁">
      <p>{text}</p>
      {onDismiss && (
        <div class="naru-row">
          <Button variant="ghost" onClick={onDismiss}>
            知道了
          </Button>
        </div>
      )}
    </Callout>
  );
}

/**
 * 逐字稿上方唯一的提示位置（U14，順序在 view.ts 的 panelNotices）：只顯示最要緊的一張，其他收成「還有 N 則提示」並寫出是哪幾則；
 * 展開後照順序排在下面。展開狀態不記：換了畫面上的 Page 就收起來（呼叫端用 key 重設）。
 */
function NoticeSlot({ notices, render }: { notices: ReturnType<typeof panelNotices>; render: (notice: PanelNotice) => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const { shown, rest, more } = notices;
  if (!shown) return null;
  return (
    <div class="notice-slot">
      {render(shown)}
      {open && rest.map((n) => <Fragment key={n}>{render(n)}</Fragment>)}
      {more && (
        <button type="button" class="notice-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? (
            <span class="notice-more__text">收起</span>
          ) : (
            <>
              <span class="notice-more__count" aria-hidden="true">
                {more.count}
              </span>
              <span class="notice-more__text">還有 {more.count} 則提示</span>
              <span class="notice-more__names">{more.names}</span>
            </>
          )}
          <span aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
      )}
    </div>
  );
}

/** 「停止」：墨色小方塊＋字，跟 ⚙ 並排在標題列。只是停止翻譯這個分頁、不是危險動作，所以不用紅色。 */
function StopButton({ onStop }: { onStop: () => void }) {
  return (
    <Button variant="ghost" class="panel-header__stop" aria-label="停止翻譯這個分頁" onClick={onStop}>
      <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true">
        <rect width="9" height="9" rx="1.5" fill="currentColor" />
      </svg>
      停止
    </Button>
  );
}

export interface SidePanelProps {
  /** 有已啟動的 tab：顯示 Page Mode 與逐字稿；false＝只顯示「請點外掛圖示啟動」。 */
  running: boolean;
  /** 沒啟動的原因是這個 tab 的作品剛被刪掉（#214）：顯示「這部作品已刪除」取代「請點外掛圖示啟動」。 */
  seriesDeleted?: boolean;
  pages: PageView[];
  modelStatus: ModelStatus;
  /** 翻譯模式與能不能翻（內建翻譯有沒有登入、自備金鑰有沒有 key）；不能翻時顯示提示。 */
  access: TranslationAccess;
  /** 目前翻譯模式的資料使用同意；沒同意就顯示說明卡（內建翻譯沒登入時除外，同意在登入時取得），undefined＝還在讀（不顯示）。 */
  consent: ConsentState | undefined;
  pageMode: PageMode;
  /** 頁面上滑鼠所在的那句（逐字稿那行高亮）。 */
  hovered: LineRef | undefined;
  /** 標題旁的 logo（外掛是 icons/naruhodo-small.svg）。 */
  logoSrc: string;
  onPageModeChange: (mode: PageMode) => void;
  /** 逐字稿的顯示方式（Display Level 與振り仮名開關）；依 Page Mode 用其中一個。 */
  transcriptDisplay: TranscriptDisplay;
  onTranscriptDisplayChange: (display: TranscriptDisplay) => void;
  /** ⚙ 設定頁「顯示」的兩個開關（學習模式直接顯示譯文、羅馬拼音）；沒給＝預設（都關，產品網站的展示）。 */
  displaySettings?: DisplaySettings;
  /** 重新擷取頁面（模型錯誤的「重試」）。 */
  onScan: () => void;
  /** 翻譯這個 tab 的頁；給 pageHash 就只重翻那一頁。 */
  onTranslate: (pageHash?: string) => void;
  /** 底部的「重新翻譯」：畫面上的頁從辨識開始整個重來（Retranslation）。 */
  onRetranslate: () => void;
  /** 標題列的「停止」（ADR 0003）：停止翻譯這個 tab 並關掉 side panel。沒給就不顯示（網站的展示沒有分頁可停）。 */
  onStop?: () => void;
  /** 滑過逐字稿的某行；null＝離開。 */
  onLineHover: (line: LineRef | null) => void;
  /**
   * 逐字稿每一句的朗讀鈕（Read Aloud，#379）。沒給就沒有（網站上的展示）；給了也要同意了目前版本的資料使用說明才有
   * （沒有本機日文語音時句子會送到線上語音服務）。
   */
  readAloud?: SidePanelReadAloud;
  /** 說明卡的「同意並啟用翻譯」：記下目前翻譯模式的同意。 */
  onAcceptConsent: () => void;
  /** 「尚未登入」與額度用完的「使用自備金鑰」：切到自備金鑰（設定頁同時打開）。 */
  onUseOwnKey: () => void;
  /** 「登入」「改用內建翻譯」：外掛打開 onboarding 的第 2 步（同意並登入）。 */
  onSignIn: () => void;
  /** onboarding 做完了沒（#93）；false＝只顯示「完成設定」。沒給＝完成（網站上）。 */
  setupComplete?: boolean;
  /** 「完成設定」：打開 onboarding，回到停下來的那一步。 */
  onFinishSetup?: () => void;
  /** 從舊版更新、仍用自備金鑰：顯示一次「現在也可以改用內建翻譯」。 */
  hostedHint?: boolean;
  /** 內建翻譯提示的任何一個按鈕：記下已經關掉。 */
  onDismissHostedHint?: () => void;
  /** 內建翻譯的剩餘額度（Worker 的 GET /v1/account）；undefined＝還在讀、沒登入或自備金鑰。 */
  quota?: Quota;
  /** 這個分頁正在讀 Strip（條漫，#282）時，它到目前計了幾句、幾頁；不是 Strip 時 undefined。 */
  strip?: StripStatus;
  /** 「查看方案」：打開帳號與訂閱頁（spec #254）；沒給時（網站上的展示）按鈕停用。 */
  onViewPlans?: () => void;
  /** 帳號頁發起的付款確認了（#176）：顯示一次「已訂閱」，帶付款的扣款週期。 */
  subscribedNotice?: BillingPeriod;
  onDismissSubscribedNotice?: () => void;
  /**
   * 逐字稿每一句的旗子「回報翻譯問題」（Problem Report，GLOSSARY）：copy 把那一句的報告寫進剪貼簿，open 打開 Discussions 的回報表單，
   * notes 讀這部作品的 Series Notes（「回報這一句」預覽裡的「這一句用到的角色與用語」，只列原文出現在那一句裡的）。
   * 沒給就沒有旗子（網站上的展示）。
   */
  reportProblem?: { copy: (line: LineRef) => Promise<ReportCopyResult>; open: () => void; notes: () => Promise<readonly UsedNote[] | undefined> };
  /** 條漫計頁的說明按過「知道了」（U14）：不再顯示。 */
  stripNoticeSeen?: boolean;
  onDismissStripNotice?: () => void;
  /**
   * 這個 tab 的作品（U13：標題列的作品名稱，原本的作品卡，#186）；undefined＝還在讀、沒啟動或沒有作品（網站的展示），
   * 標題列改回 logo＋Naruhodo。
   */
  series?: SeriesHeader;
  /** 作品確認的「是」。 */
  onConfirmSeries?: () => void;
  /** 打開作品頁之前（#191）；rename＝作品確認的「取名字」，作品頁一打開就顯示取名字表單。 */
  onOpenSeries?: (opts: { rename: boolean }) => void;
  /** 以下是只有外掛 container 才有的區塊（會讀寫 store、送 chrome 訊息）；沒給就不顯示（沒有設定頁就沒有 ⚙）。 */
  /** 「設定」頁的內容（標題列由 SidePanel 畫）。 */
  renderSettings?: (close: () => void) => ComponentChildren;
  /**
   * 作品頁（作品身分＋Series Notes）與換一部作品的內容（#191，標題列由 SidePanel 畫）；
   * navigate 換到另一頁，undefined＝回到逐字稿。
   */
  renderSeries?: (page: SeriesPage, navigate: (page: SeriesPage | undefined) => void) => ComponentChildren;
}

/** 從標題列的作品名稱與作品確認打得開的頁（#191）。 */
export type SeriesPage = Extract<PanelPage, 'series' | 'seriesPick'>;

/**
 * 沒做完 onboarding（#93 畫面定案）：只有置中的大 logo、名稱、「設定還沒完成」與「完成設定」，沒有頂部的狀態與 ⚙。
 * 設定頁（#326）也用這一個：還沒同意資料使用說明，不能先選好翻譯方式。
 */
export function FinishSetup({ logoSrc, onFinishSetup }: { logoSrc: string; onFinishSetup: (() => void) | undefined }) {
  return (
    <div class="naru-side-panel">
      <main class="finish-setup">
        <img src={logoSrc} alt="" width={48} height={48} />
        <h1>Naruhodo</h1>
        <p>設定還沒完成</p>
        <Button variant="primary" onClick={onFinishSetup}>
          完成設定
        </Button>
      </main>
    </div>
  );
}

const PAGE_TITLES: Record<PanelPage, string> = { settings: '設定', series: '作品', seriesPick: '換一部作品' };

/** 整個取代 side panel 的一頁（設定、作品頁…）：頂部是「←」＋標題，沒有逐字稿與底部狀態列。 */
function PanelPageView({ title, onBack, children }: { title: string; onBack: () => void; children: ComponentChildren }) {
  return (
    <div class="naru-side-panel">
      <main>
        <div class="panel-header">
          <Button variant="icon" aria-label="返回" onClick={onBack}>
            ←
          </Button>
          <h1 class="title">{title}</h1>
        </div>
        {children}
      </main>
    </div>
  );
}

/** 「複製報告」的結果：lineGone＝讀者按下去時那一句已經不在畫面上（翻了頁、重新翻譯過），要回逐字稿重選。 */
export type ReportCopyResult = 'copied' | 'lineGone';

/** 「回報這一句」畫面要顯示的那一句。 */
interface ReportTarget {
  line: LineRef;
  /** 右上角的「右頁 · 第 3 句」。 */
  where: string;
  original: string;
  /** 讀者畫面上的譯文（shared/problem-report.ts 的 seenTranslation）；null＝沒有譯文。 */
  translation: string | null;
}

/** 從畫面上的 Page 找回旗子點的那一句；翻了頁、重新翻譯後找不到就是 undefined（回到逐字稿）。 */
function reportTarget(entries: readonly PageEntry[], line: LineRef): ReportTarget | undefined {
  const found = findReportedLine(entries.map((e) => e.page), line);
  if (!found.found) return undefined;
  return { line, where: `${entries[found.pageIndex]!.heading.title} · 第 ${found.order} 句`, original: found.original, translation: found.translation };
}

/**
 * 按下旗子之後的「回報這一句」（設計稿「按下旗子之後」）：說明、報告內容的預覽、「複製報告並打開回報表單」。
 * 沒有勾選框，文字一律附上；學習模式也顯示看到的譯文。
 * 先複製再開分頁（開了分頁 side panel 就失去焦點，剪貼簿寫不進去）。複製好之後留著說明與「再複製一次」：
 * 讀者到 GitHub 之前可能又複製了別的東西。
 */
function ReportLineView({ target, copy, open, notes: loadNotes, onBack }: { target: ReportTarget; onBack: () => void } & NonNullable<SidePanelProps['reportProblem']>) {
  const [copied, setCopied] = useState<ReportCopyResult | 'failed' | undefined>(undefined);
  // 這一句用到的 Notes Entry：跟報告用同一個挑法（reportedNotes）；讀不到就不顯示那一列，報告照樣產生。
  // 只在進到這個畫面時讀一次：換一句會用新的 key 重新掛載，而 loadNotes 每次 render 都是新的函式
  const [notes, setNotes] = useState<UsedNote[]>([]);
  useEffect(() => detach(loadNotes().then((all) => setNotes(reportedNotes(all, target.original))), '讀這一句用到的角色與用語'), []);
  const copyReport = async () => {
    try {
      const result = await copy(target.line);
      setCopied(result);
      return result === 'copied';
    } catch (e) {
      console.warn('copy problem report failed', e);
      setCopied('failed');
      return false;
    }
  };
  const copyThenOpen = () => detach(copyReport().then((ok) => ok && open()), '複製問題回報，再打開回報頁');
  return (
    <div class="naru-side-panel">
      <main class="report-line">
        <div class="panel-header report-line__header">
          <Button variant="icon" aria-label="回到逐字稿" onClick={onBack}>
            ←
          </Button>
          <h1 class="title">回報這一句</h1>
          <span class="report-line__where">{target.where}</span>
        </div>
        <p class="report-line__lead">按下面的按鈕會複製一份報告，貼到 GitHub 的回報表單就好。報告裡有我們修這一句需要的資訊：</p>
        <section class="report-line__preview" aria-label="報告裡的內容">
          <div>
            <span class="report-line__key">原文</span>
            <span lang="ja" class="report-line__original">
              {target.original}
            </span>
          </div>
          <div>
            <span class="report-line__key">你看到的譯文</span>
            {target.translation === null ? (
              <span class="report-line__none">沒有譯文</span>
            ) : (
              <span lang="zh-Hant" class="report-line__translation">
                {target.translation}
              </span>
            )}
          </div>
          {notes.length > 0 && (
            <div>
              <span class="report-line__key">這一句用到的角色與用語</span>
              <ul class="report-line__notes" aria-label="這一句用到的角色與用語">
                {notes.map((n) => (
                  <li key={n.原文}>
                    <span lang="ja">{n.原文}</span> → {n.譯文}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p class="report-line__more">另外還有這一句在頁面上的位置，以及外掛的版本和設定。</p>
        </section>
        <div class="report-line__actions">
          {copied === undefined && (
            <Button variant="primary" onClick={copyThenOpen}>
              複製報告並打開回報表單
            </Button>
          )}
          {copied === 'copied' && (
            <Callout role="status" class="naru-callout--stack">
              <p>報告已複製。請貼到 GitHub 表單第一個「報告」欄位。</p>
              <div class="naru-row">
                <Button variant="ghost" onClick={() => detach(copyReport(), '複製問題回報')}>
                  再複製一次
                </Button>
                <Button variant="ghost" onClick={open}>
                  打開回報表單
                </Button>
              </div>
            </Callout>
          )}
          {copied === 'lineGone' && (
            <Callout role="alert" class="naru-callout--stack">
              <p>那一句已經不在畫面上，請回逐字稿重選。</p>
              <div class="naru-row">
                <Button variant="ghost" onClick={onBack}>
                  回到逐字稿
                </Button>
              </div>
            </Callout>
          )}
          {copied === 'failed' && (
            <Callout role="alert" class="naru-callout--stack">
              <p>沒辦法複製報告，請再按一次。</p>
              <div class="naru-row">
                <Button variant="ghost" onClick={copyThenOpen}>
                  再試一次
                </Button>
              </div>
            </Callout>
          )}
          <p class="report-line__note">請貼到表單第一個「報告」欄位。表單送出後是公開的。</p>
        </div>
      </main>
    </div>
  );
}

export function SidePanel(props: SidePanelProps) {
  const { running, pages, modelStatus, access, consent, pageMode, hovered, onScan, onTranslate } = props;
  const saved = props.transcriptDisplay;
  const display = currentDisplay(pageMode, saved);
  const [page, setPage] = useState<PanelPage | undefined>(undefined);
  // 旗子點的那一句（「回報這一句」畫面）；undefined＝逐字稿
  const [reporting, setReporting] = useState<LineRef | undefined>(undefined);
  const turn = useRef<PageTurn>({ hashes: [], turn: 0 });
  // 逐字稿譯文的標點字型（side-panel.css 的 .translation）；外掛、產品網站的展示都 render 這個元件，所以在這裡載入
  useEffect(() => detach(loadPunctuationFont(), '載入譯文的標點字型'), []);

  // 作品頁跟著已啟動的 tab：停用了（停止、作品被刪掉，#214）就回到主畫面，之後再啟動也不會停在舊的作品頁
  const onSeriesPage = page === 'series' || page === 'seriesPick';
  useEffect(() => {
    if (!running && onSeriesPage) setPage(undefined);
  }, [running, onSeriesPage]);
  // 回報的那一句不在畫面上了（翻頁、重新翻譯、停止）：回到逐字稿
  const view = sidePanelView(pages, access.mode);
  const target = running && reporting && props.reportProblem ? reportTarget(view.pages, reporting) : undefined;
  useEffect(() => {
    if (reporting && !target) setReporting(undefined);
  }, [reporting, target]);

  const close = () => setPage(undefined);
  const screen = sidePanelScreen({ setupComplete: props.setupComplete ?? true, page: !running && onSeriesPage ? undefined : page });
  if (screen === 'finishSetup') return <FinishSetup logoSrc={props.logoSrc} onFinishSetup={props.onFinishSetup} />;
  if (screen !== 'transcript') {
    const back = () => setPage(parentPage(screen));
    const content = {
      settings: () => props.renderSettings?.(close),
      series: () => props.renderSeries?.('series', setPage),
      seriesPick: () => props.renderSeries?.('seriesPick', setPage),
    }[screen];
    return (
      <PanelPageView title={PAGE_TITLES[screen]} onBack={back}>
        {content()}
      </PanelPageView>
    );
  }
  // 頂部（#77、U13）：作品名稱（沒有作品時是 logo＋Naruhodo）、停止、⚙。「已啟動」不再另外標：有停止就代表在翻（U16）。
  // 停止也可以點外掛圖示（側邊欄開著時，ADR 0003）；⚙ 直接打開設定頁
  const series = running ? props.series : undefined;
  const openSeries = (target: SeriesPage, rename = false) => {
    props.onOpenSeries?.({ rename });
    setPage(target);
  };
  const header = (
    <div class="panel-header">
      {series ? <SeriesTitle series={series} onOpen={() => openSeries('series')} /> : <Title logoSrc={props.logoSrc} />}
      <span class="panel-header__spacer" />
      {running && props.onStop && <StopButton onStop={props.onStop} />}
      {props.renderSettings && <SettingsButton onOpen={() => setPage('settings')} />}
    </div>
  );
  const done = pages.filter((p) => p.transcript.state === 'done');
  const untranslated = hasUntranslated(pages);
  const setup = setupNotices({ access, consent, untranslated, hostedHint: props.hostedHint });
  const useOwnKey = () => {
    props.onUseOwnKey();
    setPage('settings');
  };
  const quota = quotaView(access, props.quota);
  const strip = stripView(access, props.strip);
  // 沒啟動的畫面只有說明卡與「已訂閱」（付款確認後讀者被帶回來時，side panel 不一定已經啟動）
  const notices = panelNotices({
    modelError: running && modelStatus.state === 'error',
    consent: setup.consentCard !== undefined,
    setup: running ? setup.notice : undefined,
    quotaExhausted: running && quota.exhausted !== undefined,
    seriesAsk: series?.ask !== undefined,
    subscribed: props.subscribedNotice !== undefined,
    strip: running && strip !== undefined && !props.stripNoticeSeen,
  });
  const renderNotice = (notice: PanelNotice): ComponentChildren => {
    switch (notice) {
      case 'modelError':
        return modelStatus.state === 'error' && <ModelErrorCallout message={modelStatus.message} onRetry={onScan} />;
      case 'consent':
        return setup.consentCard && <DataConsentCard mode={access.mode} card={setup.consentCard} onAccept={props.onAcceptConsent} />;
      case 'signedOut':
      case 'noKey':
      case 'hostedHint':
        return (
          <SetupNoticeCallout notice={notice} onSignIn={props.onSignIn} onUseOwnKey={useOwnKey} onDismissHostedHint={() => props.onDismissHostedHint?.()} />
        );
      case 'quotaExhausted':
        return quota.exhausted && <QuotaExhaustedCallout exhausted={quota.exhausted} onViewPlans={props.onViewPlans} onUseOwnKey={useOwnKey} />;
      case 'seriesAsk':
        return (
          series?.ask && (
            <SeriesAskCallout
              ask={series.ask}
              onConfirm={() => props.onConfirmSeries?.()}
              onRename={() => openSeries('series', true)}
              onPick={() => openSeries('seriesPick')}
            />
          )
        );
      case 'subscribed':
        return (
          props.subscribedNotice && (
            <Callout tone="info" class="naru-callout--stack" role="group" aria-label="已訂閱">
              <p>{subscribedNoticeText(props.subscribedNotice)}</p>
              <div class="naru-row">
                <Button variant="ghost" onClick={() => props.onDismissSubscribedNotice?.()}>
                  知道了
                </Button>
              </div>
            </Callout>
          )
        );
      case 'strip':
        return strip && <StripNoticeCallout text={strip.notice} onDismiss={props.onDismissStripNotice} />;
    }
  };
  // 翻頁（畫面上的 Page 全換掉，規則在 view.ts 的 pageTurn）就重設：「還有 N 則提示」回到收起
  turn.current = pageTurn(turn.current, pages.map((p) => p.pageHash));
  const noticeSlot = <NoticeSlot key={turn.current.turn} notices={notices} render={renderNotice} />;
  if (!running)
    return (
      <div class="naru-side-panel">
        <main>
          {header}
          {noticeSlot}
          {props.seriesDeleted ? (
            <Callout role="status">這部作品已刪除。重新啟動外掛會當成新的作品開始翻譯。</Callout>
          ) : (
            <p>請點外掛圖示啟動</p>
          )}
        </main>
      </div>
    );
  if (target && props.reportProblem) return <ReportLineView key={`${target.line.pageHash}/${target.line.lineId}`} target={target} {...props.reportProblem} onBack={() => setReporting(undefined)} />;
  const translate = () => onTranslate();
  // 沒登入、沒 key、還沒同意時按了也送不出去：不放「翻譯此頁」，由上面的設定提示帶路
  const layout = panelLayout({ pages, access, translatable: canTranslate(access, consent === 'agreed'), quota: props.quota, strip, modelStatus });
  const staleCharge = chargeNote(access, props.quota, strip !== undefined, 1);
  const sync: TranscriptSync = {
    lines: lineDisplay(display, props.displaySettings ?? DEFAULT_DISPLAY_SETTINGS),
    hovered,
    onLineHover: props.onLineHover,
    readAloud: consent === 'agreed' ? props.readAloud : undefined,
  };
  return (
    <div class="naru-side-panel">
      <main>
        {header}
        {/* 提示（含作品確認）緊接在標題列下面：作品確認問的就是上面那個名稱 */}
        {noticeSlot}
        <PageModeSwitch mode={pageMode} choose={props.onPageModeChange} />
        {done.length > 0 && (
          <TranscriptHeading
            display={display}
            onLevel={(level) => props.onTranscriptDisplayChange({ ...saved, level })}
            onFurigana={(furigana) => props.onTranscriptDisplayChange({ ...saved, furigana })}
          />
        )}
        {/* 不是錯誤：首頁、目錄頁本來就沒有 Page（縮圖太小不算），讓讀者知道外掛是刻意沒翻 */}
        {pages.length === 0 && <Callout role="status">這個畫面沒有找到漫畫頁</Callout>}
        <ul aria-label="Page">
          {view.pages.map((entry) => (
            // 同一個 anchor 可能有兩個 Page（Spread），key 要帶 Page 身分
            <PageItem
              key={`${entry.page.anchorId}/${entry.page.pageHash}`}
              entry={entry}
              onRetry={translate}
              onRetranslate={() => onTranslate(entry.page.pageHash)}
              staleCharge={staleCharge}
              sync={sync}
              onReport={props.reportProblem && setReporting}
            />
          ))}
        </ul>
        {layout.end && (
          <ScreenEnd
            end={layout.end}
            onRetranslate={props.onRetranslate}
            onViewPlans={props.onViewPlans}
          />
        )}
      </main>
      {layout.footer && <PanelFooter footer={layout.footer} onTranslate={translate} onViewPlans={props.onViewPlans} />}
    </div>
  );
}
