import { afterEach, describe, expect, it, vi } from 'vitest';
import { anthropicEndpoint, gatewayProblem, localClaudeMissing, readTestApiKey, workerGatewaySecrets } from './test-api-key.ts';

describe('readTestApiKey', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reads NARUHODO_ANTHROPIC_KEY (op run puts it there), trimmed', () => {
    vi.stubEnv('NARUHODO_ANTHROPIC_KEY', ' sk-ant-from-op \n');
    expect(readTestApiKey()).toBe('sk-ant-from-op');
  });

  it('has no fallback: without the variable there is no key', () => {
    vi.stubEnv('NARUHODO_ANTHROPIC_KEY', '');
    // 比較布林值：失敗時 vitest 才不會把讀到的 key 印出來
    expect(readTestApiKey() === undefined).toBe(true);
  });
});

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

  it('gatewayProblem：設好了是 undefined，缺哪個就說哪個', () => {
    expect(gatewayProblem(GATEWAY)).toBeUndefined();
    expect(gatewayProblem({ NARUHODO_AIG_TOKEN: 'tok' })).toContain('NARUHODO_ANTHROPIC_BASE_URL');
    expect(gatewayProblem({ NARUHODO_ANTHROPIC_BASE_URL: 'https://gw.example' })).toContain('NARUHODO_AIG_TOKEN');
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

describe('localClaudeMissing：不分作業系統，三個變數都在環境裡就直接用，少一個就改走 op run', () => {
  const ALL = { NARUHODO_ANTHROPIC_KEY: 'k', NARUHODO_AIG_TOKEN: 'tok', NARUHODO_ANTHROPIC_BASE_URL: 'https://gw.example/anthropic' };

  it('三個都有：undefined', () => {
    expect(localClaudeMissing(ALL)).toBeUndefined();
  });

  it('少任何一個：說出少了哪個', () => {
    for (const name of Object.keys(ALL)) expect(localClaudeMissing({ ...ALL, [name]: '' })).toContain(name);
  });
});
