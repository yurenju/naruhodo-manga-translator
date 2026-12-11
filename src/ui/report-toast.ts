/**
 * 逐字稿的旗子「回報翻譯問題」（Problem Report，GLOSSARY；#380）：一次點擊就把那一句的報告寫進剪貼簿、再打開回報表單，
 * 結果顯示在側邊欄底部的 toast。
 *
 * 順序一定是先複製、再開分頁：分頁一打開側邊欄就失去焦點，剪貼簿寫不進去。按旗子本身是使用者手勢，所以一次點擊做得完。
 * 報告要在點擊當下同步組好、馬上寫剪貼簿，中間不 await：有些網站在漫畫頁失去焦點時會把頁面蓋掉，外掛把那當成翻頁、
 * 重新掃描，被蓋的頁就從逐字稿消失。等 SW 回應之後才組報告，就可能拿到換掉的逐字稿（lineGone）。
 * 所以 SW 補的資料（ProblemReportContext）由 container 事先拿好，只有還沒拿到時 build 才回 Promise、當場去要。
 *
 * toast 存著當時組好的報告：「再複製一次」複製這一份，不從當下的逐字稿重組（從 GitHub 回來時頁面可能還蓋著）。
 * toast 不計時、翻頁也不收：讀者可能過一兩分鐘才從 GitHub 回來（#367），而外掛分不出真的翻頁還是網站把頁面蓋掉。
 */
import type { LineRef } from '../shared/messages.ts';
import type { ProblemReportResult } from '../shared/problem-report.ts';

/** container 給的三件事：組報告（備好資料時同步回傳）、寫剪貼簿（成功與否）、打開回報表單。 */
export interface ReportActions {
  build: (line: LineRef) => ProblemReportResult | Promise<ProblemReportResult>;
  write: (text: string) => Promise<boolean>;
  open: () => void;
}

/**
 * 側邊欄底部的 toast。copied：剛按旗子、複製成功；recopied：按過「再複製一次」（剪貼簿看不到，換文字讓讀者知道按鈕有作用）；
 * failed：複製失敗或那一句已經不在畫面上，沒有開分頁。where 是「右頁第 2 句」，text 是組好的報告。
 */
export type ReportToast = { state: 'copied' | 'recopied'; where: string; text: string } | { state: 'failed' };

export function reportToastText(toast: ReportToast): string {
  switch (toast.state) {
    case 'copied':
      return `${toast.where}的報告已複製。請貼到 GitHub 表單第一個「報告」欄位。`;
    case 'recopied':
      return `已再複製一次${toast.where}的報告。回到 GitHub 分頁貼上就好。`;
    case 'failed':
      return '沒辦法複製報告，所以還沒打開回報表單。請再按一次那一句的旗子。';
  }
}

/**
 * 按旗子：組報告 → 寫剪貼簿 → 成功才開分頁。build 同步回傳時，寫剪貼簿之前沒有任何 await（呼叫的當下就寫了）。
 * where 是那一句在畫面上的「右頁第 2 句」；undefined＝那一句已經不在畫面上。
 */
export async function reportLine(line: LineRef, where: string | undefined, actions: ReportActions): Promise<ReportToast> {
  const built = actions.build(line);
  // 只有預先資料還沒拿到時才 await（剛啟動）；這時剪貼簿可能寫不進去，寫不進去就是 failed
  const report = built instanceof Promise ? await built : built;
  if (!report.ok || where === undefined) return { state: 'failed' };
  if (!(await actions.write(report.text))) return { state: 'failed' };
  actions.open();
  return { state: 'copied', where, text: report.text };
}

/** 「再複製一次」：寫入 toast 存著的那一份，不開分頁。 */
export async function recopyReport(toast: Extract<ReportToast, { text: string }>, write: ReportActions['write']): Promise<ReportToast> {
  return (await write(toast.text)) ? { ...toast, state: 'recopied' } : { state: 'failed' };
}
