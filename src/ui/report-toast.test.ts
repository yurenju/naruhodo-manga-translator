import { describe, expect, it, vi } from 'vitest';
import type { PageView } from '../shared/messages.ts';
import { problemReport, type ProblemReportResult } from '../shared/problem-report.ts';
import { balloon, page, reportInput } from '../testing/problem-report-fixtures.ts';
import { recopyReport, reportLine, reportToastText, type ReportActions } from './report-toast.ts';

const line = { pageHash: 'h1', lineId: 'b2' };
const onScreen = () => [page('h1', { balloons: [balloon(1, 'あめがふる', '下雨了'), balloon(2, 'かさはある', '有傘嗎')], looseText: [] }), page('h2', { balloons: [], looseText: [] })];

/** container 的替身：build 用當下的 pages 組報告（跟 sidepanel/main.tsx 一樣），write、open 記下被叫了幾次。 */
function fakeActions(pages: () => PageView[], { written = true, pending = false } = {}) {
  const copied: string[] = [];
  const build = (reported: typeof line): ProblemReportResult | Promise<ProblemReportResult> => {
    const result = problemReport(reportInput(pages(), { reported }));
    return pending ? Promise.resolve(result) : result;
  };
  const actions = {
    build,
    write: vi.fn((text: string) => {
      copied.push(text);
      return Promise.resolve(written);
    }),
    open: vi.fn(),
  } satisfies ReportActions;
  return { actions, copied };
}

describe('按旗子', () => {
  it('預先資料備好時，呼叫的當下就寫剪貼簿（中間沒有 await）；寫進去了才開回報表單', async () => {
    const { actions, copied } = fakeActions(onScreen);

    const result = reportLine(line, '右頁第 2 句', actions);
    // 還沒 await：剪貼簿已經寫了，分頁還沒開
    expect(actions.write).toHaveBeenCalledTimes(1);
    expect(actions.open).not.toHaveBeenCalled();

    const toast = await result;
    expect(toast).toEqual({ state: 'copied', where: '右頁第 2 句', text: copied[0] });
    expect(copied[0]).toContain('"original":"かさはある"');
    expect(actions.open).toHaveBeenCalledTimes(1);
    expect(reportToastText(toast)).toBe('右頁第 2 句的報告已複製。請貼到 GitHub 表單第一個「報告」欄位。');
  });

  it('預先資料還沒拿到時，等 SW 回來再寫，一樣成功', async () => {
    const { actions } = fakeActions(onScreen, { pending: true });

    expect(await reportLine(line, '右頁第 2 句', actions)).toMatchObject({ state: 'copied' });
    expect(actions.open).toHaveBeenCalledTimes(1);
  });

  it('剪貼簿寫不進去：紅色 toast、不開分頁', async () => {
    const { actions } = fakeActions(onScreen, { written: false });

    const toast = await reportLine(line, '右頁第 2 句', actions);
    expect(toast).toEqual({ state: 'failed' });
    expect(actions.open).not.toHaveBeenCalled();
    expect(reportToastText(toast)).toBe('沒辦法複製報告，所以還沒打開回報表單。請再按一次那一句的旗子。');
  });

  it('那一句已經不在畫面上（lineGone）：紅色 toast，不寫剪貼簿也不開分頁', async () => {
    const { actions } = fakeActions(() => [page('h2', { balloons: [], looseText: [] })]);

    expect(await reportLine(line, undefined, actions)).toEqual({ state: 'failed' });
    expect(actions.write).not.toHaveBeenCalled();
    expect(actions.open).not.toHaveBeenCalled();
  });
});

describe('再複製一次', () => {
  it('按完旗子後那一頁從畫面上消失（網站把頁面蓋掉），仍然複製出同一份報告，不是 lineGone，也不開分頁', async () => {
    let pages = onScreen();
    const { actions, copied } = fakeActions(() => pages);
    const toast = await reportLine(line, '右頁第 2 句', actions);
    if (toast.state === 'failed') throw new Error('第一次就沒複製成功');

    pages = pages.filter((p) => p.pageHash !== 'h1');
    const again = await recopyReport(toast, actions.write);

    expect(again).toEqual({ state: 'recopied', where: '右頁第 2 句', text: toast.text });
    expect(copied).toEqual([toast.text, toast.text]);
    expect(actions.open).toHaveBeenCalledTimes(1);
    expect(reportToastText(again)).toBe('已再複製一次右頁第 2 句的報告。回到 GitHub 分頁貼上就好。');
  });

  it('寫不進去：換成紅色 toast', async () => {
    const write = vi.fn(() => Promise.resolve(false));

    expect(await recopyReport({ state: 'copied', where: '左頁第 1 句', text: '報告' }, write)).toEqual({ state: 'failed' });
  });
});
