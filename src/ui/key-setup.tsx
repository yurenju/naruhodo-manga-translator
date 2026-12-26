/**
 * 設定 Claude API Key 的步驟（#410）：登入 Console、儲值、建立 key，貼上後「同意並儲存」。onboarding 第 2 步與「改用自備 API Key」（#412）共用。
 * 純畫面：儲存與測試連線由 onSubmit 做（shared/own-key-setup.ts），失敗時顯示原因、留在這裡，輸入的 key 還在。
 * Console 的網址與按鈕名稱在 2026-12-26 對照過 https://platform.claude.com/docs/en/get-api-key 與 …/about-claude/pricing；
 * 每頁約 US$0.00052（docs/research/pricing-costs.md），US$5 大約 9,000 頁。
 */
import { useState } from 'preact/hooks';
import { detach } from '../shared/errors.ts';
import type { OwnKeySetupResult } from '../shared/own-key-setup.ts';
import { Button, Callout } from './components.tsx';
import { OwnKeyDataFlow, PolicyLinks } from './data-flow.tsx';
import { CONSOLE_API_KEYS_URL, CONSOLE_BILLING_URL, CONSOLE_URL } from './links.ts';

const STEPS: readonly { title: string; text: string; detail?: string; link: string; url: string }[] = [
  { title: '登入 Claude Console', text: '用 Google 帳號或 email 註冊都可以。', link: '打開 Console ↗', url: CONSOLE_URL },
  { title: '儲值', text: '在 Billing 頁買額度，最低 US$5，大約能翻 9,000 頁。', link: '打開 Billing ↗', url: CONSOLE_BILLING_URL },
  {
    title: '建立 API Key',
    text: '按「Create key」，把 sk-ant- 開頭的整串字複製下來。只會顯示一次。',
    detail: '先問你要用在哪裡的話，選「Somewhere else」。「Scope」選一個 workspace，不要選 Organization；「Expires」是到期日，過期就要再建立一組。',
    link: '打開 API keys ↗',
    url: CONSOLE_API_KEYS_URL,
  },
];

export interface KeySetupProps {
  /** 已經存著的 key 的末四碼；有的話可以不貼新的，按一次確認就用它。 */
  savedSuffix: string | undefined;
  onSubmit: (draft: string) => Promise<OwnKeySetupResult>;
}

export function KeySetup({ savedSuffix, onSubmit }: KeySetupProps) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  async function submit() {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await onSubmit(draft);
      if (!result.ok) setProblem(result.problem);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="key-setup">
      <ol class="key-setup__steps">
        {STEPS.map(({ title, text, detail, link, url }, i) => (
          <li key={title}>
            <span class="key-setup__n" aria-hidden="true">
              {i + 1}
            </span>
            <div class="key-setup__text">
              <strong>{title}</strong>
              <p>{text}</p>
              {detail && <p class="hint">{detail}</p>}
            </div>
            <a class="naru-btn naru-btn--secondary" href={url} target="_blank" rel="noreferrer">
              {link}
            </a>
          </li>
        ))}
      </ol>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) detach(submit(), '儲存 API key 並測試連線');
        }}
      >
        <label>
          Claude API Key
          <input
            type="password"
            autocomplete="off"
            spellcheck={false}
            placeholder="sk-ant-…"
            required={!savedSuffix}
            value={draft}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
        </label>
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? '測試連線中…' : '同意並儲存'}
        </Button>
      </form>
      {savedSuffix && <p class="hint">這台電腦已經存了一組 key（末四碼 {savedSuffix}）。要用它的話，欄位留空，直接按「同意並儲存」。</p>}
      {problem && (
        <Callout tone="danger" role="alert">
          <p>{problem}</p>
        </Callout>
      )}
      <section class="key-setup__data" aria-label="資料怎麼使用">
        <strong>資料怎麼使用</strong>
        <OwnKeyDataFlow />
        <p class="hint">
          <PolicyLinks />
        </p>
      </section>
    </div>
  );
}
