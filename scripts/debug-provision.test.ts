import { describe, expect, it } from 'vitest';
import { browserPlan, dataDir } from './debug-provision.ts';

describe('dataDir：debug Chrome 的外掛、profile 與錄製放哪', () => {
  it('Windows 照舊用 %LOCALAPPDATA%\\naruhodo', () => {
    expect(dataDir({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, home: 'C:\\Users\\a' })).toBe('C:\\Users\\a\\AppData\\Local\\naruhodo');
  });

  it('其他平台用 $XDG_DATA_HOME/naruhodo', () => {
    expect(dataDir({ platform: 'linux', env: { XDG_DATA_HOME: '/data' }, home: '/home/a' })).toBe('/data/naruhodo');
  });

  it('沒設 XDG_DATA_HOME 就用 ~/.local/share/naruhodo', () => {
    expect(dataDir({ platform: 'linux', env: {}, home: '/home/a' })).toBe('/home/a/.local/share/naruhodo');
    expect(dataDir({ platform: 'darwin', env: { XDG_DATA_HOME: '' }, home: '/Users/a' })).toBe('/Users/a/.local/share/naruhodo');
  });
});

describe('browserPlan：開哪個瀏覽器、用哪個 profile、帶哪些參數', () => {
  const base = { dataDir: '/d', port: 9222, extensionDir: '/d/extension', windowsChrome: 'C:\\chrome.exe', playwrightChromium: '/pw/chrome' };
  const windows = { ...base, platform: 'win32' as const, dataDir: 'C:\\d', extensionDir: 'C:\\d\\extension' };

  it('Windows 有畫面：跟以前一樣，一般 Chrome、原本的 profile、不帶 --load-extension、不自動設定', () => {
    const plan = browserPlan({ ...windows, headless: false, fresh: false });

    expect(plan.executable).toBe('C:\\chrome.exe');
    expect(plan.profile).toBe('C:\\d\\chrome-profile');
    expect(plan.provision).toBe(false);
    expect(plan.args).toEqual(['--remote-debugging-port=9222', '--user-data-dir=C:\\d\\chrome-profile', '--no-first-run', '--no-default-browser-check']);
  });

  it('headless：Playwright Chromium、專用的 profile、自己載入外掛、自動設定', () => {
    const plan = browserPlan({ ...base, platform: 'linux', headless: true, fresh: false });

    expect(plan.executable).toBe('/pw/chrome');
    expect(plan.profile).toBe('/d/headless-profile');
    expect(plan.provision).toBe(true);
    expect(plan.args).toEqual(
      expect.arrayContaining(['--user-data-dir=/d/headless-profile', '--headless=new', '--disable-extensions-except=/d/extension', '--load-extension=/d/extension']),
    );
    expect(plan.args.some((arg) => arg.startsWith('--window-size='))).toBe(true);
  });

  it('--fresh：用一個每次清空的 profile，不碰原本那個，也自動設定', () => {
    const plan = browserPlan({ ...windows, headless: false, fresh: true });

    expect(plan.profile).toBe('C:\\d\\fresh-profile');
    expect(plan.wipeProfile).toBe(true);
    expect(plan.provision).toBe(true);
    // 全新 profile 沒有人手動載入外掛：一般 Chrome 不接受 --load-extension，所以 Windows 有畫面也要用 Playwright Chromium
    expect(plan.executable).toBe('/pw/chrome');
    expect(plan.args).toContain('--load-extension=C:\\d\\extension');
  });

  it('非 Windows 有畫面：沒有一般 Chrome 的預設路徑，也用 Playwright Chromium 並載入外掛', () => {
    const plan = browserPlan({ ...base, platform: 'linux', headless: false, fresh: false });

    expect(plan.executable).toBe('/pw/chrome');
    expect(plan.args).toContain('--load-extension=/d/extension');
    expect(plan.args).not.toContain('--headless=new');
  });

  it('--chrome、--profile、--load-extension 照舊可以指定', () => {
    const plan = browserPlan({ ...windows, headless: false, fresh: false, chrome: 'C:\\pw\\chrome.exe', profile: 'C:\\p', loadExtension: true });

    expect(plan.executable).toBe('C:\\pw\\chrome.exe');
    expect(plan.profile).toBe('C:\\p');
    expect(plan.args).toContain('--load-extension=C:\\d\\extension');
  });
});
