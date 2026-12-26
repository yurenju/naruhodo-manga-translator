import { describe, expect, it } from 'vitest';
import { hostedProblem } from './onboarding-step.ts';

const ready = { stopped: false, signedIn: true, consented: true };

describe('內建翻譯為什麼翻不了（點圖示、狀態面板）', () => {
  it('停止日期之前、登入而且同意了：沒卡住', () => {
    expect(hostedProblem(ready)).toBeUndefined();
  });

  it('沒登入：設定 API Key，不請他註冊或登入', () => {
    expect(hostedProblem({ ...ready, signedIn: false })).toBe('ownKey');
    expect(hostedProblem({ ...ready, signedIn: false, consented: false })).toBe('ownKey');
  });

  it('還登入著、只是沒同意（資料使用說明改版了）：只補同意', () => {
    expect(hostedProblem({ ...ready, consented: false })).toBe('consent');
  });

  it('過了停止日期：不管登入、同意了沒都是已停止', () => {
    expect(hostedProblem({ ...ready, stopped: true })).toBe('hostedStopped');
    expect(hostedProblem({ stopped: true, signedIn: false, consented: false })).toBe('hostedStopped');
  });
});
