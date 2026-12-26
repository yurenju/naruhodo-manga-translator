import { describe, expect, it } from 'vitest';
import { onboardingQuery, onboardingRequest, parseProgress, startStep } from './onboarding.ts';

const signedOut = { signedIn: false, consented: false };
const ready = { signedIn: true, consented: true };

describe('onboarding 從哪一步開始', () => {
  it('回到停下來的那一步；設定完成後自己打開的從說明開始', () => {
    expect(startStep('intro', signedOut)).toBe('intro');
    expect(startStep('ownKey', signedOut)).toBe('ownKey');
    expect(startStep('done', signedOut)).toBe('intro');
  });

  it('更新前停在登入或選擇方案的讀者從說明開始，不管登入了沒', () => {
    expect(startStep(parseProgress('signIn'), signedOut)).toBe('intro');
    expect(startStep(parseProgress('plan'), ready)).toBe('intro');
  });

  it('沒有值、不認得的值當作設定完成', () => {
    expect(parseProgress(undefined)).toBe('done');
    expect(parseProgress('done')).toBe('done');
  });
});

describe('從漫畫或側邊欄打開，只處理一件事', () => {
  it('設定 API Key：不管做到哪一步都直接到那一步', () => {
    expect(startStep('done', ready, 'ownKey')).toBe('ownKey');
    expect(startStep('intro', signedOut, 'ownKey')).toBe('ownKey');
  });

  it('內建翻譯的現有帳號：沒登入先登入，只差同意就只補同意，都好了直接「回到漫畫」', () => {
    expect(startStep('done', signedOut, 'signIn')).toBe('signIn');
    expect(startStep('done', { signedIn: true, consented: false }, 'consent')).toBe('consent');
    expect(startStep('done', ready, 'signIn')).toBe('return');
    expect(startStep('done', ready, 'consent')).toBe('return');
  });

  it('網址帶著要跳的步驟與漫畫的分頁', () => {
    expect(onboardingRequest('?step=signIn')).toEqual({ step: 'signIn' });
    expect(onboardingRequest('?step=consent&from=3')).toEqual({ step: 'consent', from: 3 });
    expect(onboardingRequest('?step=nope&from=x')).toEqual({});
  });

  it('組出來的網址讀得回去', () => {
    expect(onboardingRequest(onboardingQuery('ownKey', 7))).toEqual({ step: 'ownKey', from: 7 });
  });
});
