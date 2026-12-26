import { describe, expect, it } from 'vitest';
import { anthropicEndpoint, gatewayProblem, workerGatewaySecrets } from './test-api-key.ts';

describe('anthropicEndpoint：本地開發與測試一律經 AI Gateway（ADR 0019）', () => {
  const GATEWAY = { NARUHODO_ANTHROPIC_BASE_URL: 'https://gw.example/acct/gw/anthropic/', NARUHODO_AIG_TOKEN: 'tok' };

  it('base URL 後面接 /v1/messages（結尾的斜線不重複），帶 cf-aig-authorization', () => {
    expect(anthropicEndpoint(GATEWAY)).toEqual({
      url: 'https://gw.example/acct/gw/anthropic/v1/messages',
      headers: { 'cf-aig-authorization': 'Bearer tok' },
    });
  });

  it('少了 base URL 或 token：報錯並指向設定文件，不默默改打 api.anthropic.com', () => {
    for (const env of [{ NARUHODO_AIG_TOKEN: 'tok' }, { NARUHODO_ANTHROPIC_BASE_URL: 'https://gw.example/anthropic' }, {}]) {
      expect(() => anthropicEndpoint(env)).toThrow(/docs\/agents\/testing\.md/);
    }
  });

  it('gatewayProblem：不分作業系統，兩個變數都在環境裡就是 undefined（直接用，不經 op run），缺哪個就說哪個', () => {
    expect(gatewayProblem(GATEWAY)).toBeUndefined();
    expect(gatewayProblem({ NARUHODO_AIG_TOKEN: 'tok' })).toContain('NARUHODO_ANTHROPIC_BASE_URL');
    expect(gatewayProblem({ NARUHODO_ANTHROPIC_BASE_URL: 'https://gw.example' })).toContain('NARUHODO_AIG_TOKEN');
    expect(gatewayProblem({ ...GATEWAY, NARUHODO_AIG_TOKEN: ' ' })).toContain('NARUHODO_AIG_TOKEN');
  });
});

describe('workerGatewaySecrets：本機 Worker 用同一個 gateway', () => {
  it('改成 Worker 的名字；沒設好就報錯', () => {
    expect(workerGatewaySecrets({ NARUHODO_ANTHROPIC_BASE_URL: 'https://gw.example/anthropic', NARUHODO_AIG_TOKEN: 'tok' })).toEqual({
      CLAUDE_API_BASE_URL: 'https://gw.example/anthropic',
      CLAUDE_AIG_TOKEN: 'tok',
    });
    expect(() => workerGatewaySecrets({})).toThrow('NARUHODO_AIG_TOKEN');
  });
});
