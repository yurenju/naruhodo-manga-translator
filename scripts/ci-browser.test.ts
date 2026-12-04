import { describe, expect, it } from 'vitest';
import type { JSONReport } from '@playwright/test/reporter';
import { failedTests, pickRun, shardResults } from './ci-browser.ts';

describe('shardResults', () => {
  it('只看 browser 的 shard；全部 success 才算過', () => {
    const jobs = [
      { name: 'check', conclusion: 'skipped' },
      { name: 'browser (1)', conclusion: 'success' },
      { name: 'browser (2)', conclusion: 'failure' },
      { name: 'deploy-site', conclusion: 'skipped' },
    ];
    expect(shardResults(jobs)).toEqual({
      lines: ['browser (1)：success', 'browser (2)：failure'],
      passed: false,
    });
  });

  it('一份 shard 都沒有（例如 workflow 寫錯被跳過）不算過', () => {
    expect(shardResults([{ name: 'check', conclusion: 'success' }]).passed).toBe(false);
  });
});

describe('failedTests', () => {
  const result = (status: string, extra: object = {}) => ({ status, retry: 0, errors: [], attachments: [], ...extra });
  const report = {
    suites: [
      {
        title: 'overlay.spec.ts',
        file: 'overlay.spec.ts',
        specs: [{ title: '過了的', file: 'overlay.spec.ts', line: 10, tests: [{ status: 'expected', results: [result('passed')] }] }],
        suites: [
          {
            title: '翻頁',
            file: 'overlay.spec.ts',
            specs: [
              {
                title: '覆蓋層出現',
                file: 'overlay.spec.ts',
                line: 148,
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      result('failed', {
                        // CI 上的錯誤訊息帶 ANSI 顏色碼
                        errors: [{ message: '\u001b[31mError: 等不到覆蓋層\u001b[39m\n  at overlay.spec.ts:150' }],
                        attachments: [
                          { name: 'screenshot', path: '/home/runner/work/r/r/test-results/overlay-翻頁-覆蓋層出現/test-failed-1.png', contentType: 'image/png' },
                          { name: 'error-context', path: '/home/runner/work/r/r/test-results/overlay-翻頁-覆蓋層出現/error-context.md', contentType: 'text/markdown' },
                        ],
                      }),
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as unknown as JSONReport;

  it('列出失敗的測試：位置與標題、去掉顏色碼的錯誤、下載下來的 error-context.md 路徑', () => {
    expect(failedTests(report, 'C:/dl/browser-test-results-2')).toEqual([
      {
        title: 'overlay.spec.ts:148 › 翻頁 › 覆蓋層出現',
        error: 'Error: 等不到覆蓋層\n  at overlay.spec.ts:150',
        errorContext: 'C:/dl/browser-test-results-2/test-results/overlay-翻頁-覆蓋層出現/error-context.md',
      },
    ]);
  });
});

describe('pickRun', () => {
  const sha = 'abc123';

  it('挑出觸發之前還不存在、同一個 commit 的 run', () => {
    const runs = [
      { databaseId: 3, headSha: 'other' },
      { databaseId: 2, headSha: sha },
      { databaseId: 1, headSha: sha },
    ];
    expect(pickRun(runs, sha, new Set([1]))).toBe(2);
  });

  it('還沒出現就是 undefined：同一個 commit 之前觸發過的 run 不算', () => {
    const runs = [{ databaseId: 1, headSha: sha }];
    expect(pickRun(runs, sha, new Set([1]))).toBeUndefined();
  });
});
