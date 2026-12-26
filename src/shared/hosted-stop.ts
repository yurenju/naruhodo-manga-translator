/**
 * 停止日期（#409）：內建翻譯（免費試用與訂閱）用到這一天結束，之後外掛自己停止呼叫後端，只支援自備 API Key。
 * 外掛與網站（公告、條款）共用這一個常數；時間由呼叫端傳入，外掛的「現在」在 hosted-clock.ts。
 * 規則：要在轉移版上架後至少 14 天。改日期時 TERMS.md 與 PRIVACY.md 的日期要一起改（hosted-stop.test.ts 會檢查）。
 */
export const HOSTED_LAST_DAY = { year: 2027, month: 1, day: 20 } as const;

/** 過了最後一天（讀者電腦的當地時間）才算停止。 */
export function isHostedStopped(now: number, lastDay: { year: number; month: number; day: number } = HOSTED_LAST_DAY): boolean {
  return now >= new Date(lastDay.year, lastDay.month - 1, lastDay.day + 1).getTime();
}

/** 外掛介面用的日期：「1 月 20 日」。 */
export const HOSTED_LAST_DAY_TEXT = `${HOSTED_LAST_DAY.month} 月 ${HOSTED_LAST_DAY.day} 日`;

/** 網站英文版與法律文件用的日期：「January 20, 2027」。 */
export const HOSTED_LAST_DAY_TEXT_EN = new Date(HOSTED_LAST_DAY.year, HOSTED_LAST_DAY.month - 1, HOSTED_LAST_DAY.day).toLocaleDateString('en-US', { dateStyle: 'long' });

/** 狀態面板的提醒一天一次：這一天（當地時間）的記號，存在 chrome.storage。 */
export function reminderDay(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** 停止通知的文字：側邊欄最上方與「改用自備 API Key」設定頁。 */
export interface HostedStopText {
  title: string;
  body: string;
  /** 設定頁的內文（後面接「為什麼停止？」）。 */
  setup: string;
}

const KEPT = '作品、角色與用語和翻譯快取都會保留。';

export function hostedStopText(stopped: boolean): HostedStopText {
  return stopped
    ? {
        title: 'Naruhodo 已停止免費試用與訂閱服務，僅支援自備 API Key',
        body: '目前只顯示原文與讀音。設定你自己的 Claude API Key，就能繼續翻譯。',
        setup: `Naruhodo 已停止免費試用與訂閱服務，僅支援自備 API Key。設定好之後就會改用你的 key，${KEPT}`,
      }
    : {
        title: 'Naruhodo 即將停止免費試用與訂閱服務，未來僅支援自備 API Key',
        body: `${HOSTED_LAST_DAY_TEXT}之後，要設定你自己的 Claude API Key 才能繼續翻譯。${KEPT}`,
        setup: `Naruhodo 將在 ${HOSTED_LAST_DAY_TEXT}停止免費試用與訂閱服務，未來僅支援自備 API Key。設定好之後就會改用你的 key，${KEPT}`,
      };
}
