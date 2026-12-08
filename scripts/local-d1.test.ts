import { describe, expect, it } from 'vitest';
import { persistToDir } from './local-d1.ts';

describe('persistToDir', () => {
  it('picks the --persist-to directory out of the arguments meant for wrangler dev', () => {
    expect(persistToDir(['--port', '8788', '--persist-to', 'C:/tmp/d1', '--ip', '127.0.0.1'])).toBe('C:/tmp/d1');
  });

  it('nothing when wrangler dev keeps its default database', () => {
    expect(persistToDir(['--port', '8788'])).toBeUndefined();
  });

  it('also understands the --persist-to=<dir> form', () => {
    expect(persistToDir(['--persist-to=C:/tmp/d1', '--port', '8788'])).toBe('C:/tmp/d1');
  });
});
