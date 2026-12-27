/**
 * debug Chrome 的「開瀏覽器」與「自動設定外掛」（#369）：有畫面（Windows 一般 Chrome）與 headless（沒有畫面的 Linux）共用。
 * 只讀標準環境變數，不知道自己跑在哪裡。怎麼在沒有畫面的 Linux 上用：docs/agents/headless-debug-chrome.md。
 *
 * AI Gateway 的環境變數由 scripts/debug-chrome.ts 處理（src/testing/test-api-key.ts，ADR 0019）。
 */
import { spawn } from 'node:child_process';
import { posix, win32 } from 'node:path';
import { evalInExtensionsPage, isListening, poll, withExtensionPage, type Cdp } from './debug-cdp.ts';
import { ALLOW_ICON_CLICK } from './icon-click.ts';
import { INSTALLED_CHROMIUM } from './installed-chromium.ts';

type Env = Record<string, string | undefined>;

const pathFor = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix);

/** 外掛 build、profile、錄製放的資料夾：Windows 是 %LOCALAPPDATA%\naruhodo，其他平台是 $XDG_DATA_HOME/naruhodo（預設 ~/.local/share）。 */
export function dataDir({ platform, env, home }: { platform: NodeJS.Platform; env: Env; home: string }): string {
  const path = pathFor(platform);
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(env.USERPROFILE || home, 'AppData', 'Local'), 'naruhodo');
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'naruhodo');
}

/** 雲端環境附的啟動工具：Chromium 以 root 執行時會拒絕啟動，經過它就能開，而且 sandbox 還在。 */
const KEEP_SANDBOX_ON = '/opt/pw-browsers/keep-sandbox-on';

export interface BrowserPlan {
  executable: string;
  /** executable 是預設的 Playwright Chromium（不是 --chrome 指定的，也不是一般 Chrome）：launchCommand 可以換成別的版本。 */
  playwright: boolean;
  profile: string;
  args: string[];
  /** 開之前先清空 profile（--fresh）。 */
  wipeProfile: boolean;
  /** 開好、重新載入外掛之後，用 test:provision 寫好設定（全新或 headless profile 沒有人能點 onboarding）。 */
  provision: boolean;
}

/** headless 的視窗大小：預設的 800×600 太小，漫畫頁常常只看得到一半。 */
const HEADLESS_WINDOW = '1280,1000';

/**
 * 開哪個瀏覽器、用哪個 profile、帶哪些參數。Windows 有畫面照舊：一般 Chrome、原本的 profile（外掛由使用者手動載入，
 * 新版 Chrome 不接受 --load-extension）。其他情況（headless、--fresh、非 Windows）預設 Playwright Chromium，自己帶 --load-extension。
 * profile 分三個：有畫面的（登入、key 都在裡面）、headless 專用的、--fresh 每次清空的，互不影響。
 */
export function browserPlan(options: {
  platform: NodeJS.Platform;
  headless: boolean;
  fresh: boolean;
  dataDir: string;
  extensionDir: string;
  port: number;
  windowsChrome: string;
  playwrightChromium: string;
  chrome?: string;
  profile?: string;
  loadExtension?: boolean;
}): BrowserPlan {
  const { platform, headless, fresh, port } = options;
  const path = pathFor(platform);
  // 全新 profile 沒有人手動載入過外掛，一般 Chrome 又不接受 --load-extension，所以 --fresh 也用 Playwright Chromium
  const classic = platform === 'win32' && !headless && !fresh;
  const executable = options.chrome ?? (classic ? options.windowsChrome : options.playwrightChromium);
  const profile = options.profile ?? path.join(options.dataDir, fresh ? 'fresh-profile' : headless ? 'headless-profile' : 'chrome-profile');
  const loadExtension = options.loadExtension ?? (options.chrome === undefined && !classic);
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', ALLOW_ICON_CLICK];
  if (headless) args.push('--headless=new', `--window-size=${HEADLESS_WINDOW}`);
  // 跟 browser/fixtures.ts 一樣兩個都要帶，Chromium 才會載入
  if (loadExtension) args.push(`--disable-extensions-except=${options.extensionDir}`, `--load-extension=${options.extensionDir}`);
  return { executable, playwright: options.chrome === undefined && !classic, profile, args, wipeProfile: fresh, provision: headless || fresh };
}

/**
 * plan 的瀏覽器實際怎麼開：repo 的 Playwright 版本沒裝就用環境裡裝好的 Chromium；root 時經過 keep-sandbox-on。
 * 開的是真實網站的頁面，所以不自動加 --no-sandbox。--chrome 指定的與一般 Chrome 照原樣開。browser 是真正的瀏覽器執行檔，印給人看。
 */
export function launchCommand(plan: BrowserPlan, { exists, isRoot }: { exists: (path: string) => boolean; isRoot: boolean }): { browser: string; command: string; args: string[] } {
  if (!plan.playwright) return { browser: plan.executable, command: plan.executable, args: plan.args };
  const browser = [plan.executable, INSTALLED_CHROMIUM].find(exists);
  if (!browser) throw new Error(`找不到 Chromium（${plan.executable}）。安裝：npx playwright install --with-deps chromium；或用 --chrome <path> --load-extension 指定一個。`);
  if (!isRoot) return { browser, command: browser, args: plan.args };
  if (!exists(KEEP_SANDBOX_ON)) {
    throw new Error(`Chromium 不能以 root 執行，這裡又沒有 ${KEEP_SANDBOX_ON}。請改用一般使用者執行。不自動加 --no-sandbox：會打開真實網站的頁面，sandbox 要留著。`);
  }
  return { browser, command: KEEP_SANDBOX_ON, args: [browser, ...plan.args] };
}

/** 照 launchCommand 開瀏覽器，等 remote debugging 起來。detached：錄製腳本結束（Ctrl+C）時瀏覽器繼續開著。 */
export async function launchBrowser({ command, args }: { command: string; args: string[] }, port: number): Promise<void> {
  spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
  if (await poll(() => isListening(port))) return;
  throw new Error(`瀏覽器沒有在 port ${port} 開 remote debugging（已經有用同一個 profile 的瀏覽器開著嗎？）`);
}

/**
 * 用 chrome.developerPrivate 重新載入外掛；外掛還沒載入時回傳 false。
 * headless Chromium 重新載入後會把外掛停用（disableReasons: unsupportedDeveloperExtension），所以載完再確定它是啟用的。
 */
export async function reloadExtension(cdp: Cdp): Promise<boolean> {
  const reloaded = await evalInExtensionsPage(
    cdp,
    `await chrome.developerPrivate.reload(extension.id, { failQuietly: true });
    for (let i = 0; i < 20; i++) {
      const info = (await chrome.developerPrivate.getExtensionsInfo()).find((e) => e.id === extension.id);
      if (info && info.state !== 'ENABLED') await chrome.management.setEnabled(extension.id, true);
      else if (info) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('外掛重新載入後一直沒有啟用');`,
    '重新載入外掛失敗',
  );
  return reloaded === true;
}

/** 送 test:provision：翻譯模式、同意、onboarding 完成與 key 一次寫好（src/background/index.ts 的 provisionOwnKey）。要在啟動之前做。 */
export async function provision(cdp: Cdp, extensionId: string, apiKey: string): Promise<void> {
  const origin = `chrome-extension://${extensionId}`;
  await withExtensionPage(cdp, origin, async (evaluate) => {
    // 剛重新載入，SW 可能還在起來；收不到回應就再送
    const sent = `chrome.runtime.sendMessage({ type: 'test:provision', apiKey: ${JSON.stringify(apiKey)} }).then(() => true)`;
    if (!(await poll(async () => (await evaluate(sent)) === true, 500))) throw new Error('外掛的 SW 沒有回應 test:provision');
  });
}
