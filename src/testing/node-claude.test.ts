import { afterEach, describe, expect, it, vi } from 'vitest';
import { postMessages, type ClaudeDeps } from '../offscreen/claude-translator.ts';
import { nodeClaudeDeps } from './node-claude.ts';

describe('nodeClaudeDeps：Node 上呼叫 Claude 送到哪裡', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('沒設 gateway：報錯，不默默改打 api.anthropic.com（Docker Sandbox 裡會被換成訂閱憑證）', () => {
    vi.stubEnv('NARUHODO_ANTHROPIC_BASE_URL', '');
    expect(() => nodeClaudeDeps()).toThrow('NARUHODO_ANTHROPIC_BASE_URL');
  });

  it('設了：送到 gateway 的 /v1/messages，只帶 cf-aig-authorization，沒有 x-api-key', async () => {
    vi.stubEnv('NARUHODO_ANTHROPIC_BASE_URL', 'https://gw.example/v1/acct/gw/anthropic');
    vi.stubEnv('NARUHODO_AIG_TOKEN', 'placeholder');
    const fetchImpl = vi.fn<ClaudeDeps['fetch']>(async () => Response.json({ model: 'm', content: [] }));

    await postMessages(nodeClaudeDeps(fetchImpl), {});

    const [url, init] = fetchImpl.mock.calls[0]!;
    const headers = new Headers(init.headers);
    expect(url).toBe('https://gw.example/v1/acct/gw/anthropic/v1/messages');
    expect(headers.get('cf-aig-authorization')).toBe('Bearer placeholder');
    expect(headers.has('x-api-key')).toBe(false);
  });
});
