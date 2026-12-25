import { describe, expect, it } from 'vitest';
import { PopupMatcher, patternToRegExp } from '../../src/shared/filters/popup';

const match = (filters: string[], url: string, openerHostname = 'site.test', thirdParty = true) =>
  new PopupMatcher(filters).match({ url, openerHostname, thirdParty });

describe('patternToRegExp', () => {
  it('translates anchors, wildcards and separators', () => {
    const re = patternToRegExp('||ads.test^*pop');
    expect(re.test('https://ads.test/a/pop')).toBe(true);
    expect(re.test('https://sub.ads.test/pop')).toBe(true);
    expect(re.test('https://badads.test/pop')).toBe(false);
    expect(re.test('https://x.test/?u=ads.test/pop')).toBe(false);
    expect(patternToRegExp('|https://a.test/|').test('https://a.test/')).toBe(true);
    expect(patternToRegExp('|https://a.test/|').test('https://a.test/b')).toBe(false);
  });
});

describe('PopupMatcher', () => {
  it('blocks listed hosts and leaves everything else alone', () => {
    expect(match(['||ads.test^$popup'], 'https://go.ads.test/x')).toBe('||ads.test^$popup');
    expect(match(['||ads.test^$popup'], 'https://news.test/')).toBeNull();
  });

  it('honours party, domain and exceptions', () => {
    expect(match(['||a.test^$popup,third-party'], 'https://a.test/', 'a.test', false)).toBeNull();
    expect(match(['/pop?$popup,domain=site.test'], 'https://a.test/pop?1')).not.toBeNull();
    expect(match(['/pop?$popup,domain=other.*'], 'https://a.test/pop?1')).toBeNull();
    expect(match(['||a.test^$popup', '@@||a.test/ok$popup'], 'https://a.test/ok')).toBeNull();
    expect(match(['||a.test^$popup,important', '@@||a.test/ok$popup'], 'https://a.test/ok')).not.toBeNull();
  });

  it('never closes every new tab', () => {
    expect(match(['*$popup'], 'https://a.test/')).toBeNull();
    expect(match(['*$popup,domain=site.test'], 'https://a.test/')).not.toBeNull();
  });
});
