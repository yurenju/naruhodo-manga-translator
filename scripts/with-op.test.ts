import { describe, expect, it } from 'vitest';
import { OP_ENV_FILE, opEnvProblem } from './with-op.ts';

const GATEWAY = 'NARUHODO_AIG_TOKEN=op://Dev/aig/credential\nNARUHODO_ANTHROPIC_BASE_URL=https://gateway.ai.cloudflare.com/v1/acct/gw/anthropic\n';

describe('opEnvProblem', () => {
  it('accepts op:// references for the key and the gateway token plus the gateway URL, quoted or not', () => {
    expect(opEnvProblem(`NARUHODO_ANTHROPIC_KEY=op://Private/claude-test-key/credential\n${GATEWAY}`)).toBeUndefined();
    expect(opEnvProblem(`# 開發用\r\nNARUHODO_ANTHROPIC_KEY='op://Dev/key/credential'\r\n${GATEWAY}`)).toBeUndefined();
  });

  it('a missing file names the path and shows all three lines', () => {
    const problem = opEnvProblem(undefined);
    expect(problem).toContain(OP_ENV_FILE);
    expect(problem).toContain('NARUHODO_ANTHROPIC_KEY=op://');
    expect(problem).toContain('NARUHODO_AIG_TOKEN=op://');
    expect(problem).toContain('NARUHODO_ANTHROPIC_BASE_URL=https://');
  });

  it('rejects a file without the key line, or with the key itself instead of a reference', () => {
    expect(opEnvProblem(`OTHER=op://a/b/c\n${GATEWAY}`)).toContain('NARUHODO_ANTHROPIC_KEY=op://');
    expect(opEnvProblem(`NARUHODO_ANTHROPIC_KEY=sk-ant-plain\n${GATEWAY}`)).toContain('NARUHODO_ANTHROPIC_KEY=op://');
  });

  it('local Claude calls go through the AI Gateway (ADR 0019): rejects a file without the gateway token reference or URL', () => {
    const key = 'NARUHODO_ANTHROPIC_KEY=op://Dev/key/credential\n';
    expect(opEnvProblem(key + 'NARUHODO_ANTHROPIC_BASE_URL=https://gw.example/anthropic\n')).toContain('NARUHODO_AIG_TOKEN=op://');
    expect(opEnvProblem(key + 'NARUHODO_AIG_TOKEN=plain-token\nNARUHODO_ANTHROPIC_BASE_URL=https://gw.example/anthropic\n')).toContain('NARUHODO_AIG_TOKEN=op://');
    expect(opEnvProblem(key + 'NARUHODO_AIG_TOKEN=op://Dev/aig/credential\n')).toContain('NARUHODO_ANTHROPIC_BASE_URL=https://');
  });
});
