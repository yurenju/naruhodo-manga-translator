/**
 * Hosted Translation：外掛連 globalSetup 啟動的本機 Worker（wrangler dev --env test，Anthropic 是 FakeTranslator、寄信是假的實作）。
 * 全新安裝（#93）：SW 處理安裝事件 → 打開 onboarding 分頁 → 用 email 驗證碼登入（驗證碼從假的寄信實作的 outbox 取出）→
 * 先用免費額度 → 第 4 步打開網站的試翻頁（#169）→ 在仿 canvas 網站翻完一頁；切到自備金鑰時改走 offscreen 的 FakeTranslator，不經過 Worker。
 * unit 測不到的：SW 真的打開 onboarding 分頁、onboarding 頁與 side panel 與 SW 透過 chrome.storage／IndexedDB／訊息接起來，
 * side panel 與 SW 真的用 HTTP 打到 Worker、兩邊對 API 契約（路徑、token、輸入與回應格式）的理解一致。
 * 安裝時怎麼決定翻譯模式與 onboarding 在 src/background/install.test.ts。
 * 兩條路的譯文都來自同一份 ground truth，所以用 __translateCalls（只有走 offscreen 時才加）分辨走了哪一條。
 * 免費額度用完（#92）：Worker 回 402 → SW 的 Hosted Translator → side panel 重新向 Worker 讀額度，這串訊息與 API 契約只有這裡測得到；
 * 全站狀態的紅色那列（#185）：402 → transcript 的 quotaExhausted → content script 視窗右上角的面板 → 點了 SW 打開帳號與訂閱頁（#213）；
 * 顯示規則（哪一行文字、警告色、按鈕）在 src/ui/view.test.ts。
 * Worker 不再開始新的訂閱（#411）：訂閱中的帳號由測試用 env.test 的 secret 簽好 Paddle 的 webhook 直接送給 Worker。
 * webhook 與額度的規則在 worker/src/subscription.test.ts。
 * 已訂閱的帳號（#167）：onboarding 的第 3 步一進來就向 Worker 讀方案，訂閱中就不顯示方案選擇。
 * 帳號與訂閱頁（#213）：設定頁的「管理帳號與訂閱 ↗」打開帳號頁；刪除帳號（#95）在帳號頁 → 確認畫面 → Worker 的 DELETE /v1/account →
 * 清掉 session → 帳號頁與 side panel 都回到未登入。帳號頁顯示什麼在 src/ui/view.test.ts，刪除的規則在
 * worker/src/account-deletion.test.ts，清掉 session 的流程在 src/shared/account-exit.test.ts。
 */
import { createHmac, randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { DEV_FREE_PAGES_PATH, FREE_PAGES, PADDLE_WEBHOOK_PATH } from '../src/shared/hosted-api.ts';
import { PRACTICE_URL } from '../src/ui/links.ts';
import { activateOnMockSite, expect, openSettings, retranslateVisible, selectTranslationMode, test } from './fixtures.ts';
import { VERTICAL_VIEW_HEIGHT } from './mock-site/vertical-scroll.ts';
import { ensureAccount, finishOnboarding, onboardingPage, signInFromPanel, signInWithEmail } from './sign-in.ts';
import { WORKER_URL } from './worker.ts';

test.use({ viewport: null, fakeTranslator: true, requireApiKey: true });

const firstTranscript = (panel: Page) =>
  panel.getByRole('list', { name: 'Page' }).getByRole('listitem', { name: '第 1 頁' }).getByRole('list', { name: '逐字稿' });

const freshEmail = (workerIndex: number) => `reader-${workerIndex}-${Date.now()}@example.com`;

test.describe('全新安裝', () => {
  test.use({ freshInstall: true });

  test('onboarding 自動打開 → 同意並登入 → 先用免費額度 → 內建翻譯經過本機 Worker 翻完一頁；切到自備金鑰時不經過 Worker', async ({
    context,
    sw,
    extensionId,
    mockSite,
  }, testInfo) => {
    const onboarding = await onboardingPage(context);
    await onboarding.getByRole('button', { name: '開始設定' }).click();
    const email = freshEmail(testInfo.workerIndex);
    await signInWithEmail(onboarding, email);
    await onboarding.getByRole('button', { name: '免費開始（100 頁）' }).click();
    // 第 4 步不讓讀者選：從「閱讀」開始；Side Panel on Activation 不寫（沒存過值就是開的，#269）
    await expect(onboarding.getByRole('heading', { name: '設定完成，來試翻一頁吧' })).toBeVisible();
    await expect
      .poll(() => sw.evaluate(() => chrome.storage.local.get(['sidePanelOnActivation', 'pageMode'])))
      .toEqual({ pageMode: 'read' });
    // 第 4 步（#169）：用新分頁打開網站的試翻頁，onboarding 分頁留著。測試不連外：只看分頁要打開的網址
    // （外掛用 chrome.tabs.create 開的分頁攔不到 context.route，載入失敗時 tab.url 仍是要打開的網址）
    await onboarding.getByRole('button', { name: '到試翻頁試試看' }).click();
    const practiceTab = () => sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => (t.pendingUrl ?? t.url) === url)?.id, PRACTICE_URL);
    await expect.poll(practiceTab).toBeDefined();
    await sw.evaluate((id) => chrome.tabs.remove(id), (await practiceTab())!);
    await finishOnboarding(onboarding);

    // 設定完成：side panel 不再只顯示「完成設定」，啟動後直接經過 Worker 翻（同意在登入時取得，沒有資料使用說明卡）
    const { panel, tabId } = await activateOnMockSite({ context, sw, extensionId, mockSite });
    const transcript = firstTranscript(panel);
    await expect(transcript.getByText('早安！今天好早喔')).toBeVisible();
    await expect(panel.getByRole('region', { name: '資料使用說明' })).toHaveCount(0);
    expect(await sw.evaluate(() => globalThis.__translateCalls)).toBe(0);

    // 自備金鑰：設定頁切換（不會登出），同一頁重新翻譯改走 offscreen
    await openSettings(panel);
    const settings = panel.getByRole('region', { name: '設定' });
    await selectTranslationMode(panel, '自備金鑰');
    // 內建翻譯的卡片收起來了：還登入著的帳號另外列出來，看得到「管理帳號與訂閱 ↗」（#213）
    await expect(settings).toContainText(`帳號${email}`);
    await expect(settings.getByRole('button', { name: '管理帳號與訂閱 ↗' })).toBeVisible();
    await settings.getByLabel('Claude API key').fill('sk-ant-e2e-not-a-real-key-WXYZ');
    await settings.getByRole('button', { name: '儲存' }).click();
    await panel.getByRole('button', { name: '返回' }).click();
    // 自備金鑰的同意另外問（資料流向不同）
    await panel.getByRole('region', { name: '資料使用說明' }).getByRole('button', { name: '同意並啟用翻譯' }).click();
    await retranslateVisible(panel, tabId);
    await expect.poll(() => sw.evaluate(() => globalThis.__translateCalls)).toBeGreaterThan(0);
    await expect(transcript.getByText('早安！今天好早喔')).toBeVisible();
  });

  // unit 測不到的（#167）：onboarding 的第 3 步真的向 Worker 讀方案。設定完成後再打開「登入」是重新登入，不再經過選擇方案
  test('已訂閱的帳號：onboarding 登入後直接顯示「已訂閱」，不出現方案選擇；設定完成後重開登入是「已登入」', async ({ context, extensionId }, testInfo) => {
    const email = freshEmail(testInfo.workerIndex);
    await subscribe(email);

    const onboarding = await onboardingPage(context);
    await onboarding.getByRole('button', { name: '開始設定' }).click();
    await signInWithEmail(onboarding, email, { subscribed: true });
    await expect(onboarding.getByText('每月可翻 3,000 頁')).toBeVisible();
    await expect(onboarding.getByRole('button', { name: '免費開始（100 頁）' })).toHaveCount(0);
    await onboarding.getByRole('button', { name: '下一步' }).click();
    await expect(onboarding.getByRole('heading', { name: '設定完成，來試翻一頁吧' })).toBeVisible();

    // 設定完成、在用內建翻譯時打開第 2 步（沒有漫畫分頁可以回去）：已登入就解決了，不帶去選擇方案、不顯示進度點
    const reopened = await context.newPage();
    await reopened.goto(`chrome-extension://${extensionId}/onboarding.html?step=signIn`);
    await expect(reopened.getByRole('heading', { name: `已登入 ${email}` })).toBeVisible();
    await expect(reopened.getByRole('list', { name: '步驟' })).toHaveCount(0);
    await expect(reopened.getByRole('heading', { name: '已訂閱' })).toHaveCount(0);
  });
});

/** 這個 email 的 Account 已經訂閱中（像停止新訂閱之前就付過款），回傳 Account id。登入前先做，外掛一登入就讀到訂閱中。 */
async function subscribe(email: string, customerId?: string): Promise<string> {
  const accountId = await ensureAccount(email);
  await sendSubscriptionCreated(accountId, customerId);
  return accountId;
}

/** wrangler.jsonc 的 env.test 的 PADDLE_WEBHOOK_SECRET（假值）。 */
const TEST_WEBHOOK_SECRET = 'pdl_ntfset_browser_test';

/** worker/src/paddle.ts 的假 Paddle 拒絕替這個 customer 建立 portal session（像 API key 少了 customer_portal_session.write）。 */
const PORTAL_FORBIDDEN_CUSTOMER = 'ctm_fake_portal_forbidden';

/**
 * 像 Paddle 一樣簽好、送一個 subscription.created 給本機 Worker；custom_data 放 Account id。
 * 平行的測試共用同一個 Worker，而 Worker 用 event_id 去重：event_id 要每次都不同，同一毫秒送出的另一個 webhook 才不會被當成重送略過。
 */
async function sendSubscriptionCreated(accountId: string, customerId = `ctm_browser_${accountId}`): Promise<void> {
  const now = new Date().toISOString();
  await sendWebhook({
    event_id: `evt_browser_${randomUUID()}`,
    event_type: 'subscription.created',
    occurred_at: now,
    data: {
      id: `sub_browser_${accountId}`,
      status: 'active',
      customer_id: customerId,
      started_at: now,
      current_billing_period: { starts_at: now, ends_at: new Date(Date.now() + 365 * 86_400_000).toISOString() },
      scheduled_change: null,
      custom_data: { account_id: accountId },
    },
  });
}

/** 像 Paddle 一樣送一個 transaction.completed：這個 Account 的訂閱剛成功扣款 US$48（Worker 記下，算 Refund Window，#260）。 */
async function sendTransactionCompleted(accountId: string): Promise<void> {
  const now = new Date().toISOString();
  await sendWebhook({
    event_id: `evt_browser_${randomUUID()}`,
    event_type: 'transaction.completed',
    occurred_at: now,
    data: {
      id: `txn_browser_${accountId}`,
      status: 'completed',
      subscription_id: `sub_browser_${accountId}`,
      billed_at: now,
      details: { totals: { grand_total: '4800' } },
      custom_data: { account_id: accountId },
    },
  });
}

/** 用 env.test 的 secret 簽好、送給本機 Worker 的 webhook。 */
async function sendWebhook(event: unknown): Promise<void> {
  const body = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac('sha256', TEST_WEBHOOK_SECRET).update(`${ts}:${body}`).digest('hex');
  const response = await fetch(`${WORKER_URL}${PADDLE_WEBHOOK_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'paddle-signature': `ts=${ts};h1=${h1}` },
    body,
  });
  expect(response.status).toBe(200);
}

/**
 * 登入一個免費帳號，回到 side panel 原本的畫面。已啟動的分頁登入後會直接翻還沒翻譯的頁（扣頁）；
 * 要在翻譯前先調好額度的測試，在 activateOnMockSite 的 beforeActivate 裡登入。
 */
async function signInOnPanel(panel: Page, context: BrowserContext, email: string): Promise<void> {
  await openSettings(panel);
  const settings = panel.getByRole('region', { name: '設定' });
  await selectTranslationMode(panel, '內建翻譯');
  // 設定頁的「登入」打開 onboarding 的第 2 步
  await signInFromPanel(context, () => settings.getByRole('button', { name: '登入' }).click(), email);
  await expect(settings.getByText(email)).toBeVisible();
  await panel.getByRole('button', { name: '返回' }).click();
}

/** 設定頁的「管理帳號與訂閱 ↗」打開帳號與訂閱頁（#213）。 */
async function openAccountFromSettings(panel: Page, context: BrowserContext): Promise<Page> {
  await openSettings(panel);
  const opened = context.waitForEvent('page');
  await panel.getByRole('region', { name: '設定' }).getByRole('button', { name: '管理帳號與訂閱 ↗' }).click();
  return opened;
}

/** 本機 Worker 的開發端點：把這個 email 的 Account 的免費額度設成 remaining。 */
async function setFreePages(email: string, remaining: number): Promise<void> {
  const response = await fetch(`${WORKER_URL}${DEV_FREE_PAGES_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, remaining }),
  });
  expect(response.status).toBe(204);
}

// unit 測不到的：外掛真的把 Worker 回的 usageRecordId 帶回下一截的請求、Worker 照它不扣頁（transcribe 的 unit 用假的
// Translator，Worker 的 unit 直接送 HTTP；兩邊接起來只有這裡看得到）
test('直式捲動的長 Page 捲動兩次只扣一頁：扣掉最後一頁之後，接續的那一截照樣翻譯', async ({ context, sw, extensionId, mockSite }, testInfo) => {
  const email = freshEmail(testInfo.workerIndex);
  // 啟動前先登入、只留一頁額度：啟動後第一截就扣掉最後一頁
  const { page, panel } = await activateOnMockSite({
    context,
    sw,
    extensionId,
    mockSite,
    url: mockSite.verticalScrollUrl,
    beforeActivate: async (panel) => {
      await signInOnPanel(panel, context, email);
      await setFreePages(email, 1);
    },
  });

  // 第一截：扣掉最後一頁
  await expect(panel.getByText('早安！今天好早喔')).toBeVisible();
  const remaining = panel.getByRole('status', { name: '剩餘額度' });
  await expect(remaining).toHaveText('免費額度已用完');

  // 第二截是同一個 Page 的接續：帶第一次的 usageRecordId，Worker 不扣頁，額度用完也翻得出來（扣頁的話會是 402、未翻譯）
  await page.locator('#scroller').evaluate((el, top) => (el.scrollTop = top), VERTICAL_VIEW_HEIGHT);
  await expect(panel.getByText('我是轉學生霧島湊，請多指教')).toBeVisible();
  await expect(panel.getByText('未翻譯')).toHaveCount(0);
  expect(await sw.evaluate(() => globalThis.__translateCalls ?? 0)).toBe(0);
});

// unit 測不到的（#260）：Worker 記下 transaction.completed 的扣款、GET /v1/account 的 refund 一路到帳號頁的退款區塊，
// 原生 <dialog> 的確認對話框、退款 API 經過假 Paddle 成功後帳號頁重讀成「退款處理中」。哪些情況顯示退款區塊在 src/ui/view.test.ts，
// 退款 API 的規則在 worker/src/refund-request.test.ts。
test('申請退款：訂閱並扣款後，帳號頁按「申請退款」並確認 → 畫面變成「退款處理中」，管理訂閱照樣保留', async ({
  context,
  sw,
  extensionId,
  mockSite,
}, testInfo) => {
  const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  const email = freshEmail(testInfo.workerIndex);
  await sendTransactionCompleted(await subscribe(email));
  await signInOnPanel(panel, context, email);
  const account = await openAccountFromSettings(panel, context);
  const plan = account.getByRole('region', { name: '目前方案' });
  await expect(plan.getByRole('group', { name: '退款' })).toContainText('扣款後 14 天內可以申請全額退款');

  await plan.getByRole('button', { name: '申請退款' }).click();
  const dialog = account.getByRole('dialog', { name: '退款 US$48，並結束訂閱？' });
  await expect(dialog).toContainText(`訂閱前剩下的 ${FREE_PAGES} 頁免費額度會恢復可用。`);
  await dialog.getByRole('button', { name: '確定退款' }).click();

  await expect(plan.getByRole('status', { name: '退款處理中' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(plan.getByRole('button', { name: '申請退款' })).toHaveCount(0);
  await expect(plan.getByRole('button', { name: '管理訂閱（付款方式、取消）' })).toBeVisible();
});

// unit 測不到的：Worker 的 502 經過 hosted-account-client 回到帳號頁，畫面真的出現錯誤、沒有打開新分頁（#156）。
// 
test('管理訂閱：設定頁的「管理帳號與訂閱 ↗」打開帳號頁；Paddle 拒絕建立 customer portal 時，帳號頁顯示付款服務暫時無法使用，不打開新分頁', async ({
  context,
  sw,
  extensionId,
  mockSite,
}, testInfo) => {
  const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  const email = freshEmail(testInfo.workerIndex);
  await subscribe(email, PORTAL_FORBIDDEN_CUSTOMER);
  await signInOnPanel(panel, context, email);
  const account = await openAccountFromSettings(panel, context);
  await expect.poll(() => account.url()).toBe(`chrome-extension://${extensionId}/settings.html#account`);
  await expect(account.getByRole('region', { name: '目前方案' })).toContainText('下次續訂');

  const pagesBefore = context.pages().length;
  await account.getByRole('button', { name: '管理訂閱（付款方式、取消）' }).click();
  await expect(account.getByRole('alert')).toHaveText('付款服務暫時無法使用，請稍後再試。');
  expect(context.pages()).toHaveLength(pagesBefore);
});

test('免費額度用完：Worker 回額度不足後，side panel 顯示用完的狀態，逐字稿仍有原文與讀音；全站狀態的「查看方案」打開帳號與訂閱頁', async ({
  context,
  sw,
  extensionId,
  mockSite,
}, testInfo) => {
  const email = freshEmail(testInfo.workerIndex);
  // 啟動前登入，登入後才把額度用完：side panel 還不知道，要等啟動後的翻譯被 Worker 拒絕才換畫面
  const { page, panel, tabId } = await activateOnMockSite({
    context,
    sw,
    extensionId,
    mockSite,
    beforeActivate: async (panel) => {
      await signInOnPanel(panel, context, email);
      await setFreePages(email, 0);
    },
  });
  const remaining = panel.getByRole('status', { name: '剩餘額度' });

  const exhausted = panel.getByRole('group', { name: '額度已用完' });
  await expect(exhausted).toBeVisible();
  await expect(exhausted.getByRole('button', { name: '使用自備金鑰' })).toBeVisible();
  await expect(remaining).toHaveText('免費額度已用完');
  await expect(exhausted).toContainText('年繳 US$48・平均每月 US$4・省 20%');
  await expect(exhausted).toContainText('季繳 US$15・每 3 個月扣款');
  await expect(panel.getByRole('contentinfo').getByRole('button', { name: '查看方案' })).toBeVisible();
  await expect(panel.getByRole('button', { name: '翻譯此頁' })).toHaveCount(0);
  // 不是「翻譯失敗」：原文、kuromoji 推測的讀音與「未翻譯」
  const transcript = firstTranscript(panel);
  await expect(panel.getByText(/翻譯失敗/)).toHaveCount(0);
  await expect(transcript.locator('rt').first()).toBeVisible();
  await expect(transcript.getByText('未翻譯').first()).toBeVisible();

  // 沒開側邊欄的讀者看的是視窗右上角的全站狀態（#185）：紅色那列的「查看方案」打開帳號與訂閱頁（#213），說明用完了、可以訂閱
  const status = page.locator('[data-naruhodo-status]');
  await expect(status.getByText('免費額度用完了')).toBeVisible();
  const opened = context.waitForEvent('page');
  await status.getByRole('button', { name: '查看方案' }).click();
  const account = await opened;
  await expect.poll(() => account.url()).toBe(`chrome-extension://${extensionId}/settings.html?from=${tabId}#account`);
  await expect(account.getByRole('status').filter({ hasText: '免費額度已用完' })).toBeVisible();
  await expect(account.getByRole('region', { name: '訂閱' }).getByRole('button', { name: '訂閱年繳' })).toBeVisible();
});

test('刪除帳號：帳號頁的「刪除帳號」換到確認畫面 → 確定刪除 → 帳號頁是未登入，side panel 顯示「尚未登入」', async ({
  context,
  sw,
  extensionId,
  mockSite,
}, testInfo) => {
  const { panel } = await activateOnMockSite({ context, sw, extensionId, mockSite });
  const email = freshEmail(testInfo.workerIndex);
  await signInOnPanel(panel, context, email);
  const account = await openAccountFromSettings(panel, context);
  await account.getByRole('region', { name: '刪除帳號' }).getByRole('button', { name: '刪除帳號' }).click();

  const confirm = account.getByRole('region', { name: '刪除帳號' });
  await expect(confirm).toContainText(`確定要刪除 ${email} 的帳號？`);
  await confirm.getByRole('button', { name: '刪除帳號' }).click();

  // Worker 刪除成功 → 外掛清掉 session → 帳號頁是未登入，廣播之後 side panel 也是
  await expect(account.getByRole('button', { name: '登入' })).toBeVisible();
  await panel.getByRole('button', { name: '返回' }).click();
  await expect(panel.getByRole('group', { name: '尚未登入' })).toBeVisible();
});

// unit 測不到的：還登入著、同意的是舊版說明時，紅標籤帶著漫畫分頁打開 onboarding 的補同意畫面；side panel 說明卡寫進的同意
// 讓 SW 直接接著翻已啟動的分頁（Data Use Consent）。哪種狀態顯示哪張卡、從哪一步開始在 src/ui/view.test.ts、src/shared/onboarding.test.ts。
test('資料使用說明改版、還登入著：全站狀態的「查看」打開補同意畫面；side panel 的說明卡按同意就接著翻，不用重新登入', async ({
  context,
  sw,
  extensionId,
  mockSite,
}, testInfo) => {
  const email = freshEmail(testInfo.workerIndex);
  const { page, panel, tabId } = await activateOnMockSite({
    context,
    sw,
    extensionId,
    mockSite,
    beforeActivate: async (panel) => {
      await signInOnPanel(panel, context, email);
      // 同意的是上一版的說明
      await sw.evaluate(() => chrome.storage.local.set({ dataConsent: { hosted: 4 } }));
    },
  });

  const card = panel.getByRole('region', { name: '資料使用說明' });
  await expect(card.getByText('資料使用說明更新了，請再確認一次')).toBeVisible();
  // 這次改到的條目加螢光底（<mark>），讀者看得出改了哪裡
  await expect(card.locator('mark')).toHaveCount(1);
  await expect(card.locator('mark')).toContainText('朗讀');
  await expect(panel.getByText(/尚未登入/)).toHaveCount(0);

  const opened = context.waitForEvent('page');
  const status = page.locator('[data-naruhodo-status]');
  await expect(status.getByText('資料使用說明更新了')).toBeVisible();
  await status.getByRole('button', { name: '查看', exact: true }).click();
  const onboarding = await opened;
  await expect.poll(() => onboarding.url()).toBe(`chrome-extension://${extensionId}/onboarding.html?step=consent&from=${tabId}`);
  await expect(onboarding.getByRole('region', { name: '資料使用說明' }).getByText('資料使用說明更新了，請再確認一次')).toBeVisible();
  await expect(onboarding.getByRole('region', { name: '同意並登入' })).toHaveCount(0);
  await onboarding.close();

  await card.getByRole('button', { name: '同意並啟用翻譯' }).click();
  await expect(card).toHaveCount(0);
  await expect(firstTranscript(panel).getByText('早安！今天好早喔')).toBeVisible();
});
