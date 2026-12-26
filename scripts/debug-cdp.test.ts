import { describe, expect, it } from 'vitest';
import { evalInExtensionsPage, type Cdp } from './debug-cdp.ts';

/**
 * 假的 CDP：剛開的分頁先是 about:blank，問過 blankFor 次之後才換成要開的頁面。跟真的 Chromium 一樣，
 * 還是 about:blank 時送的非同步程式，會在換頁時丟出 Execution context was destroyed。
 */
function fakeCdp(blankFor: number) {
  let evaluated = 0;
  const bodies: string[] = [];
  const closed: string[] = [];
  const send = async (method: string, params: Record<string, unknown> = {}) => {
    if (method === 'Target.createTarget') return { targetId: 't1' };
    if (method === 'Target.attachToTarget') return { sessionId: 's1' };
    if (method === 'Target.closeTarget') return void closed.push(String(params.targetId));
    const expression = String(params.expression);
    const loaded = ++evaluated > blankFor;
    if (!expression.includes('BODY')) return { result: { value: loaded } };
    bodies.push(expression);
    if (!loaded) throw new Error('Execution context was destroyed.');
    return { result: { value: 'done' } };
  };
  return { cdp: { send } as unknown as Cdp, bodies, closed };
}

describe('evalInExtensionsPage', () => {
  it('分頁還是 about:blank 時不送程式，等 chrome://extensions 載好才執行一次', async () => {
    const { cdp, bodies, closed } = fakeCdp(2);

    expect(await evalInExtensionsPage(cdp, 'return "BODY";', '失敗')).toBe('done');
    expect(bodies).toHaveLength(1);
    expect(closed).toEqual(['t1']);
  });
});
