/**
 * 發版前用要上架的正式版 build 走一次主要流程（#431）：真的點圖示、真的 OCR、真正的側邊欄。
 * 其他瀏覽器測試載入的是 dist/e2e，正式版才有的問題（權限、打包漏檔案、只有測試 build 才有的程式）只有這裡看得到。
 * 正式版沒有測試入口，所以設定直接寫進 chrome.storage，模型直接寫進 Cache Storage。
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Worker } from '@playwright/test';
import { MODEL_CACHE } from '../../src/offscreen/models/model-store.ts';
import { modelUrl } from '../../src/offscreen/models/model-files.ts';
import { launchWithExtension, openMockSite } from '../fixtures.ts';
import { startMockSite, type MockSite } from '../mock-site/server.ts';
import { TEST_MODEL_FILES } from '../model-cache.ts';
import { realClick } from '../real-click.ts';

const PROD_DIR = fileURLToPath(new URL('../../dist/prod', import.meta.url));

const canCapture = (sw: Worker): Promise<boolean> =>
  sw.evaluate(() => chrome.tabs.captureVisibleTab({ format: 'png' }).then(() => true, () => false));

/** 把模型放進外掛的快取，外掛就不用每次從 Hugging Face 下載 128 MB；key 跟外掛自己下載時一樣。 */
async function seedModels(sw: Worker, site: MockSite): Promise<void> {
  const files = TEST_MODEL_FILES.map((file) => ({ key: modelUrl(file), from: `${site.modelBaseUrl}/${file.repo}/resolve/${file.revision}/${file.path}` }));
  await sw.evaluate(
    async ({ name, files }) => {
      const cache = await caches.open(name);
      for (const { key, from } of files) {
        const response = await fetch(from);
        if (!response.ok) throw new Error(`${from}：HTTP ${response.status}`);
        await cache.put(key, response);
      }
    },
    { name: MODEL_CACHE, files },
  );
}

test('正式版：點圖示後真正的側邊欄出現逐字稿，再點一次停止', async () => {
  if (!existsSync(PROD_DIR)) throw new Error('沒有 dist/prod，先跑 npm run build');
  const site = await startMockSite();
  const context = await launchWithExtension('', undefined, PROD_DIR);
  try {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // 全新安裝會打開設定引導頁；等它出現，安裝的處理才算做完，不會蓋掉下面寫的設定
    await expect.poll(() => context.pages().some((p) => p.url().includes('/onboarding.html'))).toBe(true);
    // 讀者在引導頁選「先不填 API key」之後的狀態：只有逐字稿，不翻譯
    await sw.evaluate(() => chrome.storage.local.set({ ownKeySkipped: true, onboarding: 'done' }));
    await seedModels(sw, site);

    const page = await openMockSite(context, site);
    await page.bringToFront();
    const icon = await realClick(context, new URL(sw.url()).host);
    expect(await canCapture(sw), '點圖示前不該能截圖').toBe(false);
    expect(await icon.panelText()).toBeUndefined();

    await icon.click(page);

    // 啟動失敗時馬上紅，不用等到 OCR 逾時。這時不能自己截圖來驗權限：Chrome 限制每個外掛每秒 2 次，
    // 會用掉外掛第一次掃描的額度，畫面就變成「沒有找到漫畫頁」
    await expect.poll(() => icon.panelText(), { message: '點了圖示就打開真正的側邊欄並啟動', timeout: 10_000 }).toContain('停止');
    // 真的 OCR 讀第一頁的對白
    await expect.poll(() => icon.panelText(), { message: '側邊欄出現逐字稿', timeout: 90_000 }).toContain('パン');
    expect(await canCapture(sw), '點了圖示就能截圖').toBe(true);

    await icon.click(page);

    await expect.poll(() => icon.panelText()).toBeUndefined();
    await expect(page.locator('[data-naruhodo-overlay]')).toHaveCount(0);
  } finally {
    await context.close();
    await site.close();
  }
});
