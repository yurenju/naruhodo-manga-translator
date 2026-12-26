/**
 * worker/wrangler.jsonc 的 vars 與 bindings 不會從最上層繼承，每個 env 各寫一次。Worker 合併到 main 就自動部署（ADR 0008），
 * 在 env.dev 加了設定卻忘了加到最上層（production），部署會成功，執行時才出錯，所以在這裡檢查。
 */
import { experimental_readRawConfig } from 'wrangler';
import { describe, expect, it } from 'vitest';
import { MONTHLY_PAGES } from '../src/shared/hosted-api.ts';

const { rawConfig } = experimental_readRawConfig({ config: 'worker/wrangler.jsonc' });

/** 只給本機用的 vars：production 不能有。 */
const DEV_ONLY_VARS = ['FAKE_MAIL', 'DEV_ENDPOINTS'];

/** 本機的 Worker 經 AI Gateway 呼叫 Claude（ADR 0019）；production 直接打 api.anthropic.com，不能有這兩個名字。 */
const GATEWAY_SECRETS = ['CLAUDE_API_BASE_URL', 'CLAUDE_AIG_TOKEN'];

const names = (items: { binding?: string; name?: string }[] | undefined) => (items ?? []).map((i) => i.binding ?? i.name ?? '').sort((a, b) => a.localeCompare(b));

describe('worker/wrangler.jsonc', () => {
  it('env.dev 的 vars，production 都有（只給本機用的除外）', () => {
    const dev = Object.keys(rawConfig.env?.dev?.vars ?? {}).filter((name) => !DEV_ONLY_VARS.includes(name));

    expect(Object.keys(rawConfig.vars ?? {})).toEqual(expect.arrayContaining(dev));
  });

  it('production 沒有只給本機用的 vars', () => {
    for (const name of DEV_ONLY_VARS) expect(rawConfig.vars ?? {}).not.toHaveProperty(name);
  });

  it('env.dev 一定要有 AI Gateway 的設定，production 完全沒有（ADR 0019）', () => {
    expect(rawConfig.env?.dev?.secrets?.required ?? []).toEqual(expect.arrayContaining(GATEWAY_SECRETS));
    for (const name of GATEWAY_SECRETS) {
      expect(rawConfig.vars ?? {}).not.toHaveProperty(name);
      expect(rawConfig.secrets?.required ?? []).not.toContain(name);
    }
  });

  it('env.dev 不要求 CLAUDE_API_KEY：Anthropic key 由 gateway 保管（ADR 0020）', () => {
    expect(rawConfig.env?.dev?.secrets?.required ?? []).not.toContain('CLAUDE_API_KEY');
  });

  it('每個 env 的 D1 與頻率限制 bindings 都一樣', () => {
    for (const env of Object.values(rawConfig.env ?? {}) as (typeof rawConfig)[]) {
      expect(names(env.d1_databases)).toEqual(names(rawConfig.d1_databases));
      expect(names(env.ratelimits)).toEqual(names(rawConfig.ratelimits));
    }
  });

  it('每個 env 的 Monthly Page Limit 都是 3,000 頁，跟外掛文案用的 MONTHLY_PAGES 一致（ADR 0012）', () => {
    const limits = [rawConfig, ...(Object.values(rawConfig.env ?? {}) as (typeof rawConfig)[])].map((env) => env.vars?.MONTHLY_PAGE_LIMIT);

    expect(limits).toEqual(limits.map(() => '3000'));
    expect(MONTHLY_PAGES).toBe(3000);
  });
});
