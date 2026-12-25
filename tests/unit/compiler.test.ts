import { describe, expect, it } from 'vitest';
import { collectFacts, compileFilterList, isBlockedIn } from '../../src/shared/filters/compiler';

const LIST = `
[Adblock Plus 2.0]
! Title: test
||ads.example.com^
||tracker.example.net^$third-party
||ads.example.com/banner.js$script,badfilter
||removed.example^
||removed.example^$badfilter
@@||ads.example.com/allowed.js$script
##.ad
example.com##.local-ad
example.com##+js(set-constant, adblock, false)
example.com##+js(not-a-real-scriptlet)
||x.com^$popup
@@||nohide.com^$generichide
`;

describe('compileFilterList', () => {
  const result = compileFilterList(LIST, { collectUnsupported: true });

  it('produces network rules and honours $badfilter', () => {
    const domains = result.rules.flatMap((r) => r.condition.requestDomains ?? []);
    expect(domains).toContain('ads.example.com');
    expect(domains).not.toContain('removed.example');
  });

  it('builds the cosmetic bundle', () => {
    expect(result.cosmetic.lowly['.ad']).toEqual(['.ad']);
    expect(result.cosmetic.specific['example.com']).toEqual(['.local-ad']);
    expect(result.cosmetic.generichide).toEqual(['nohide.com']);
  });

  it('builds the scriptlet bundle with canonical names', () => {
    expect(result.scriptlets.entries['example.com']).toEqual([['set-constant', 'adblock', 'false']]);
  });

  it('reports what it could not convert, with line numbers', () => {
    expect(result.unsupportedLines.map((u) => u.reason)).toEqual(['scriptlet:not-a-real-scriptlet']);
    expect(result.popups).toEqual(['||x.com^$popup']);
    expect(result.unsupportedLines[0]?.line).toBe(13);
    expect(result.stats.reasons).toEqual({ scriptlet: 1 });
  });

  it('can forbid scriptlets (for "My filters")', () => {
    const r = compileFilterList('example.com##+js(nowebrtc)', { allowScriptlets: false, collectUnsupported: true });
    expect(r.unsupportedLines[0]?.reason).toBe('scriptlets-not-allowed');
  });

  it('parses hosts files', () => {
    const r = compileFilterList('# hosts\n0.0.0.0 a.com\n0.0.0.0 b.com\n127.0.0.1 localhost', { format: 'hosts' });
    expect(r.rules).toEqual([
      { priority: 1, action: { type: 'block' }, condition: { requestDomains: ['a.com', 'b.com'] } },
    ]);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(compileFilterList(LIST))).toBe(JSON.stringify(compileFilterList(LIST)));
  });

  it('lets lists cancel each other’s filters', () => {
    const facts = collectFacts('||ads.test^$script,badfilter\n||cdn.test^');
    const { stats } = compileFilterList('||ads.test^$script\n||other.test^', { badfilters: facts.badfilters });
    expect(stats.rules).toBe(1);
  });

  it('matches $badfilter across spellings and hosts files', () => {
    const { badfilters } = collectFacts('||a.test^$badfilter\n||b.test^$3p,xhr,badfilter');
    const rules = (text: string, format: 'abp' | 'hosts') =>
      compileFilterList(text, { format, badfilters }).rules.length;
    expect(rules('127.0.0.1 a.test', 'hosts')).toBe(0);
    expect(rules('a.test', 'abp')).toBe(0);
    expect(rules('||b.test^$xmlhttprequest,third-party', 'abp')).toBe(0);
    expect(rules('||b.test^', 'abp')).toBe(1);
  });

  it('applies $redirect-rule only where something is blocked', () => {
    const facts = collectFacts('||blocked.test^\n/player/ads.js$script');
    const options = { isBlocked: (p: string) => isBlockedIn(facts, p) };
    const compile = (line: string) => compileFilterList(line, options).rules.map((r) => r.action.type);
    expect(compile('||cdn.blocked.test/x.js$script,redirect-rule=noopjs')).toEqual(['redirect']);
    expect(compile('/player/ads.js$script,redirect-rule=noopjs')).toEqual(['redirect']);
    expect(compile('||fine.test/x.js$script,redirect-rule=noopjs')).toEqual([]);
    // Must never turn into "replace every script on the site".
    const broad = '*$script,redirect-rule=noopjs,domain=site.test';
    expect(compileFilterList(`*$image\n${broad}`, { isBlocked: () => true }).rules).toHaveLength(1);
    const [rule] = compileFilterList(broad, { ...options, commonBlockedHosts: ['ads.test'] }).rules;
    expect(rule?.condition).toMatchObject({ initiatorDomains: ['site.test'], requestDomains: ['ads.test'] });
  });

  it('keeps trusted scriptlets out of lists that are not trusted', () => {
    const line = 'x.test##+js(trusted-set-cookie, a, b)';
    expect(compileFilterList(line).stats.scriptlets).toBe(0);
    expect(compileFilterList(line, { trusted: true }).stats.scriptlets).toBe(1);
  });
});
