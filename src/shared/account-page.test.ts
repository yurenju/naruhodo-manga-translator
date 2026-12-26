import { expect, it } from 'vitest';
import { accountPath, accountRequest } from './account-page.ts';

it('帳號與訂閱是設定頁的子畫面（#326），帶著漫畫分頁時讀得回去；右鍵直接打開的沒有', () => {
  expect(accountPath(12)).toBe('settings.html?from=12#account');
  expect(accountPath()).toBe('settings.html#account');
  expect(accountRequest('?from=12')).toEqual({ from: 12 });
  expect(accountRequest('')).toEqual({});
  expect(accountRequest('?from=x')).toEqual({});
});
