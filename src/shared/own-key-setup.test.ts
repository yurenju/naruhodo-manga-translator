import { describe, expect, it } from 'vitest';
import type { TestConnectionResponse } from './messages.ts';
import { connectionProblem, setUpOwnKey } from './own-key-setup.ts';

const failed = (message: string): TestConnectionResponse => ({ ok: false, error: { kind: 'unexpected', name: 'Error', message } });

/** 假的 key store 與測試連線；tested 是測試連線當下存著的 key。 */
function setup(stored: string | undefined, connection: TestConnectionResponse) {
  const world = { stored, tested: undefined as string | undefined, activated: 0 };
  return {
    world,
    deps: {
      keys: {
        get: async () => world.stored,
        set: async (key: string) => void (world.stored = key),
        delete: async () => void (world.stored = undefined),
      },
      testConnection: async () => {
        world.tested = world.stored;
        return connection;
      },
      activate: async () => {
        world.activated++;
      },
    },
  };
}

const connected: TestConnectionResponse = { ok: true, model: 'claude' };

describe('「同意並儲存」', () => {
  it('連線成功：測試的是剛貼上的 key，存下來並改用自備金鑰', async () => {
    const { world, deps } = setup(undefined, connected);

    expect(await setUpOwnKey('  sk-ant-new ', deps)).toEqual({ ok: true });
    expect(world).toEqual({ stored: 'sk-ant-new', tested: 'sk-ant-new', activated: 1 });
  });

  it('連線失敗：回傳原因、不改用自備金鑰、不留下不能用的 key', async () => {
    const { world, deps } = setup(undefined, failed('Claude API 401：invalid x-api-key'));

    expect(await setUpOwnKey('sk-ant-bad', deps)).toEqual({ ok: false, problem: expect.stringContaining('這組 key 不能用') });
    expect(world).toMatchObject({ stored: undefined, activated: 0 });
  });

  it('連線失敗時原本存著的 key 放回去', async () => {
    const { world, deps } = setup('sk-ant-old', failed('Failed to fetch'));

    await setUpOwnKey('sk-ant-bad', deps);

    expect(world).toMatchObject({ stored: 'sk-ant-old', activated: 0 });
  });

  it('測試連線本身出錯（SW 剛好重新啟動）：也放回原本的 key 並回傳原因', async () => {
    const { world, deps } = setup('sk-ant-old', connected);

    const result = await setUpOwnKey('sk-ant-new', { ...deps, testConnection: () => Promise.reject(new Error('message channel closed')) });

    expect(result).toEqual({ ok: false, problem: expect.stringContaining('message channel closed') });
    expect(world).toMatchObject({ stored: 'sk-ant-old', activated: 0 });
  });

  it('沒貼新的 key：確認使用以前存著的那一組', async () => {
    const { world, deps } = setup('sk-ant-old', connected);

    expect(await setUpOwnKey('', deps)).toEqual({ ok: true });
    expect(world).toEqual({ stored: 'sk-ant-old', tested: 'sk-ant-old', activated: 1 });
  });
});

describe('連線失敗的原因', () => {
  it.each([
    ['Claude API 401：invalid x-api-key', '這組 key 不能用'],
    ['Claude API 400：Your credit balance is too low to access the Anthropic API.', '帳戶餘額不足'],
    ['Claude API 400：This API key is not scoped to a workspace, so this request must include the header', '沒有指定 workspace'],
    ['Failed to fetch', '連不上 Anthropic'],
    ['Claude API 529：Overloaded', '連線失敗：Claude API 529：Overloaded'],
  ])('%s → %s', (message, expected) => {
    expect(connectionProblem(message)).toContain(expected);
  });
});
