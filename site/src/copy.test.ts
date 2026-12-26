import { describe, expect, it } from 'vitest';
import { HOSTED_LAST_DAY, HOSTED_LAST_DAY_TEXT } from '../../src/shared/hosted-stop.ts';
import { copy } from './copy.ts';
import { LOCALES } from './locale.ts';

describe('網站文案（#413：只支援自備 API Key）', () => {
  it.each(LOCALES)('%s：除了公告，沒有價格、訂閱、註冊或免費額度', (locale) => {
    const { announcement: _, legal, ...rest } = copy[locale];
    expect(JSON.stringify({ ...rest, legal: { ...legal, refund: '' } })).not.toMatch(/訂閱|註冊帳號|免費|額度|付款|退款|不會再算|subscri|sign up|free page|quota|payment|pricing/i);
  });

  it.each(LOCALES)('%s：說明要有 Claude API Key、先在 Anthropic 儲值、Naruhodo 用這組 key 翻譯', (locale) => {
    const text = JSON.stringify(copy[locale].apiKey);
    for (const word of ['Claude API Key', 'Anthropic', 'Naruhodo', 'US$5']) expect(text).toContain(word);
  });
});

describe('公告', () => {
  it('日期跟外掛的停止日期是同一個', () => {
    expect(copy['zh-tw'].announcement.body.join('')).toContain(`在 ${HOSTED_LAST_DAY_TEXT}停止免費試用與訂閱服務`);
    const english = new Date(Date.UTC(HOSTED_LAST_DAY.year, HOSTED_LAST_DAY.month - 1, HOSTED_LAST_DAY.day)).toLocaleDateString('en-US', { timeZone: 'UTC', dateStyle: 'long' });
    expect(copy.en.announcement.body.join('')).toContain(english);
  });
});
