/**
 * 卡住時要解決的那一步，都打開 onboarding：signIn＝設定裡內建翻譯的現有帳號要登入；
 * consent＝還登入著、只是資料使用說明改版了（補同意的畫面，不用重收驗證碼）；ownKey＝設定 API Key（#410），
 * 自備金鑰沒有 key 或沒同意（#185）、內建翻譯沒登入、額度用完或已經停止（#412）都到這裡。單獨一個檔案、不碰 chrome.*：
 * Page 上的狀態（page-status.ts）經過 messages.ts 也會被 Worker 的 typecheck 讀到。
 */
export type RequestedStep = 'signIn' | 'consent' | 'ownKey';

/** 翻不了的原因：hostedStopped＝內建翻譯過了停止日期（文案不同，解決的方法一樣是設定 API Key）。 */
export type AccessProblem = 'consent' | 'ownKey' | 'hostedStopped';

/**
 * 內建翻譯為什麼翻不了：停止了、沒登入都請讀者設定自己的 API key（不再請他註冊或登入）；
 * 還登入著、只是沒同意目前版本的說明就只補同意（GLOSSARY 的 Data Use Consent）。
 */
export function hostedProblem({ stopped, signedIn, consented }: { stopped: boolean; signedIn: boolean; consented: boolean }): AccessProblem | undefined {
  if (stopped) return 'hostedStopped';
  if (!signedIn) return 'ownKey';
  return consented ? undefined : 'consent';
}
