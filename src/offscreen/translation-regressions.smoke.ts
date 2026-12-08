/**
 * 翻譯回歸測試集（#364）：每份修好的翻譯回報（`/fix-translation-report`）留下一筆案例，用真的 Claude API 把案例的句子
 * 重翻 N 次（預設 10），至少 M 次（預設 9）通過檢查才算通過。框架在 src/testing/translation-regression.ts。
 *
 * 加案例的規則（docs/agents/public-repo.md 的 Test strings）：
 * - 句子一律**改寫**：保持觸發那個錯的形狀、換掉字，名字也換成虛構的。不貼回報裡的原句，也不寫作品、網站名稱。
 * - 改寫句要先證明修正前會出錯，修正後 10 次至少 9 次通過。
 * - 檢查優先用關鍵字（mustInclude、mustExclude）；寫不出來才用 `{ kind: 'llm', criterion }` 讓 Claude 判斷。
 * - `source` 寫來源的 Discussion 編號。
 *
 * `npm run smoke` 才會跑，key 由 op run 從 1Password 放進環境變數；沒有 key 時跳過並印出「已跳過」（不能算通過）。key 不印出。
 * 每筆案例 10 次 ①，每次約 $0.0001。
 */
import { describe, expect, it } from 'vitest';
import { readTestApiKey, TEST_API_KEY_ENV } from '../testing/test-api-key.ts';
import { nodeClaudeDeps } from '../testing/node-claude.ts';
import { value } from '../testing/result.ts';
import { formatRegressionResult, runRegressionCase, type RegressionCase } from '../testing/translation-regression.ts';
import { createClaudeJudge } from './claude-judge.ts';
import { createClaudeTranslator } from './claude-translator.ts';

const CASES: RegressionCase[] = [
  {
    // 虛構、目前會通過的範例：證明框架能跑。之後修好的回報照這個樣子加在後面。
    name: '範例：人名照 Notes Entry 的譯名翻',
    line: { 原文: 'ナギサワ先輩、傘を忘れてますよ！', kind: 'balloon', orientation: 'vertical' },
    notes: [{ 原文: 'ナギサワ', 譯文: '凪澤', 類別: '人名' }],
    check: { kind: 'keywords', mustInclude: ['凪澤', '傘'], mustExclude: ['ナギサワ'] },
  },
];

const apiKey = readTestApiKey();
if (!apiKey) console.log(`已跳過：沒有 ${TEST_API_KEY_ENV}（用 npm run smoke 跑）`);

describe.skipIf(!apiKey)('翻譯回歸測試集（smoke）', () => {
  const translator = apiKey ? createClaudeTranslator(nodeClaudeDeps(apiKey)) : undefined;
  // LLM 判斷用：跟翻譯同一個模型
  const judge = apiKey ? createClaudeJudge(nodeClaudeDeps(apiKey)) : undefined;

  for (const regressionCase of CASES) {
    it(regressionCase.name, { timeout: 180_000 }, async () => {
      const result = await runRegressionCase(regressionCase, {
        translate: async (input) => {
          const item = (await value(translator!.translatePage(input))).items[0];
          return { 譯文: item?.譯文 ?? '', unreadable: item?.unreadable ?? false };
        },
        judge,
      });
      console.log(formatRegressionResult(regressionCase, result));
      expect(result.passCount).toBeGreaterThanOrEqual(result.minPass);
    });
  }
});
