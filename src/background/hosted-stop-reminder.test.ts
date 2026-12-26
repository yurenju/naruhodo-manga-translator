import { expect, it } from 'vitest';
import { claimHostedStopReminder } from './hosted-stop-reminder.ts';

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
