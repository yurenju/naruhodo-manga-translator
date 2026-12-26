/**
 * 外掛判斷停止日期（hosted-stop.ts）用的「現在」。每次要翻譯、要顯示通知時都重新問，瀏覽器開著跨過那個時間點也會停。
 * e2e build 的測試換掉它（globalThis.__hostedNow：SW 由 test:configure 設，外掛頁面由 browser/fixtures.ts 設），不依賴今天的日期。
 */
import { useEffect, useState } from 'preact/hooks';
import { isHostedStopped } from './hosted-stop.ts';

declare global {
  /** e2e build 才有：停止日期的判斷用這個時間，不用真的時間。 */
  var __hostedNow: number | undefined;
}

export const hostedNow = (): number => (__E2E__ ? globalThis.__hostedNow : undefined) ?? Date.now();

/** 內建翻譯已經停止了沒。 */
export const hostedStoppedNow = (): boolean => isHostedStopped(hostedNow());

const RECHECK_MS = __E2E__ ? 200 : 60_000;

/** 外掛頁面用的：開著跨過停止日期時跟著換畫面。 */
export function useHostedStopped(): boolean {
  const [stopped, setStopped] = useState(hostedStoppedNow);
  useEffect(() => {
    if (stopped) return;
    const timer = setInterval(() => setStopped(hostedStoppedNow()), RECHECK_MS);
    return () => clearInterval(timer);
  }, [stopped]);
  return stopped;
}
