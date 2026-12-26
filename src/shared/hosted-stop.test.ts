import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOSTED_LAST_DAY, HOSTED_LAST_DAY_TEXT_EN, isHostedStopped, reminderDay } from './hosted-stop.ts';

const lastDay = { year: 2030, month: 1, day: 31 };

describe('停止日期', () => {
  it('最後一天的最後一刻還沒停止，隔天零點（當地時間）就停止', () => {
    expect(isHostedStopped(new Date(2030, 0, 31, 23, 59, 59, 999).getTime(), lastDay)).toBe(false);
    expect(isHostedStopped(new Date(2030, 1, 1).getTime(), lastDay)).toBe(true);
  });

  it('沒有指定時用共用的常數', () => {
    const { year, month, day } = HOSTED_LAST_DAY;
    expect(isHostedStopped(new Date(year, month - 1, day, 12).getTime())).toBe(false);
    expect(isHostedStopped(new Date(year, month - 1, day + 1, 12).getTime())).toBe(true);
  });
});

it('提醒的「一天」照當地時間換日', () => {
  const morning = new Date(2030, 0, 5, 0, 0, 1).getTime();
  expect(reminderDay(new Date(2030, 0, 5, 23, 59).getTime())).toBe(reminderDay(morning));
  expect(reminderDay(new Date(2030, 0, 6).getTime())).not.toBe(reminderDay(morning));
});

// 法律文件是手寫的 Markdown，引用不到常數：改了停止日期卻忘了改文件時，在這裡發現
it.each(['TERMS.md', 'PRIVACY.md'])('%s 寫的停止日期跟常數一致', (doc) => {
  const text = readFileSync(new URL(`../../${doc}`, import.meta.url), 'utf8');
  const dates = new Set(text.match(/\b[A-Z][a-z]+ \d{1,2}, \d{4}\b/g));
  expect([...dates]).toEqual([HOSTED_LAST_DAY_TEXT_EN]);
});
