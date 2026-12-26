/**
 * 雲端環境（Claude Code on the web）預先裝好的 Chromium。版本不跟 repo 的 Playwright 走，資料夾名稱裡的 revision 也不代表
 * 真正的版本，要看就用 `--version`。
 */
export const INSTALLED_CHROMIUM = '/opt/pw-browsers/chromium';

/**
 * 測試要另外指定的 Chromium：repo 的 Playwright 版本沒裝、環境有預先裝好的才指定。
 * 其他情況是 undefined，照 Playwright 的預設（都沒有時由它印出怎麼安裝）。
 */
export function chromiumOverride(playwrightChromium: string, exists: (path: string) => boolean): string | undefined {
  return !exists(playwrightChromium) && exists(INSTALLED_CHROMIUM) ? INSTALLED_CHROMIUM : undefined;
}
