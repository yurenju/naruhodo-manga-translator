import { describe, expect, it } from 'vitest';
import { chromiumOverride } from './installed-chromium.ts';

describe('chromiumOverride：測試用哪個 Chromium', () => {
  const INSTALLED = '/opt/pw-browsers/chromium';
  const having = (...paths: string[]) => (path: string) => paths.includes(path);

  it('repo 的 Playwright 版本裝好了：不指定，照 Playwright 的預設', () => {
    expect(chromiumOverride('/pw/chrome', having('/pw/chrome', INSTALLED))).toBeUndefined();
  });

  it('那一版沒裝：改用環境裡裝好的 Chromium', () => {
    expect(chromiumOverride('/pw/chrome', having(INSTALLED))).toBe(INSTALLED);
  });

  it('都沒有：不指定，由 Playwright 說明怎麼安裝', () => {
    expect(chromiumOverride('/pw/chrome', having())).toBeUndefined();
  });
});
