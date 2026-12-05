/**
 * 翻譯回歸測試集（src/testing/translation-regression.ts）的 LLM 判斷：關鍵字寫不出來的案例，問 Claude 譯文是否符合標準。
 * 跟翻譯同一個模型、同一個 endpoint 與 header（claude-translator.ts 的 postMessages），只回 pass 與一句理由。
 */
import { CLAUDE_MODEL } from '../shared/claude-request.ts';
import { postMessages, type ClaudeDeps } from './claude-translator.ts';

export interface JudgeQuestion {
  /** 一句話寫清楚對的譯文要做到什麼。 */
  criterion: string;
  original: string;
  translation: string;
}

function judgeRequest({ criterion, original, translation }: JudgeQuestion) {
  return {
    model: CLAUDE_MODEL,
    max_tokens: 512,
    thinking: { type: 'disabled' },
    messages: [
      {
        role: 'user',
        content: `日文原文：${original}\n中文譯文：${translation}\n\n這個譯文是否符合下面的標準？只看這個標準，不評其他地方。\n標準：${criterion}`,
      },
    ],
    output_config: {
      effort: 'low',
      format: {
        type: 'json_schema',
        schema: { type: 'object', properties: { pass: { type: 'boolean' }, reason: { type: 'string' } }, required: ['pass', 'reason'], additionalProperties: false },
      },
    },
  };
}

/** 回答讀不懂（不是 JSON、沒有 pass）就算不通過。 */
function judgePassed(text: string | undefined): boolean {
  try {
    const answer = JSON.parse(text ?? '') as { pass?: unknown };
    return answer.pass === true;
  } catch {
    return false;
  }
}

export function createClaudeJudge(deps: ClaudeDeps): (question: JudgeQuestion) => Promise<boolean> {
  return async (question) => {
    const json = await postMessages(deps, judgeRequest(question));
    return judgePassed(json.content.find((b) => b.type === 'text')?.text);
  };
}
