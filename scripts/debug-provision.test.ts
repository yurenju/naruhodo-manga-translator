import { describe, expect, it } from 'vitest';
import { browserPlan, dataDir, launchCommand } from './debug-provision.ts';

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
    expect(plan.args).toEqual(['--remote-debugging-port=9222', '--user-data-dir=C:\\d\\chrome-profile', '--no-first-run', '--no-default-browser-check', '--enable-unsafe-extension-debugging']);
  });

  it('每一種都帶上讓 debug:activate 真的點圖示的參數（#429）', () => {
    for (const [headless, fresh] of [[true, false], [false, true], [false, false]] as const)
      expect(browserPlan({ ...base, platform: 'linux', headless, fresh }).args).toContain('--enable-unsafe-extension-debugging');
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

describe('launchCommand：實際執行哪個檔案', () => {
  const INSTALLED = '/opt/pw-browsers/chromium';
  const KEEPER = '/opt/pw-browsers/keep-sandbox-on';
  const headless = browserPlan({ platform: 'linux', headless: true, fresh: false, dataDir: '/d', extensionDir: '/d/extension', port: 9222, windowsChrome: '', playwrightChromium: '/pw/chrome' });
  const having = (...paths: string[]) => (path: string) => paths.includes(path);

  it('repo 的 Playwright 版本裝好了、不是 root：直接開它', () => {
    expect(launchCommand(headless, { exists: having('/pw/chrome', INSTALLED, KEEPER), isRoot: false })).toEqual({ browser: '/pw/chrome', command: '/pw/chrome', args: headless.args });
  });

  it('那一版沒裝：改用環境裡裝好的 Chromium', () => {
    expect(launchCommand(headless, { exists: having(INSTALLED), isRoot: false })).toMatchObject({ browser: INSTALLED, command: INSTALLED });
  });

  it('都沒有：錯誤說明怎麼安裝', () => {
    expect(() => launchCommand(headless, { exists: having(), isRoot: false })).toThrow('npx playwright install --with-deps chromium');
  });

  it('root：經過 keep-sandbox-on 開，Chromium 的路徑是它的第一個參數', () => {
    expect(launchCommand(headless, { exists: having(INSTALLED, KEEPER), isRoot: true })).toEqual({ browser: INSTALLED, command: KEEPER, args: [INSTALLED, ...headless.args] });
  });

  it('root 又沒有 keep-sandbox-on：報錯，不自己加 --no-sandbox', () => {
    expect(() => launchCommand(headless, { exists: having('/pw/chrome'), isRoot: true })).toThrow(/root.*--no-sandbox/s);
  });

  it('Windows 有畫面、或用 --chrome 指定：照原樣開，不檢查也不換', () => {
    const options = { platform: 'win32' as const, headless: false, fresh: false, dataDir: 'C:\\d', extensionDir: 'C:\\d\\extension', port: 9222, windowsChrome: 'C:\\chrome.exe', playwrightChromium: 'C:\\pw.exe' };
    const classic = browserPlan(options);
    const chosen = browserPlan({ ...options, platform: 'linux', headless: true, chrome: '/my/wrapper' });

    expect(launchCommand(classic, { exists: having(), isRoot: false })).toEqual({ browser: 'C:\\chrome.exe', command: 'C:\\chrome.exe', args: classic.args });
    expect(launchCommand(chosen, { exists: having(KEEPER), isRoot: true })).toMatchObject({ command: '/my/wrapper' });
  });
});
