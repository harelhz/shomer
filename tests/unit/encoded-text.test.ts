import { describe, expect, it } from 'vitest';
import { compileFilterList } from '../../src/shared/filters/compiler';
import { findEncodedText, originalArgument, readableArgument } from '../../src/shared/filters/encoded-text';
import { frameKeys, packScriptlets, selectInvocations } from '../../src/shared/filters/scriptlet-pack';

describe('encoded text', () => {
  it('is found wherever it is in a string', () => {
    const encoded = btoa('{"analytics":false}');
    for (const text of [encoded, `atob("${encoded}")`, `_fa_${encoded}`, `/${encoded}$/`, `a=${encoded}`]) {
      expect(findEncodedText(text), text).not.toBeNull();
    }
    expect(findEncodedText('CP0tkXAP0tkXAAcABBENAXEwAAAAAAAAAAYgAAAAAAHBAHwAAQ')).not.toBeNull();
  });

  it.each([
    'CybotCookiebotDialogBodyLevelButtonLevelOptinAllowallSelection',
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=',
    'https://example.com/assets/javascripts/advertising/loader.min.js',
    '18d2de5e-eeb8-6bf7-bb0b-a083249cb4aa',
    'HTMLIFrameElement.prototype.contentDocument',
  ])('does not mistake %s for it', (text) => {
    expect(findEncodedText(text)).toBeNull();
  });

  it('is replaced by what it says, and encoded again for the page', () => {
    const encoded = btoa('cache_is_blocking_ads');
    expect(readableArgument(encoded)).toEqual([{ base64: 'cache_is_blocking_ads' }]);
    const readable = readableArgument(`/_fa_${encoded}$/`);
    expect(readable).toEqual(['/_fa_', { base64: 'cache_is_blocking_ads' }, '$/']);
    expect(originalArgument(readable ?? '')).toBe(`/_fa_${encoded}$/`);
    expect(readableArgument('plain')).toBe('plain');
  });

  it('is refused if it stays unreadable or hides markup', () => {
    expect(readableArgument(btoa(btoa('dailyImageDate')))).toBeNull();
    expect(readableArgument(`atob("${btoa('<div class="error">Failed</div>')}")`)).toBeNull();
    const binary = 'CP0tkXAP0tkXAAcABBENAXEwAAAAAAAAAAYgAAAAAAHBAHwAAQ';
    expect(readableArgument(`${binary}_${btoa('{"analytics":false}')}`)).toBeNull();
  });

  it('never reaches the package, while the filter still works', () => {
    const encoded = btoa('{"analytics":false}');
    const { scriptlets, stats } = compileFilterList(
      `example.com##+js(set-cookie, prefs, ${encoded})\nexample.com##+js(set-cookie, prefs, ${btoa(encoded)})`,
      { trusted: true },
    );
    expect(stats.unsupported).toBe(1);
    const { exact } = packScriptlets(scriptlets);
    if (!exact) throw new Error('no plain hosts');
    expect(findEncodedText(JSON.stringify(exact))).toBeNull();
    expect(selectInvocations(exact, frameKeys('example.com'))).toEqual([['set-cookie', 'prefs', encoded]]);
  });
});
