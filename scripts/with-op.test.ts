import { afterEach, describe, expect, it, vi } from 'vitest';
import { OP_ENV_FILE, opEnvProblem, readyOrRerunUnderOp, UNDER_OP_ENV } from './with-op.ts';

const TOKEN = 'NARUHODO_AIG_TOKEN=op://Dev/aig/credential\n';
const URL_LINE = 'NARUHODO_ANTHROPIC_BASE_URL=https://gateway.ai.cloudflare.com/v1/acct/gw/anthropic\n';

describe('opEnvProblem', () => {
  it('accepts an op:// reference for the gateway token plus the gateway URL, quoted or not', () => {
    expect(opEnvProblem(TOKEN + URL_LINE)).toBeUndefined();
    expect(opEnvProblem(`# 開發用\r\nNARUHODO_AIG_TOKEN='op://Dev/aig/credential'\r\n${URL_LINE}`)).toBeUndefined();
  });

  it('a missing file names the path and shows both lines; the Anthropic key is not one of them (ADR 0020)', () => {
    const problem = opEnvProblem(undefined);
    expect(problem).toContain(OP_ENV_FILE);
    expect(problem).toContain('NARUHODO_AIG_TOKEN=op://');
    expect(problem).toContain('NARUHODO_ANTHROPIC_BASE_URL=https://');
    expect(problem).not.toContain('NARUHODO_ANTHROPIC_KEY');
  });

  it('rejects a file without the token line, or with the token itself instead of a reference', () => {
    expect(opEnvProblem(`OTHER=op://a/b/c\n${URL_LINE}`)).toContain('NARUHODO_AIG_TOKEN=op://');
    expect(opEnvProblem(`NARUHODO_AIG_TOKEN=plain-token\n${URL_LINE}`)).toContain('NARUHODO_AIG_TOKEN=op://');
  });

  it('local Claude calls go through the AI Gateway (ADR 0019): rejects a file without the gateway URL', () => {
    expect(opEnvProblem(TOKEN)).toContain('NARUHODO_ANTHROPIC_BASE_URL=https://');
  });
});

describe('readyOrRerunUnderOp', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('nothing missing: run as is, without op', () => {
    expect(readyOrRerunUnderOp(undefined, ['must-not-run'])).toBe(true);
  });

  it('still missing under op run: an error, not another rerun', () => {
    vi.stubEnv(UNDER_OP_ENV, '1');
    expect(() => readyOrRerunUnderOp('沒有 X', ['must-not-run'])).toThrow('沒有 X');
  });
});
