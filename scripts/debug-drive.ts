/**
 * 在開著的 debug Chrome（npm run debug:chrome）裡，不靠點擊操作外掛與漫畫分頁（#112、#369）：
 *   npm run debug:activate   真的點外掛圖示：Chrome 給 activeTab、打開真正的側邊欄；已經啟動就不動，印出分頁 id
 *   npm run debug:panel      把漫畫分頁的 side panel 開成獨立視窗，不啟動
 *   npm run debug:drive -- goto <url> [--new]        漫畫分頁換到這個網址（沒有分頁或給了 --new 就開一個新的）
 *   npm run debug:drive -- screenshot [--out <檔案>] 漫畫分頁的截圖（含疊上去的譯文）；沒給 --out 就存在 DEBUG_DIR/screenshots/
 *   npm run debug:drive -- key <鍵>                  按一下鍵（ArrowLeft、ArrowRight、PageDown…，見 KEY_CODES）
 *   npm run debug:drive -- wheel <dy> [--x <n> --y <n>]  在 (x, y)（預設畫面中央）捲動 dy CSS px，負數往上
 *   npm run debug:drive -- click <x> <y>             在 (x, y) 點一下（CSS px，相對於分頁的可視範圍）
 *
 * Chrome 不讓點圖示時（scripts/debug-activate.ts），debug:activate 印出原因，開 side panel 視窗、送 test:activate：
 * debug build 有 <all_urls>，啟動不需要 activeTab。
 *
 * 選項：--url <字串>（挑 url 含它的分頁；沒給：panel／activate 用最後聚焦視窗的作用中分頁，其他用最近用過的網頁分頁）、--port <n>
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { attachPage, connectCdp, extensionId, isListening, poll, WAIT_MS, withExtensionPage, type Cdp } from './debug-cdp.ts';
import { startByClick } from './debug-activate.ts';
import { DEBUG_DIR } from './debug-chrome.ts';
import { sessionName } from './debug-session.ts';
import { clickExtensionIcon } from './icon-click.ts';
import { candidateTargets, KEY_CODES, panelTarget, pickByUrl, pickMangaTab, type ChromeTab, type TargetInfo } from './debug-targets.ts';

const DEFAULT_PORT = 9222;
const PANEL_COMMANDS = ['panel', 'activate'];
const PAGE_COMMANDS = ['goto', 'screenshot', 'key', 'wheel', 'click'];
/** 真的 side panel 大約這麼寬，版面才接近。 */
const PANEL_WINDOW = { width: 400, height: 900 };
const ACTIVATE_TIMEOUT_MS = 30_000;
/** goto 最多等頁面載入這麼久。 */
const LOAD_TIMEOUT_MS = 30_000;

function option(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

/** 指令後面、不是選項（也不是選項值）的參數。 */
function positionals(): string[] {
  const args = process.argv.slice(3);
  return args.filter((arg, i) => !arg.startsWith('--') && !(i > 0 && args[i - 1]!.startsWith('--') && args[i - 1] !== '--new'));
}

const number = (value: string | undefined, name: string): number => {
  const n = Number(value);
  if (value === undefined || !Number.isFinite(n)) throw new Error(`${name} 要是數字：${value}`);
  return n;
};

/** 漫畫分頁：id 在讀者的權限下，要等點了圖示（拿到 activeTab）才查得到。 */
interface MangaTab {
  id: number | undefined;
  url: string;
}

/**
 * panel：開外掛的 side panel 視窗。activate：真的點圖示，打開真正的側邊欄；點不到才開 side panel 視窗、送 test:activate
 * （scripts/debug-activate.ts）。
 */
async function drivePanel(cdp: Cdp, port: number, command: string, urlFilter: string | undefined): Promise<void> {
  const id = await extensionId(cdp);
  if (id === undefined) throw new Error('debug Chrome 裡還沒載入外掛：請使用者在 chrome://extensions 載入未封裝項目（只有第一次）');
  const origin = `chrome-extension://${id}`;

  await withExtensionPage(cdp, origin, async (helper) => {
    const allSites = (await helper('chrome.runtime.getManifest().host_permissions !== undefined')) === true;
    const queryTabs = async () =>
      (await helper(`(async () => {
        const tabs = await chrome.tabs.query({});
        const focused = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => undefined);
        return { tabs: tabs.map((t) => ({ id: t.id, url: t.url || t.pendingUrl || '', active: t.active, windowId: t.windowId })), lastFocusedWindowId: focused?.id };
      })()`)) as { tabs: ChromeTab[]; lastFocusedWindowId?: number };
    const tabIdOf = async (url: string) => {
      const { tabs } = await queryTabs();
      const exact = tabs.find((t) => t.url === url);
      if (exact || allSites) return exact?.id;
      // 讀者的權限下看得到網址的只有啟動過的分頁；啟動途中網站換了網址也找得到
      const visible = tabs.filter((t) => /^https?:/.test(t.url));
      return visible.length === 1 ? visible[0]!.id : undefined;
    };

    async function pickTab(): Promise<MangaTab | undefined> {
      if (allSites) {
        const { tabs, lastFocusedWindowId } = await queryTabs();
        return pickMangaTab(tabs, lastFocusedWindowId, urlFilter);
      }
      // 讀者的權限下外掛看不到分頁的網址，改問 Chrome（最近用過的在前）
      const pages = candidateTargets(await listTargets(port), 'page');
      const url = (urlFilter === undefined ? pages[0] : pickByUrl(pages, urlFilter))?.url;
      return url === undefined ? undefined : { id: await tabIdOf(url), url };
    }
    const tab = await pickTab();
    if (!tab)
      throw new Error(
        urlFilter === undefined ? '挑不出漫畫分頁：沒有開著的網頁，或好幾個視窗都有網頁（用 --url 指定）' : `找不到 url 含「${urlFilter}」的分頁`,
      );
    // id 給 debug:eval --url tabId=N 與 cdp.ts --tab N 用
    const printTab = (tabId: number | undefined) => console.error(`分頁 ${tabId ?? '（啟動後才知道 id）'} → ${tab.url}`);
    printTab(tab.id);

    const findPanel = async (tabId: number | undefined) => {
      if (tabId === undefined) return undefined;
      const { targetInfos } = await cdp.send('Target.getTargets');
      return panelTarget(
        (targetInfos as { targetId: string; type: string; url: string }[]).map((t) => ({ id: t.targetId, type: t.type, url: t.url })),
        origin,
        tabId,
      );
    };
    /** 已啟動的 side panel 標題列有「停止」（U16 起不再另外標「已啟動」）。 */
    const panelShowsStop = async (tabId: number | undefined) => {
      const panel = await findPanel(tabId);
      return panel !== undefined && (await (await attachPage(cdp, panel.id))(`document.querySelector('.panel-header__stop') !== null`)) === true;
    };
    /** content script 在分頁裡執行中。讀者的權限下還沒啟動時不能注入，也就是沒有啟動。 */
    const contentActive = async (tabId: number | undefined) =>
      tabId !== undefined &&
      (await helper(`chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => globalThis.__naruhodo?.active === true })
        .then(([r]) => r?.result === true, () => false)`)) === true;
    /** 讀者能在設定關掉「點圖示時也打開側邊欄」（shared/side-panel-setting.ts）；關著時啟動了也沒有側邊欄。 */
    const opensPanel = (await helper(`chrome.storage.local.get('sidePanelOnActivation').then((s) => s.sidePanelOnActivation !== false)`)) === true;
    const isActive = (tabId: number | undefined) => (opensPanel ? panelShowsStop(tabId) : contentActive(tabId));

    async function openPanelWindow(tabId: number): Promise<void> {
      const panelUrl = `${origin}/sidepanel.html?tabId=${tabId}`;
      if ((await findPanel(tabId)) !== undefined) return console.log(`沿用已開的 side panel：${panelUrl}`);
      await helper(`chrome.windows.create({ url: ${JSON.stringify(panelUrl)}, focused: false, ...${JSON.stringify(PANEL_WINDOW)} }).then(() => true)`);
      if (!(await poll(async () => (await findPanel(tabId)) !== undefined))) throw new Error('side panel 視窗沒有打開');
      console.log(`已開 side panel 視窗：${panelUrl}`);
    }

    if (command === 'panel') {
      if (tab.id === undefined) throw new Error('外掛現在是讀者的權限，還沒啟動就查不到分頁：用 npm run debug:activate');
      return openPanelWindow(tab.id);
    }

    // 圖示是開關：已經啟動、側邊欄也開著（或設定不開）時再點就停止了。啟動中但側邊欄被關掉時，點了是重新打開側邊欄
    if (await isActive(tab.id)) return console.log('已經啟動了');
    const how = await startByClick({
      click: () => clickExtensionIcon((method, params) => cdp.send(method, params), id, tab.url),
      async sendActivate() {
        await openPanelWindow(tab.id!);
        // SW 卡住時 sendMessage 永遠不會回來，不能讓指令跟著卡住
        const responded = await helper(`Promise.race([
          chrome.runtime.sendMessage({ type: 'test:activate', tabId: ${tab.id} }).then(() => true),
          new Promise((resolve) => setTimeout(() => resolve(false), ${ACTIVATE_TIMEOUT_MS})),
        ])`);
        if (responded !== true) throw new Error(`SW ${ACTIVATE_TIMEOUT_MS / 1000} 秒內沒有完成啟動：看 debug:summary`);
      },
      allSites,
      log: (text) => console.log(text),
    });
    const started = async () => {
      const tabId = tab.id ?? (await tabIdOf(tab.url));
      if (!(await isActive(tabId))) return false;
      if (tab.id === undefined) printTab(tabId);
      return true;
    };
    const active = await poll(started);
    const start = how === 'clicked' ? '已點外掛圖示' : '已送出啟動';
    const sign = opensPanel ? '側邊欄有「停止」' : '設定關掉了側邊欄，所以沒有打開';
    console.log(active ? `${start}，已啟動（${sign}）` : `${start}，但 ${WAIT_MS / 1000} 秒內沒有啟動：看 debug:summary`);
    if (!active) process.exitCode = 1;
  });
}

const listTargets = async (port: number) => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as TargetInfo[];

/** goto／screenshot／key／wheel／click：直接用 CDP 操作漫畫分頁，跟外掛無關。 */
async function drivePage(cdp: Cdp, port: number, command: string, urlFilter: string | undefined): Promise<void> {
  const args = positionals();
  let tab = candidateTargets(await listTargets(port), 'page', urlFilter)[0];

  if (command === 'goto') {
    const url = args[0];
    if (url === undefined) throw new Error('用法：debug:drive -- goto <url> [--new]');
    if (tab === undefined || process.argv.includes('--new')) {
      const { targetId } = await cdp.send('Target.createTarget', { url });
      tab = { id: targetId, type: 'page', url };
    }
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tab.id, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    const loaded = new Promise<boolean>((done) => {
      cdp.on((message) => message.method === 'Page.loadEventFired' && message.sessionId === sessionId && done(true));
      setTimeout(() => done(false), LOAD_TIMEOUT_MS);
    });
    await cdp.send('Page.navigate', { url }, sessionId);
    console.log((await loaded) ? `已載入 ${url}` : `已前往 ${url}，但 ${LOAD_TIMEOUT_MS / 1000} 秒內沒等到 load`);
    await cdp.send('Target.activateTarget', { targetId: tab.id });
    return;
  }

  if (tab === undefined) throw new Error(urlFilter === undefined ? '找不到網頁分頁：先 debug:drive -- goto <url>' : `找不到 url 含「${urlFilter}」的分頁`);
  console.error(`分頁 → ${tab.url}`);
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tab.id, flatten: true });
  const send = (method: string, params: object) => cdp.send(method, params, sessionId);

  if (command === 'screenshot') {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const out = resolve(option('--out') ?? join(DEBUG_DIR, 'screenshots', `${sessionName(new Date())}.png`));
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, Buffer.from(data as string, 'base64'));
    console.log(out);
  } else if (command === 'key') {
    const key = args[0] ?? '';
    const keyCode = KEY_CODES[key];
    if (keyCode === undefined) throw new Error(`不認得的鍵「${key}」；可以用：${Object.keys(KEY_CODES).join('、')}`);
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: keyCode });
    console.log(`已按 ${key}`);
  } else {
    const viewport = (await send('Page.getLayoutMetrics', {})).cssVisualViewport as { clientWidth: number; clientHeight: number };
    if (command === 'wheel') {
      const deltaY = number(args[0], 'dy');
      const x = option('--x') === undefined ? viewport.clientWidth / 2 : number(option('--x'), '--x');
      const y = option('--y') === undefined ? viewport.clientHeight / 2 : number(option('--y'), '--y');
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
      console.log(`已在 (${x}, ${y}) 捲動 ${deltaY}`);
    } else {
      const x = number(args[0], 'x');
      const y = number(args[1], 'y');
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      console.log(`已點 (${x}, ${y})`);
    }
  }
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? '';
  if (![...PANEL_COMMANDS, ...PAGE_COMMANDS].includes(command))
    throw new Error(`用法：node scripts/debug-drive.ts <${[...PANEL_COMMANDS, ...PAGE_COMMANDS].join('|')}> [--url <字串>]`);
  const port = Number(option('--port') ?? DEFAULT_PORT);
  if (!(await isListening(port))) throw new Error(`port ${port} 沒有開著的 Chrome；先跑 npm run debug:chrome`);

  const cdp = await connectCdp(port);
  try {
    if (PANEL_COMMANDS.includes(command)) await drivePanel(cdp, port, command, option('--url'));
    else await drivePage(cdp, port, command, option('--url'));
  } finally {
    cdp.close();
  }
}

try {
  await main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
