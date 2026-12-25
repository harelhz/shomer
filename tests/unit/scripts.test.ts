import { describe, expect, it } from 'vitest';
import { difference } from '../../src/background/scripts';

describe('difference', () => {
  const script = { id: 'x', js: ['a.js'], matches: ['*://a.test/*'], runAt: 'document_start' as const };

  it('finds nothing to do for an unchanged script', () => {
    expect(difference({ ...script, excludeMatches: [] }, script)).toBeNull();
  });

  it('sends only what changed', () => {
    expect(difference(script, { ...script, excludeMatches: ['*://b.test/*'] })).toEqual({
      id: 'x',
      excludeMatches: ['*://b.test/*'],
    });
  });

  it('clears exclusions explicitly', () => {
    expect(difference({ ...script, excludeMatches: ['*://b.test/*'] }, script)).toEqual({
      id: 'x',
      excludeMatches: [],
    });
  });
});
