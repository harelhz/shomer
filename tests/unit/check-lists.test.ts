import { describe, expect, it } from 'vitest';
import { suspiciousLosses } from '../../scripts/check-lists';

const list = (network: number, cosmetic = 0) => ({ network, cosmetic, rules: 0, scriptlets: 0, unsupported: 0 });

describe('suspiciousLosses', () => {
  it('accepts normal changes and new lists', () => {
    expect(suspiciousLosses({ a: list(1000, 500) }, { a: list(900, 480), b: list(5) })).toEqual([]);
  });

  it('reports lists that shrank a lot, are empty or are gone', () => {
    const before = { a: list(1000), b: list(1000), c: list(1000) };
    expect(suspiciousLosses(before, { a: list(700), b: list(0) })).toEqual([
      'a went from 1000 to 700 filters',
      'b went from 1000 to 0 filters',
      'c went from 1000 to 0 filters',
    ]);
  });

  it('allows for the malware list, which changes all the time', () => {
    expect(suspiciousLosses({ urlhaus: list(2000) }, { urlhaus: list(800) })).toEqual([]);
    expect(suspiciousLosses({ urlhaus: list(2000) }, { urlhaus: list(0) })).toHaveLength(1);
  });
});
