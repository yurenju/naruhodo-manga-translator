import { describe, expect, it } from 'vitest';
import { createClaudeJudge } from './claude-judge.ts';
import { CLAUDE_MODEL, type ClaudeDeps } from './claude-translator.ts';

// 虛構的句子與名字（docs/agents/public-repo.md）
const question = { criterion: '人名要翻成凪澤', original: 'ナギサワ先輩！', translation: '凪澤學長！' };

function judgeWith(text: string, status = 200) {
  const sent: { url: string; init: RequestInit }[] = [];
  const deps: ClaudeDeps = {
    apiKey: 'sk-ant-test-1234',
    fetch: async (url, init) => {
      sent.push({ url, init });
      return new Response(JSON.stringify({ model: CLAUDE_MODEL, stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
    sleep: async () => {},
    now: () => 0,
  };
  return { judge: createClaudeJudge(deps), sent };
}

describe('createClaudeJudge（翻譯回歸測試集的 LLM 判斷）', () => {
  it('跟翻譯同一個模型與 endpoint，問題裡有原文、譯文與標準；回答 pass 就是通過', async () => {
    const { judge, sent } = judgeWith(JSON.stringify({ pass: true, reason: '有照譯名' }));

    expect(await judge(question)).toBe(true);
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!.init.body as string);
    expect(body.model).toBe(CLAUDE_MODEL);
    expect(JSON.stringify(body.messages)).toContain('ナギサワ先輩！');
    expect(JSON.stringify(body.messages)).toContain('凪澤學長！');
    expect(JSON.stringify(body.messages)).toContain('人名要翻成凪澤');
    expect((sent[0]!.init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-test-1234');
  });

  it('回答 pass: false 或回答讀不懂：不通過', async () => {
    expect(await judgeWith(JSON.stringify({ pass: false, reason: '人名沒照譯名' })).judge(question)).toBe(false);
    expect(await judgeWith('not json').judge(question)).toBe(false);
  });
});
