/**
 * 在真實網站上除錯：
 *   npm run debug:chrome   build debug 版外掛 → 開瀏覽器（帶 remote debugging；已開著就接上）→ 重新載入外掛 → 透過 CDP 錄下除錯記錄
 *   npm run debug:reload   重新 build，並叫已開著的瀏覽器重新載入外掛（之後重新整理分頁、再跑 npm run debug:activate）
 *
 * 外掛 build 到固定位置（不跟 worktree 走）：Windows 是 %LOCALAPPDATA%\naruhodo，其他平台是 $XDG_DATA_HOME/naruhodo（scripts/debug-provision.ts 的 dataDir）。
 * Windows 有畫面時用一般 Chrome 與原本的 profile，外掛只要載入一次：第一次在那個 Chrome 的 chrome://extensions
 * 開「開發人員模式」→「載入未封裝項目」選 EXTENSION_DIR。新版 Chrome 不接受 --load-extension。
 *
 * --headless（沒有畫面的 Linux，docs/agents/headless-debug-chrome.md）：Playwright Chromium、headless 專用 profile、自己載入外掛，
 * 重新載入後用 test:provision 寫好自備金鑰的設定，不需要任何人點。--fresh：用每次清空的 profile，一樣自動設定。
 * 自動設定的 key 從 NARUHODO_ANTHROPIC_KEY 來；沒有就用 1Password（scripts/with-op.ts）。
 *
 * 錄到的東西寫在 DEBUG_DIR/<session>/：trace.jsonl 一行一筆（src/shared/debug-trace.ts 的記錄，加上外掛各 context 的
 * console 警告／錯誤與未捕捉的例外），圖片（截圖、縮圖、偵測疊圖）在 images/。真實網站的頁面只為了除錯暫存，不要 commit。
 *
 * 選項：--headless、--fresh、--chrome <path>（例如 Playwright 的 Chromium）、--profile <dir>、--port <n>、--load-extension（只有 Chromium 認得）
 * --profile 用短路徑：Chrome 在 profile 底下的 IndexedDB 路徑很深，超過 Windows 260 字元時外掛的 IndexedDB 會開不起來（LOCK: File not found）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { parseTrace } from '../src/shared/debug-trace.ts';
import { detach } from '../src/shared/errors.ts';
import { anthropicEndpoint, gatewayProblem, localClaudeEnvReady, readTestApiKey, TEST_API_KEY_ENV } from '../src/testing/test-api-key.ts';
import { build } from './build.ts';
import { connectCdp, EXTENSION_NAME, extensionId, isListening, type Cdp } from './debug-cdp.ts';
import { browserPlan, dataDir, launchBrowser, provision, reloadExtension } from './debug-provision.ts';
import { extractImages, sessionName, sessionsToPrune } from './debug-session.ts';
import { OP_ENV_FILE, opEnvProblem, runWithOp, UNDER_OP_ENV } from './with-op.ts';

const BASE_DIR = dataDir({ platform: process.platform, env: process.env, home: homedir() });
export const EXTENSION_DIR = join(BASE_DIR, 'extension');
export const DEBUG_DIR = join(BASE_DIR, 'debug');
const WINDOWS_CHROME = join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe');
const DEFAULT_PORT = 9222;
const KEEP_SESSIONS = 10;

/** 要收 console 的 target：頁面（content script 在裡面的 isolated world）、SW、offscreen document 等。 */
const SKIPPED_TARGET_TYPES = new Set(['browser', 'tab']);

interface Attached {
  targetId: string;
  type: string;
  url: string;
  /** 這個外掛 content script 的 isolated world（context 名稱就是外掛名稱）。 */
  ourContexts: Set<number>;
}

function consoleText(args: { type: string; value?: unknown; description?: string }[]): string {
  return args.map((a) => (a.type === 'string' ? String(a.value) : (a.description ?? JSON.stringify(a.value)))).join(' ');
}

async function record(cdp: Cdp, sessionDir: string): Promise<void> {
  const tracePath = join(sessionDir, 'trace.jsonl');
  await mkdir(join(sessionDir, 'images'), { recursive: true });
  await writeFile(tracePath, '');
  /** Runtime.enable 會把 target 之前印過的 console 重送一次（例如上一次錄製時的記錄）；比這個時間早的都不收。 */
  const startedAt = Date.now();
  const attached = new Map<string, Attached>();
  /** setDiscoverTargets 會對既有的 target 再送一次 targetCreated；同一個 target 只 attach 一次，記錄才不會重複。 */
  const seen = new Set<string>();
  let imageSeq = 0;
  /** 寫檔照順序來，圖片多的記錄不會被後面的插隊。 */
  let writing = Promise.resolve();

  const write = (entry: Record<string, unknown>, event: string) => {
    writing = writing.then(async () => {
      const { data, images } = extractImages(entry, (ext) => `images/${String(++imageSeq).padStart(5, '0')}-${event.replace(/[^\w-]/g, '_')}.${ext}`);
      await Promise.all(images.map((image) => writeFile(join(sessionDir, image.path), image.bytes)));
      await appendFile(tracePath, `${JSON.stringify(data)}\n`);
    });
  };

  /**
   * 這個外掛的 origin（chrome-extension://<id>）。外掛頁面 attach 時查 manifest 名稱；SW 剛啟動時 chrome.runtime 可能還不能用，
   * 所以收到它的除錯記錄時也記下來。別的外掛的 console 不收。
   */
  const ourOrigins = new Set<string>();
  const originOf = (url: string) => (url.startsWith('chrome-extension://') ? new URL(url).origin : undefined);

  /** 只收這個外掛自己的 console：外掛頁面（SW、offscreen、side panel），或頁面裡 content script 的 isolated world。 */
  const isOurs = (target: Attached, contextId: number | undefined) =>
    ourOrigins.has(originOf(target.url) ?? '') || (contextId !== undefined && target.ourContexts.has(contextId));

  async function checkManifest(sessionId: string, origin: string) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { result } = await cdp.send('Runtime.evaluate', { expression: 'chrome.runtime.getManifest().name', returnByValue: true }, sessionId);
      if (result.type === 'string') {
        if (result.value === EXTENSION_NAME) ourOrigins.add(origin);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  async function attach(targetInfo: { targetId: string; type: string; url: string }) {
    if (SKIPPED_TARGET_TYPES.has(targetInfo.type) || seen.has(targetInfo.targetId)) return;
    seen.add(targetInfo.targetId);
    try {
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: targetInfo.targetId, flatten: true });
      attached.set(sessionId, { targetId: targetInfo.targetId, type: targetInfo.type, url: targetInfo.url, ourContexts: new Set() });
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
      const origin = originOf(targetInfo.url);
      if (origin !== undefined && !ourOrigins.has(origin)) await checkManifest(sessionId, origin);
    } catch {
      // target 在 attach 前就關掉了
    }
  }

  cdp.on((message) => {
    const { method, params, sessionId } = message;
    if (method === 'Target.targetCreated') detach(attach(params.targetInfo), '接上新開的 target');
    if (method === 'Target.detachedFromTarget') attached.delete(params.sessionId);
    if (method === 'Target.targetDestroyed') seen.delete(params.targetId);
    if (method === 'Target.targetInfoChanged') {
      for (const target of attached.values()) if (target.targetId === params.targetInfo.targetId) target.url = params.targetInfo.url;
    }
    const target = sessionId ? attached.get(sessionId) : undefined;
    if (!target) return;
    // console 與例外的 timestamp 是 epoch ms
    if ((method === 'Runtime.consoleAPICalled' || method === 'Runtime.exceptionThrown') && params.timestamp < startedAt) return;
    if (method === 'Runtime.executionContextCreated') {
      const { id, name, auxData } = params.context;
      if (auxData?.type === 'isolated' && name === EXTENSION_NAME) target.ourContexts.add(id);
    } else if (method === 'Runtime.executionContextsCleared') {
      target.ourContexts.clear();
    } else if (method === 'Runtime.consoleAPICalled') {
      const text = consoleText(params.args);
      const trace = parseTrace(text);
      if (trace) {
        const origin = originOf(target.url);
        if (origin !== undefined) ourOrigins.add(origin);
        write({ ...trace }, trace.event);
      } else if (isOurs(target, params.executionContextId) && params.type !== 'debug')
        write({ ctx: 'console', event: params.type, at: Math.round(params.timestamp), target: target.type, url: target.url, text }, `console-${params.type}`);
    } else if (method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails;
      if (isOurs(target, details.executionContextId))
        write(
          {
            ctx: 'console',
            event: 'exception',
            at: Math.round(params.timestamp),
            target: target.type,
            url: details.url ?? target.url,
            text: details.exception?.description ?? details.text,
          },
          'exception',
        );
    }
  });

  await cdp.send('Target.setDiscoverTargets', { discover: true });
  const { targetInfos } = await cdp.send('Target.getTargets');
  await Promise.all(targetInfos.map(attach));
  console.log(`錄製中 → ${tracePath}（Ctrl+C 結束；Chrome 會繼續開著）`);
  await cdp.closed;
  await writing;
  console.log('Chrome 已關閉，結束錄製。');
}

const RELOADED_MESSAGE = '已重新載入外掛：重新整理漫畫分頁，再跑 npm run debug:activate（或點外掛圖示）。';

function option(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

const hasOp = () => spawnSync('op', ['--version'], { stdio: 'ignore' }).status === 0;

/**
 * 本地的翻譯一律經 AI Gateway（ADR 0019），gateway 設定一定要在環境裡；自動設定時 key 也要。不分作業系統：都在就直接用，
 * 少了又有 1Password 時改在 op run 底下重跑整個指令（跳一次授權），回傳 false＝已經交給子行程。已經在 op run 底下還是少，就報錯，不無限重跑。
 */
function envReadyOrRerun(needKey: boolean): boolean {
  if (needKey ? localClaudeEnvReady(process.env) : !gatewayProblem(process.env)) return true;
  if (process.env[UNDER_OP_ENV] || !hasOp()) {
    throw new Error(gatewayProblem(process.env) ?? `沒有 ${TEST_API_KEY_ENV}：設環境變數，或裝 1Password CLI（op）並建立 ${OP_ENV_FILE}`);
  }
  const problem = opEnvProblem(existsSync(OP_ENV_FILE) ? readFileSync(OP_ENV_FILE, 'utf8') : undefined);
  if (problem) throw new Error(problem);
  runWithOp(OP_ENV_FILE, [process.execPath, ...process.argv.slice(1)], { [UNDER_OP_ENV]: '1' });
  return false;
}

async function main(): Promise<void> {
  const port = Number(option('--port') ?? DEFAULT_PORT);
  const reload = process.argv.includes('--reload');
  const plan = browserPlan({
    platform: process.platform,
    headless: process.argv.includes('--headless'),
    fresh: process.argv.includes('--fresh'),
    dataDir: BASE_DIR,
    extensionDir: EXTENSION_DIR,
    port,
    windowsChrome: WINDOWS_CHROME,
    playwrightChromium: chromium.executablePath(),
    chrome: option('--chrome'),
    profile: option('--profile'),
    loadExtension: process.argv.includes('--load-extension') || undefined,
  });
  // 先確定拿得到 key 與 gateway 設定再 build、開瀏覽器：沒有 key 的 headless profile 只會辨識、不翻譯
  const needKey = plan.provision && !reload;
  if (!envReadyOrRerun(needKey)) return;
  const apiKey = needKey ? readTestApiKey() : undefined;

  const endpoint = anthropicEndpoint(process.env);
  await build({ e2e: false, debug: true, outDir: EXTENSION_DIR, anthropicEndpoint: endpoint });
  console.log(`built debug → ${EXTENSION_DIR}（翻譯送到 ${new URL(endpoint.url).origin}）`);

  if (reload) {
    if (!(await isListening(port))) throw new Error(`port ${port} 沒有開著的瀏覽器；先跑 npm run debug:chrome`);
    const cdp = await connectCdp(port);
    const reloaded = await reloadExtension(cdp);
    cdp.close();
    console.log(reloaded ? RELOADED_MESSAGE : `還沒載入「${EXTENSION_NAME}」：請在 chrome://extensions 載入未封裝項目：${EXTENSION_DIR}`);
    return;
  }

  if (!(await isListening(port))) {
    if (plan.wipeProfile) await rm(plan.profile, { recursive: true, force: true });
    await launchBrowser(plan, port);
    console.log(`已開啟瀏覽器（${plan.executable}，profile：${plan.profile}）。`);
  } else if (plan.wipeProfile) throw new Error(`port ${port} 已經有瀏覽器開著，--fresh 不能清它的 profile；先關掉它`);
  // 新開的也要重新載入：Chrome 重開時 unpacked 外掛的 SW 沿用之前註冊的舊腳本（連 manifest 版號變了都一樣），
  // 頁面（side panel、offscreen）卻讀磁碟上的新檔，新舊程式混著跑（#220、#163）。只有重新載入會換掉 SW。
  const cdp = await connectCdp(port);
  const reloaded = await reloadExtension(cdp);
  if (reloaded && apiKey !== undefined) {
    // 先設定、再啟動：啟動時還不能翻譯的話，「猜作品名」那一步會被跳過
    await provision(cdp, (await extensionId(cdp))!, apiKey);
    console.log('已自動設定外掛：自備金鑰、同意、onboarding 完成。');
  }
  cdp.close();
  console.log(reloaded ? RELOADED_MESSAGE : `第一次使用請在 chrome://extensions 載入未封裝項目：${EXTENSION_DIR}`);

  await mkdir(DEBUG_DIR, { recursive: true });
  const old = sessionsToPrune(await readdir(DEBUG_DIR), KEEP_SESSIONS - 1);
  await Promise.all(old.map((name) => rm(join(DEBUG_DIR, name), { recursive: true, force: true })));
  await record(await connectCdp(port), join(DEBUG_DIR, sessionName(new Date())));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
