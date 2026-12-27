import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build, E2E_WORKER_PORTS, pickE2eWorkerPort } from './build.ts';

let prodDir: string;
let e2eDir: string;
let debugDir: string;
let e2eGatewayDir: string;
let e2eReaderDir: string;
let debugReaderDir: string;

/** debug 與 e2e build 用：本地的翻譯經 AI Gateway（ADR 0019，src/testing/test-api-key.ts 的 anthropicEndpoint）。prod build 也給，證明會被忽略。 */
const ENDPOINT = { url: 'https://gateway.example/anthropic/v1/messages', headers: { 'cf-aig-authorization': 'Bearer gw-token' } };

beforeAll(async () => {
  prodDir = await mkdtemp(join(tmpdir(), 'manga-prod-'));
  e2eDir = await mkdtemp(join(tmpdir(), 'manga-e2e-'));
  debugDir = await mkdtemp(join(tmpdir(), 'manga-debug-'));
  e2eGatewayDir = await mkdtemp(join(tmpdir(), 'manga-e2e-gateway-'));
  e2eReaderDir = await mkdtemp(join(tmpdir(), 'manga-e2e-reader-'));
  debugReaderDir = await mkdtemp(join(tmpdir(), 'manga-debug-reader-'));
  await Promise.all([
    build({ e2e: false, outDir: prodDir, anthropicEndpoint: ENDPOINT }),
    build({ e2e: true, outDir: e2eDir }),
    build({ e2e: true, outDir: e2eReaderDir, allSites: false }),
    build({ e2e: false, debug: true, outDir: debugReaderDir, allSites: false, anthropicEndpoint: ENDPOINT }),
    build({ e2e: false, debug: true, outDir: debugDir, anthropicEndpoint: ENDPOINT }),
    build({ e2e: true, outDir: e2eGatewayDir, workerPort: E2E_WORKER_PORTS.first, anthropicEndpoint: ENDPOINT }),
  ]);
}, 30_000);

afterAll(async () => {
  await Promise.all([prodDir, e2eDir, debugDir, e2eGatewayDir, e2eReaderDir, debugReaderDir].map((dir) => rm(dir, { recursive: true, force: true })));
});

const readJson = async (dir: string, file: string) => JSON.parse(await readFile(join(dir, file), 'utf8'));
const readText = (dir: string, file: string) => readFile(join(dir, file), 'utf8');
const exists = (dir: string, file: string) => access(join(dir, file)).then(() => true, () => false);
/** 每個 context 的 bundle：都經過 src/shared/errors.ts，debug build 都可能寫 trace。 */
const CONTEXT_BUNDLES = ['background.js', 'offscreen.js', 'content.js', 'sidepanel.js', 'settings.js', 'onboarding.js', 'account.js'];

describe('正式 build', () => {
  it('manifest 只含 spec 第 6 節的權限，沒有 host 權限與靜態 content script', async () => {
    const manifest = await readJson(prodDir, 'manifest.json');

    expect(manifest.manifest_version).toBe(3);
    expect([...manifest.permissions].sort((a, b) => a.localeCompare(b))).toEqual(['activeTab', 'contextMenus', 'offscreen', 'scripting', 'sidePanel', 'storage', 'unlimitedStorage']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.commands).toBeDefined();
  });

  it('產出四種入口：service worker、offscreen、side panel、可動態注入的 content script', async () => {
    const manifest = await readJson(prodDir, 'manifest.json');

    expect(await readText(prodDir, manifest.background.service_worker)).not.toBe('');
    expect(manifest.side_panel.default_path).toBe('sidepanel.html');
    expect(await readText(prodDir, 'sidepanel.html')).toContain('sidepanel.js');
    expect(await readText(prodDir, 'offscreen.html')).toContain('offscreen.js');
    // executeScript({files}) 只能載入傳統 script：不能有 import／export。
    const content = await readText(prodDir, 'content.js');
    expect(content).not.toMatch(/^\s*(import|export)\b/m);
  });

  it('Hosted Translation 連 production 的 Worker', async () => {
    expect(await readText(prodDir, 'background.js')).toContain('"https://api.naruhodo.page"');
  });

  it('不包含 e2e 測試入口、FakeTranslator 與合成頁 ground truth', async () => {
    const sw = await readText(prodDir, 'background.js');

    expect(sw).not.toContain('test:activate');
    expect(sw).not.toContain('test:configure');
    // SW 重新啟動後讀回測試設定（#430）
    expect(sw).not.toContain('"testConfig"');
    // 沒 minify 時死分支的程式碼還在（if (false) {...}），但它引用的模組不會被打包進來。
    expect(sw).not.toContain('FakeTranslator：找不到對應的原文');
    expect(sw).not.toContain('早安！今天好早喔');
    expect(await exists(prodDir, 'test-pipeline.html')).toBe(false);
    // FakeTranslator 在 #31 搬到 offscreen
    const offscreen = await readText(prodDir, 'offscreen.js');
    expect(offscreen).not.toContain('FakeTranslator：找不到對應的原文');
    expect(offscreen).not.toContain('早安！今天好早喔');
    // FakeEngine 與錄好的 OCR 結果（ADR 0007）
    expect(offscreen).not.toContain('FakeEngine 認不出這是哪張合成頁');
    expect(offscreen).not.toContain('おはよう');
  });

  it('不包含除錯記錄（debug build 才有）', async () => {
    for (const file of CONTEXT_BUNDLES) expect(await readText(prodDir, file), file).not.toContain('[manga-trace]');
  });

  it('API key：只有 offscreen 呼叫 API；content script 碰不到 key 的 store，SW 不帶 key', async () => {
    const [content, sw, offscreen, panel] = await Promise.all(
      ['content.js', 'background.js', 'offscreen.js', 'sidepanel.js'].map((f) => readText(prodDir, f)),
    );

    expect(offscreen).toContain('x-api-key');
    expect(offscreen).toContain('anthropic-dangerous-direct-browser-access');
    for (const bundle of [content, sw, panel]) expect(bundle).not.toContain('x-api-key');
    expect(content).not.toContain('apiKeys');
    expect(content).not.toContain('indexedDB');
  });

  it('Hosted Translation：還沒有 Worker 網址（#90）', async () => {
    const [sw, panel] = await Promise.all(['background.js', 'sidepanel.js'].map((f) => readText(prodDir, f)));

    for (const bundle of [sw, panel]) {
      expect(bundle).not.toContain('localhost');
    }
  });

  it('打包 onnxruntime-web 的 wasm 與 kuromoji 字典，但不打包 ONNX 模型（第一次使用時才下載）', async () => {
    expect(await exists(prodDir, 'ort/ort.webgpu.bundle.min.mjs')).toBe(true);
    expect(await exists(prodDir, 'ort/ort-wasm-simd-threaded.asyncify.wasm')).toBe(true);
    expect(await exists(prodDir, 'kuromoji/dict/base.dat.gz')).toBe(true);
    const files = await readdir(prodDir, { recursive: true });
    expect(files.filter((f) => f.endsWith('.onnx'))).toEqual([]);
  });

  it('不打包字型檔、不對網頁開放任何外掛檔案（系統字型；覆蓋層的標點字型以 base64 在 content script 裡）', async () => {
    const manifest = await readJson(prodDir, 'manifest.json');
    const files = await readdir(prodDir, { recursive: true });

    expect(files.filter((f) => /\.(woff2?|otf|ttf|ttc)$/.test(f))).toEqual([]);
    // 原本覆蓋層要從網頁 origin fetch 打包的字型才開放 fonts/*，網站因此能探測到外掛
    expect(manifest.web_accessible_resources).toBeUndefined();
  });

  it('外掛頁面 cross-origin isolated，onnxruntime-web 的 wasm 才能多執行緒', async () => {
    const manifest = await readJson(prodDir, 'manifest.json');

    expect(manifest.cross_origin_embedder_policy).toEqual({ value: 'require-corp' });
    expect(manifest.cross_origin_opener_policy).toEqual({ value: 'same-origin' });
  });

  it('外掛 icon 與工具列 icon 都指向打包進去的 16/32/48/128 px PNG', async () => {
    const manifest = await readJson(prodDir, 'manifest.json');
    const expected = { '16': 'icons/icon-16.png', '32': 'icons/icon-32.png', '48': 'icons/icon-48.png', '128': 'icons/icon-128.png' };

    expect(manifest.icons).toEqual(expected);
    expect(manifest.action.default_icon).toEqual(expected);
    for (const [size, file] of Object.entries(expected)) {
      const png = await readFile(join(prodDir, file));
      // PNG 的 IHDR：寬高在第 16、20 byte
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(size), Number(size)]);
    }
  });

  it('side panel 標題旁的 logo 用小尺寸的 SVG 母檔', async () => {
    expect(await readText(prodDir, 'icons/naruhodo-small.svg')).toBe(await readFile('src/icons/naruhodo-small.svg', 'utf8'));
  });

  it('CSP 只多開放編譯 wasm，不開放 eval 與外部 script', async () => {
    const manifest = await readJson(prodDir, 'manifest.json');

    expect(manifest.content_security_policy).toEqual({ extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" });
  });
});

describe('e2e build', () => {
  it('多宣告 <all_urls>，並包含測試入口', async () => {
    const manifest = await readJson(e2eDir, 'manifest.json');
    const sw = await readText(e2eDir, 'background.js');

    expect(manifest.host_permissions).toEqual(['<all_urls>']);
    expect(sw).toContain('test:activate');
    expect(sw).toContain('"testConfig"');
  });

  it('Hosted Translation 連測試啟動的本機 Worker（port 8788）', async () => {
    const sw = await readText(e2eDir, 'background.js');

    expect(sw).toContain('"http://localhost:8788"');
  });

  it('多一個量 #7 指標用的流水線測試頁', async () => {
    expect(await readText(e2eDir, 'test-pipeline.html')).toContain('test-pipeline.js');
  });

  it('多一個注入一般網頁的 UI 測試 script（#108），是傳統 script；正式 build 沒有', async () => {
    expect(await readText(e2eDir, 'test-ui.js')).not.toMatch(/^\s*(import|export)\b/m);
    expect(await exists(prodDir, 'test-ui.js')).toBe(false);
  });

  it('跟正式 build 一樣不包含除錯記錄', async () => {
    for (const file of CONTEXT_BUNDLES) expect(await readText(e2eDir, file), file).not.toContain('[manga-trace]');
  });
});

describe('讀者權限的 e2e build（allSites: false，#428）', () => {
  it('manifest 的權限跟正式 build 一樣，其他欄位與程式跟 e2e build 一樣', async () => {
    const [reader, e2e, prod] = await Promise.all([e2eReaderDir, e2eDir, prodDir].map((dir) => readJson(dir, 'manifest.json')));

    expect(reader.permissions).toEqual(prod.permissions);
    expect(reader).not.toHaveProperty('host_permissions');
    expect({ ...reader, host_permissions: ['<all_urls>'] }).toEqual(e2e);
    // inline sourcemap 的路徑跟輸出資料夾有關，只比程式
    const code = async (dir: string, file: string) => (await readText(dir, file)).replace(/\n\/\/# sourceMappingURL=.*/, '');
    for (const file of CONTEXT_BUNDLES) expect(await code(e2eReaderDir, file) === await code(e2eDir, file), file).toBe(true);
  });
});

describe('debug build', () => {
  it('每個 context 都印除錯記錄（UI 頁面只記非預期的錯誤）', async () => {
    const manifest = await readJson(debugDir, 'manifest.json');

    for (const file of CONTEXT_BUNDLES) expect(await readText(debugDir, file), file).toContain('[manga-trace]');
    expect(manifest.name).toBe('Naruhodo (debug)');
  });

  it('跟 e2e build 一樣多宣告 <all_urls> 與啟動入口，agent 不用點圖示就能啟動（#112）', async () => {
    const [manifest, prodManifest] = await Promise.all([readJson(debugDir, 'manifest.json'), readJson(prodDir, 'manifest.json')]);

    expect(manifest.permissions).toEqual(prodManifest.permissions);
    expect(manifest.host_permissions).toEqual(['<all_urls>']);
    expect(await readText(debugDir, 'background.js')).toContain('test:activate');
  });

  it('debug:chrome --reader-permissions 的那份（#429）：沒有 <all_urls>，其他一樣', async () => {
    const [reader, debug] = await Promise.all([debugReaderDir, debugDir].map((dir) => readJson(dir, 'manifest.json')));

    expect(reader).not.toHaveProperty('host_permissions');
    expect({ ...reader, host_permissions: ['<all_urls>'] }).toEqual(debug);
  });

  it('Hosted Translation 連開發者自己跑的 `npm run worker:dev`（port 8787）', async () => {
    expect(await readText(debugDir, 'background.js')).toContain('"http://localhost:8787"');
  });

  it('有 test:provision：不靠點擊寫好自備金鑰的設定（#369）；正式版沒有', async () => {
    expect(await readText(debugDir, 'background.js')).toContain('test:provision');
    expect(await readText(prodDir, 'background.js')).not.toContain('test:provision');
  });

  it('給了 anthropicEndpoint：翻譯送到那裡、帶它的 header；正式版不理它', async () => {
    const [debug, prod] = await Promise.all([readText(debugDir, 'offscreen.js'), readText(prodDir, 'offscreen.js')]);

    expect(debug).toContain(ENDPOINT.url);
    expect(debug).toContain('Bearer gw-token');
    expect(prod).not.toContain(ENDPOINT.url);
    expect(prod).not.toContain('gw-token');
  });

  it('e2e build 給了 anthropicEndpoint 也帶上（browser smoke 打真 API 時經 gateway）；沒給就沒有', async () => {
    const [withGateway, without] = await Promise.all([readText(e2eGatewayDir, 'offscreen.js'), readText(e2eDir, 'offscreen.js')]);

    expect(withGateway).toContain(ENDPOINT.url);
    expect(withGateway).toContain('Bearer gw-token');
    expect(without).not.toContain(ENDPOINT.url);
  });
});

describe('pickE2eWorkerPort：browser test 本機 Worker 的 port', () => {
  const { first, count } = E2E_WORKER_PORTS;
  const inRange = (port: number) => port >= first && port < first + count;

  it('起點由 repo 路徑決定：同一個 worktree 每次一樣，不同 worktree 通常不一樣', async () => {
    const free = async () => true;
    const a = await pickE2eWorkerPort('/repo/a', free);

    expect(await pickE2eWorkerPort('/repo/a', free)).toBe(a);
    expect(await pickE2eWorkerPort('/repo/b', free)).not.toBe(a);
    expect(inRange(a)).toBe(true);
  });

  it('起點被占用就往後找，超過範圍從頭繞回來', async () => {
    const start = await pickE2eWorkerPort('/repo/a', async () => true);
    const taken = new Set([start, start + 1 >= first + count ? first : start + 1]);

    const port = await pickE2eWorkerPort('/repo/a', async (p) => !taken.has(p));

    expect(taken.has(port)).toBe(false);
    expect(inRange(port)).toBe(true);
  });

  it('範圍內全部被占用就報錯', async () => {
    await expect(pickE2eWorkerPort('/repo/a', async () => false)).rejects.toThrow('都有人在用');
  });
});
