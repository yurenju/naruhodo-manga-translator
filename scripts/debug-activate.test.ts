import { describe, expect, it, vi } from 'vitest';
import { startByClick } from './debug-activate.ts';

describe('startByClick：debug:activate 先真的點圖示，不行才照以前的做法', () => {
  const setup = (click: () => Promise<void>) => ({ click, sendActivate: vi.fn(async () => {}), log: vi.fn<(text: string) => void>() });
  const unsupported = async () => {
    throw new Error("'Extensions.triggerAction' wasn't found");
  };

  it('點得到：不送 test:activate', async () => {
    const deps = setup(async () => {});

    expect(await startByClick({ ...deps, allSites: true })).toBe('clicked');
    expect(deps.sendActivate).not.toHaveBeenCalled();
  });

  it('這個 Chrome 不支援：印出原因，改送 test:activate', async () => {
    const deps = setup(unsupported);

    expect(await startByClick({ ...deps, allSites: true })).toBe('sent');
    expect(deps.sendActivate).toHaveBeenCalledOnce();
    expect(deps.log).toHaveBeenCalledWith(expect.stringContaining("'Extensions.triggerAction' wasn't found"));
  });

  it('外掛是讀者的權限：test:activate 拿不到 activeTab，不退回，直接報錯並說明原因', async () => {
    const deps = setup(unsupported);

    await expect(startByClick({ ...deps, allSites: false })).rejects.toThrow("'Extensions.triggerAction' wasn't found");
    expect(deps.sendActivate).not.toHaveBeenCalled();
  });
});
