import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeClaudeDeps } from './node-claude.ts';

describe('nodeClaudeDeps：Node 上呼叫 Claude 送到哪裡', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('沒設 gateway：報錯，不默默改打 api.anthropic.com（Docker Sandbox 裡會被換成訂閱憑證）', () => {
    vi.stubEnv('NARUHODO_ANTHROPIC_BASE_URL', '');
    expect(() => nodeClaudeDeps('k')).toThrow('NARUHODO_ANTHROPIC_BASE_URL');
  });

  it('設了：送到 gateway 的 /v1/messages，帶 cf-aig-authorization（Docker Sandbox 的 proxy 只在這裡換 key）', () => {
    vi.stubEnv('NARUHODO_ANTHROPIC_BASE_URL', 'https://gw.example/v1/acct/gw/anthropic');
    vi.stubEnv('NARUHODO_AIG_TOKEN', 'placeholder');
    expect(nodeClaudeDeps('k').endpoint).toEqual({
      url: 'https://gw.example/v1/acct/gw/anthropic/v1/messages',
      headers: { 'cf-aig-authorization': 'Bearer placeholder' },
    });
  });
});
