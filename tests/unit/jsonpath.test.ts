import { describe, expect, it } from 'vitest';
import { JsonPath } from '../../src/scriptlets/jsonpath';

function edit(query: string, value: unknown): unknown {
  const path = JsonPath.parse(query);
  if (!path) throw new Error(`Bad query: ${query}`);
  const copy = structuredClone(value);
  path.apply(copy);
  return copy;
}

describe('JsonPath', () => {
  it('deletes keys, array items and recursive matches', () => {
    expect(edit('.a.b', { a: { b: 1, c: 2 } })).toEqual({ a: { c: 2 } });
    expect(edit('$.list[0]', { list: [1, 2] })).toEqual({ list: [2] });
    expect(edit('.list[-1]', { list: [1, 2] })).toEqual({ list: [1] });
    expect(edit('..ad', { ad: 1, x: [{ ad: 2, y: 3 }] })).toEqual({ x: [{ y: 3 }] });
  });

  it('removes the array items a filter selects', () => {
    const feed = { contents: [{ video: 1 }, { adSlot: {} }, { video: 2 }, { adSlot: {} }] };
    expect(edit('..contents.*[?.adSlot]', feed)).toEqual({ contents: [{ video: 1 }, { video: 2 }] });
  });

  it('compares values in filters', () => {
    const rows = { rows: [{ t: 'ads' }, { t: 'news' }, { t: 'adverts' }] };
    expect(edit('.rows.*[?.t=="ads"]', rows)).toEqual({ rows: [{ t: 'news' }, { t: 'adverts' }] });
    expect(edit('.rows.*[?.t^="ad"]', rows)).toEqual({ rows: [{ t: 'news' }] });
    expect(edit('.rows.*[?.t=/^ad/]', rows)).toEqual({ rows: [{ t: 'news' }] });
    expect(edit('.rows.*[?!.missing]', rows)).toEqual({ rows: [] });
  });

  it('matches keys by regular expression', () => {
    expect(edit('$./^adv_/', { adv_a: 1, adv_b: 2, keep: 3 })).toEqual({ keep: 3 });
  });

  it('assigns, merges and replaces', () => {
    expect(edit('.ads=false', { ads: true })).toEqual({ ads: false });
    expect(edit('.client+={"screen":"X"}', { client: { a: 1 } })).toEqual({ client: { a: 1, screen: 'X' } });
    expect(edit('.ref=repl({"regex":"#.*$","replacement":"#y"})', { ref: 'u#x' })).toEqual({ ref: 'u#y' });
  });

  it('chains filters on an object, as the YouTube filters do', () => {
    const query =
      '[?.attestationRequest][?.context.client.userAgent*="channel"].context.client[?.clientName=="WEB"]+={"clientScreen":"CHANNEL"}';
    const request = (clientName: string) => ({
      attestationRequest: {},
      context: { client: { userAgent: 'x; channel', clientName } },
    });
    expect(edit(query, request('WEB'))).toMatchObject({ context: { client: { clientScreen: 'CHANNEL' } } });
    expect(edit(query, request('TV'))).toEqual(request('TV'));
  });

  it('reports whether anything matched, and whether a query writes', () => {
    expect(JsonPath.parse('.a')?.apply({ b: 1 })).toBe(false);
    expect(JsonPath.parse('.a')?.assigns).toBe(false);
    expect(JsonPath.parse('.a=1')?.assigns).toBe(true);
  });

  it('rejects malformed queries', () => {
    for (const q of ['', '.', '.a[', '.a[?.b', '.a=nope', 'alert(1)']) expect(JsonPath.parse(q), q).toBeNull();
  });
});
