/**
 * 用 CDP 真的點外掛圖示（#428）：`Extensions.triggerAction` 走 Chrome 自己的 action，會給 activeTab、
 * 算使用者手勢（真正的側邊欄打得開），跟讀者點的一樣。瀏覽器啟動時帶 ALLOW_ICON_CLICK
 * （Chromium 159 走 --remote-debugging-port 時不帶也點得到，但這組 CDP 方法是用這個旗標開放的，不靠例外）。
 * browser test（browser/real-click.ts）與 debug 工具（scripts/debug-drive.ts）共用。
 */

export const ALLOW_ICON_CLICK = '--enable-unsafe-extension-debugging';

/** browser 層級的 CDP 連線。 */
export type Send = (method: string, params?: object) => Promise<any>;

/** 點網址是 url 的分頁上的外掛圖示。triggerAction 只收 type 是 tab 的 target，不是 page 的那個。 */
export async function clickExtensionIcon(send: Send, extensionId: string, url: string): Promise<void> {
  const { targetInfos } = (await send('Target.getTargets', { filter: [{ type: 'tab' }] })) as { targetInfos: { targetId: string; url: string }[] };
  const tabs = targetInfos.filter((t) => t.url === url);
  if (tabs.length !== 1) throw new Error(`網址是 ${url} 的分頁有 ${tabs.length} 個，不知道要點哪一個`);
  await send('Extensions.triggerAction', { id: extensionId, targetId: tabs[0]!.targetId });
}
