import { expect, it } from 'vitest';
import { HOSTED_LAST_DAY } from '../shared/hosted-stop.ts';
import { claimHostedStopReminder, remindsHostedStop } from './hosted-stop-reminder.ts';

function memoryStore() {
  let day: unknown;
  return {
    get: async () => day,
    set: async (next: string) => {
      day = next;
    },
  };
}

const at = (day: number, hour: number) => new Date(2030, 0, day, hour).getTime();

it('一天只提醒一次，隔天再提醒', async () => {
  const store = memoryStore();
  expect(await claimHostedStopReminder(at(5, 9), store)).toBe(true);
  expect(await claimHostedStopReminder(at(5, 23), store)).toBe(false);
  expect(await claimHostedStopReminder(at(6, 0), store)).toBe(true);
});

it('兩個分頁同時翻好：只有一個提醒', async () => {
  const store = memoryStore();
  expect(await Promise.all([claimHostedStopReminder(at(5, 9), store), claimHostedStopReminder(at(5, 9), store)])).toEqual([true, false]);
});

it('只提醒用內建翻譯的讀者，停止之後不再提醒', () => {
  const day = (offset: number) => new Date(HOSTED_LAST_DAY.year, HOSTED_LAST_DAY.month - 1, HOSTED_LAST_DAY.day + offset, 12).getTime();
  expect(remindsHostedStop('hosted', day(0))).toBe(true);
  expect(remindsHostedStop('hosted', day(1))).toBe(false);
  expect(remindsHostedStop('ownKey', day(0))).toBe(false);
});
