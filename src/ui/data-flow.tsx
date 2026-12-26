/**
 * 兩種翻譯模式的資料流向說明（#93）：讀者按「同意並寄送驗證碼」「同意並儲存」「同意並啟用翻譯」時同意的就是這些文字。
 * 內建翻譯：onboarding 的登入（SignIn）；自備金鑰：設定 API Key 的步驟（key-setup.tsx）與 side panel 的資料使用說明卡。
 * 內容要跟 PRIVACY.md 一致，兩邊一起改。是不是 Material Change（要重新同意）照 ADR 0015 判斷：是的話把
 * shared/data-consent-version.ts 裡那個模式的 DATA_CONSENT_VERSION 加一、CONSENT_CHANGES 改寫成這次改了什麼（跟那個模式無關的升版寫 undefined）；
 * 不是的話（界線內的新數字、新設定、改寫文字）不升版，文字仍要涵蓋新的欄位。
 * 升版時也把這次改到的條目標成 changed（拿掉上一次的）：補同意時那幾條加上螢光底，讀者一眼看得出改了哪裡。
 */
import { CONSENT_CHANGES } from '../shared/data-consent-version.ts';
import type { TranslationMode } from '../shared/translation-mode.ts';
import { PRIVACY_URL, TERMS_URL } from './links.ts';

const LOCAL = '對話框偵測與文字辨識都在這台電腦上進行，不會上傳圖片，也不會送出網址。';
/** 朗讀（#379，GLOSSARY 的 Read Aloud）：兩種模式一樣。 */
const READ_ALOUD = '按下朗讀時，那一句日文交給 Chrome 唸出來。這台電腦沒有日文語音的話，Chrome 會把那一句傳到 Google 的語音服務合成聲音。';

/** 說明的一條；changed＝目前版本改到的（補同意時加螢光底）。 */
interface FlowItem {
  text: string;
  changed?: boolean;
}

/** highlight＝補同意（同意過舊版）：目前版本改到的條目加螢光底（<mark>，讀屏也知道是標示的部分）。 */
function FlowList({ items, highlight }: { items: readonly FlowItem[]; highlight: boolean }) {
  return (
    <ul>
      {items.map(({ text, changed }) => (
        <li key={text}>{highlight && changed ? <mark class="naru-changed">{text}</mark> : text}</li>
      ))}
    </ul>
  );
}

const HOSTED_FLOW: readonly FlowItem[] = [
  { text: LOCAL },
  {
    text: '辨識出的日文文字、同一部作品前幾頁的原文與譯文、作品的角色與用語、作品名稱，以及用來判斷是哪部作品的網頁標題，會傳到 Naruhodo 的服務，再交給 Anthropic 翻譯。Naruhodo 的服務不保存這些文字與作品名。',
  },
  {
    text: 'Naruhodo 的服務會保存你的 email、登入紀錄、剩餘頁數、訂閱狀態，以及每次翻譯與猜作品名稱的用量與外掛的使用情況（只有數字與外掛產生的隨機作品編號，不含內容，刪除帳號後匿名保留）；驗證碼信由 Resend 寄出。',
  },
  { text: READ_ALOUD, changed: true },
];

const OWN_KEY_FLOW: readonly FlowItem[] = [
  { text: LOCAL },
  {
    text: '辨識出的日文文字、前幾頁的原文與譯文、作品的角色與用語、作品名稱，以及用來判斷是哪部作品的網頁標題，會用你的 API key 直接傳到 Anthropic 翻譯，不經過 Naruhodo 的服務。',
  },
  { text: 'API key 只存在這台電腦的外掛裡。' },
  { text: READ_ALOUD, changed: true },
];

export function HostedDataFlow({ highlightChanges = false }: { highlightChanges?: boolean }) {
  return <FlowList items={HOSTED_FLOW} highlight={highlightChanges} />;
}

export function OwnKeyDataFlow({ highlightChanges = false }: { highlightChanges?: boolean }) {
  return <FlowList items={OWN_KEY_FLOW} highlight={highlightChanges} />;
}

/**
 * 補同意的說明（Data Use Consent）：side panel 的說明卡與 onboarding 的補同意畫面共用。
 * updated＝同意過舊版：標題說明更新了，先列這次改了什麼，再列完整的資料流向（政策要求改了要完整再揭露一次）。
 */
export function ConsentDisclosure({ mode, updated }: { mode: TranslationMode; updated: boolean }) {
  const changes = updated ? CONSENT_CHANGES[mode] : undefined;
  return (
    <>
      <p>
        <strong>{updated ? '資料使用說明更新了，請再確認一次' : '翻譯前請先確認資料怎麼使用'}</strong>
      </p>
      {changes && <p>這次改了：{changes}</p>}
      {mode === 'hosted' ? <HostedDataFlow highlightChanges={updated} /> : <OwnKeyDataFlow highlightChanges={updated} />}
    </>
  );
}

/** 「詳見隱私權政策、服務條款。」 */
export function PolicyLinks() {
  return (
    <>
      詳見
      <a href={PRIVACY_URL} target="_blank" rel="noreferrer">
        隱私權政策
      </a>
      、
      <a href={TERMS_URL} target="_blank" rel="noreferrer">
        服務條款
      </a>
      。
    </>
  );
}
