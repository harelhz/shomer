// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { SCRIPTLETS } from '../../src/scriptlets/library';
import { SCRIPTLET_NAMES, canonicalScriptletName } from '../../src/scriptlets/names';
import {
  frameKeys,
  joinKeys,
  packScriptlets,
  regexKeysIn,
  scriptletKeys,
  selectInvocations,
} from '../../src/shared/filters/scriptlet-pack';
import { isSafeValue, patternToRegex } from '../../src/scriptlets/helpers';

const w = window as unknown as Record<string, unknown>;

describe('scriptlet registry', () => {
  it('implements every name the compiler accepts', () => {
    for (const name of SCRIPTLET_NAMES) expect(SCRIPTLETS[name], name).toBeTypeOf('function');
  });

  it('resolves uBO aliases', () => {
    expect(canonicalScriptletName('aopr')).toBe('abort-on-property-read');
    expect(canonicalScriptletName('nostif.js')).toBe('prevent-setTimeout');
    expect(canonicalScriptletName('trusted-set')).toBe('trusted-set-constant');
    expect(canonicalScriptletName('made-up')).toBeNull();
  });
});

describe('runtime selection', () => {
  const data = {
    entries: {
      'example.com': [['set-constant', 'a', 'true'], ['nowebrtc']],
      'shop.example.com': [['set-constant', 'b', 'false']],
      'example.*': [['set-constant', 'c', '1']],
    },
    exceptions: { 'shop.example.com': ['["nowebrtc"]'], 'safe.example.com': ['*'] },
  };

  it('collects entries for parents, minus exceptions', () => {
    const { exact } = packScriptlets(data);
    if (!exact) throw new Error('no plain hosts');
    expect(selectInvocations(exact, frameKeys('shop.example.com'))).toEqual([
      ['set-constant', 'b', 'false'],
      ['set-constant', 'a', 'true'],
    ]);
    expect(selectInvocations(exact, frameKeys('safe.example.com'))).toEqual([]);
  });

  it('keeps entities, regular expressions and ancestors in a separate table', () => {
    const { exact, pattern } = packScriptlets({
      entries: {
        'example.*': [['a']],
        '/^cdn\\d+\\.test$/': [['b']],
        'embedder.test>>': [['c']],
        'plain.test': [['d']],
      },
      exceptions: {},
    });
    expect(Object.keys(exact?.hosts ?? {})).toEqual(['plain.test']);
    if (!pattern) throw new Error('no patterns');
    const joined = joinKeys(pattern);
    const select = (host: string, ancestors: string[] = []) =>
      selectInvocations(pattern, [...frameKeys(host, ancestors), ...regexKeysIn(joined, host, '/')]);
    expect(select('www.example.co.uk')).toEqual([['a']]);
    expect(select('cdn42.test')).toEqual([['b']]);
    expect(select('player.test', ['www.embedder.test'])).toEqual([['c']]);
    expect(select('embedder.test')).toEqual([['c']]);
    expect(select('player.test')).toEqual([]);
  });

  it('builds hostname keys without a public suffix list', () => {
    expect(scriptletKeys('a.b.c')).toEqual(['a.b.c', 'b.c', 'c', 'a.*', 'a.b.*', 'b.*']);
  });
});

describe('helpers', () => {
  it('patternToRegex follows uBO semantics', () => {
    expect(patternToRegex('').test('anything')).toBe(true);
    expect(patternToRegex('a.b').test('axb')).toBe(false);
    expect(patternToRegex('/a.b/').test('axb')).toBe(true);
  });

  it('only lets untrusted scriptlets write harmless values', () => {
    expect(isSafeValue('accepted')).toBe(true);
    expect(isSafeValue('1')).toBe(true);
    expect(isSafeValue('99999')).toBe(false);
    expect(isSafeValue('tracking-id-123')).toBe(false);
  });
});

describe('scriptlet behaviour', () => {
  it('set-constant, including chains defined later', () => {
    SCRIPTLETS['set-constant']!('adsConfig.enabled', 'false');
    w.adsConfig = { enabled: true, other: 1 };
    expect((w.adsConfig as Record<string, unknown>).enabled).toBe(false);
    expect((w.adsConfig as Record<string, unknown>).other).toBe(1);
    SCRIPTLETS['set-constant']!('isAdBlockActive', 'noopFunc');
    expect((w.isAdBlockActive as () => unknown)()).toBeUndefined();
  });

  it('abort-on-property-read throws on access', () => {
    SCRIPTLETS['abort-on-property-read']!('detectAdblock');
    expect(() => w.detectAdblock).toThrow(ReferenceError);
  });

  it('prevent-setTimeout neuters matching callbacks only', () => {
    vi.useFakeTimers();
    const original = window.setTimeout;
    SCRIPTLETS['prevent-setTimeout']!('adblock', '');
    const hits: string[] = [];
    window.setTimeout(function adblockCheck() {
      hits.push('adblock');
    }, 10);
    window.setTimeout(() => hits.push('ok'), 10);
    vi.runAllTimers();
    expect(hits).toEqual(['ok']);
    window.setTimeout = original;
    vi.useRealTimers();
  });

  it('json-prune removes paths from parsed JSON', () => {
    const originalParse = JSON.parse;
    SCRIPTLETS['json-prune']!('playerAds adPlacements', '');
    expect(JSON.parse('{"playerAds":[1],"video":"x","adPlacements":{}}')).toEqual({ video: 'x' });
    JSON.parse = originalParse;
  });

  it('remove-attr strips attributes from matching elements', async () => {
    document.body.innerHTML = '<a id="l" href="#" onclick="track()">x</a>';
    SCRIPTLETS['remove-attr']!('onclick', '#l', 'asap');
    expect(document.getElementById('l')!.hasAttribute('onclick')).toBe(false);
  });

  it('set-local-storage-item refuses identifiers but accepts consent values', () => {
    SCRIPTLETS['set-local-storage-item']!('consent', 'accepted');
    SCRIPTLETS['set-local-storage-item']!('uid', 'abc123xyz');
    expect(localStorage.getItem('consent')).toBe('accepted');
    expect(localStorage.getItem('uid')).toBeNull();
  });

  it('nowebrtc replaces RTCPeerConnection', () => {
    w.RTCPeerConnection = function Real() {};
    SCRIPTLETS.nowebrtc!();
    const pc = new (w.RTCPeerConnection as new () => { createDataChannel(): void })();
    expect(pc.createDataChannel()).toBeUndefined();
  });

  it('set-constant traps several properties of the same missing object', () => {
    SCRIPTLETS['set-constant']!('ytPlayer.playerAds', 'undefined');
    SCRIPTLETS['set-constant']!('ytPlayer.adPlacements', 'undefined');
    SCRIPTLETS['set-constant']!('ytPlayer.adSlots', 'undefined');
    w.ytPlayer = { playerAds: [1], adPlacements: [1], adSlots: [1], video: 'v' };
    const player = w.ytPlayer as Record<string, unknown>;
    expect([player.playerAds, player.adPlacements, player.adSlots]).toEqual([undefined, undefined, undefined]);
    expect(player.video).toBe('v');
  });

  it('set-constant gives way when the name means something else', () => {
    w.config7 = { size: 'large' };
    SCRIPTLETS['set-constant']!('config7.size', 'true');
    expect((w.config7 as Record<string, unknown>).size).toBe('large');
  });

  it('json-prune removes only the flagged items of a list', () => {
    const originalParse = JSON.parse;
    SCRIPTLETS['json-prune']!('entries.[-].isAd', '');
    expect(JSON.parse('{"entries":[{"v":1},{"isAd":true},{"v":2}]}')).toEqual({ entries: [{ v: 1 }, { v: 2 }] });
    JSON.parse = originalParse;
  });

  it('json-prune can require other properties to be present', () => {
    const originalParse = JSON.parse;
    SCRIPTLETS['json-prune']!('ads', 'player.id');
    expect(JSON.parse('{"ads":1}')).toEqual({ ads: 1 });
    expect(JSON.parse('{"ads":1,"player":{"id":2}}')).toEqual({ player: { id: 2 } });
    JSON.parse = originalParse;
  });

  it('only trusted JSON editors may write values', () => {
    const originalParse = JSON.parse;
    SCRIPTLETS['json-edit']!('.premium=true');
    expect(JSON.parse('{"premium":false}')).toEqual({ premium: false });
    SCRIPTLETS['trusted-json-edit']!('.premium=true');
    expect(JSON.parse('{"premium":false}')).toEqual({ premium: true });
    JSON.parse = originalParse;
  });

  it('rewrites and prunes matching fetch responses', async () => {
    const original = window.fetch;
    const body = '{"adSlots":[1],"video":1}';
    window.fetch = (() => Promise.resolve(new Response(body))) as typeof fetch;
    SCRIPTLETS['json-prune-fetch-response']!('adSlots', '', 'propsToMatch', '/player?');
    expect(await (await fetch('https://y.test/player?x')).json()).toEqual({ video: 1 });
    expect(await (await fetch('https://y.test/other')).text()).toBe(body);
    SCRIPTLETS['trusted-replace-fetch-response']!('"video"', '"clip"', 'player?');
    expect(await (await fetch('https://y.test/player?x')).json()).toEqual({ clip: 1 });
    window.fetch = original;
  });

  it('prevent-fetch answers matching requests itself', async () => {
    const original = window.fetch;
    const real = vi.fn(() => Promise.resolve(new Response('real')));
    window.fetch = real as unknown as typeof fetch;
    SCRIPTLETS['prevent-fetch']!('/ads method:POST', 'emptyArr');
    expect(await (await fetch('https://x.test/ads', { method: 'POST' })).text()).toBe('[]');
    expect(await (await fetch('https://x.test/ads')).text()).toBe('real');
    expect(real).toHaveBeenCalledTimes(1);
    window.fetch = original;
  });

  it('prevent-xhr answers matching requests itself', async () => {
    const { open, send, getResponseHeader, getAllResponseHeaders } = XMLHttpRequest.prototype;
    SCRIPTLETS['prevent-xhr']!('doubleclick', 'emptyObj');
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'https://doubleclick.test/x');
    await new Promise((resolve) => {
      xhr.onload = resolve;
      xhr.send();
    });
    expect([xhr.status, xhr.readyState, xhr.responseText]).toEqual([200, 4, '{}']);
    Object.assign(XMLHttpRequest.prototype, { open, send, getResponseHeader, getAllResponseHeaders });
  });

  it('prevent-window-open looks blocked, or hands out a decoy', () => {
    const original = window.open;
    const real = vi.fn(() => null);
    window.open = real;
    SCRIPTLETS['prevent-window-open']!('ads.test');
    expect(window.open('https://ads.test/')).toBeNull();
    expect(real).not.toHaveBeenCalled();
    window.open('https://fine.test/');
    expect(real).toHaveBeenCalledTimes(1);
    window.open = original;
  });

  it('prevent-setTimeout accepts delay ranges', () => {
    vi.useFakeTimers();
    const original = window.setTimeout;
    SCRIPTLETS['prevent-setTimeout']!('', '4000-6000');
    const hits: number[] = [];
    for (const ms of [3000, 5000, 7000]) window.setTimeout(() => hits.push(ms), ms);
    vi.runAllTimers();
    expect(hits).toEqual([3000, 7000]);
    window.setTimeout = original;
    vi.useRealTimers();
  });

  it('empties matching inline scripts before they run', async () => {
    SCRIPTLETS['remove-node-text']!('script', 'evilPopunder');
    const script = document.createElement('script');
    script.type = 'text/plain';
    script.textContent = 'evilPopunder()';
    document.body.append(script);
    await Promise.resolve();
    expect(script.textContent).toBe('');
  });

  it('trusted-replace-argument replaces only what the condition matches', () => {
    w.target = (x: unknown) => x;
    SCRIPTLETS['trusted-replace-argument']!('target', '0', 'json:"b"', 'condition', '/^a/');
    const call = (x: string) => (w.target as (x: string) => string)(x);
    expect([call('abc'), call('xyz')]).toEqual(['b', 'xyz']);
  });

  it('wrapped functions still look native', () => {
    const original = window.atob;
    const before = Function.prototype.toString.call(original);
    SCRIPTLETS['trusted-replace-outbound-text']!('atob', 'ad', '');
    expect(Function.prototype.toString.call(window.atob)).toBe(before);
    expect(window.atob(btoa('bad'))).toBe('b');
    window.atob = original;
  });

  it('m3u-prune drops ad segments', async () => {
    const original = window.fetch;
    const playlist = ['#EXTM3U', '#EXTINF:5,', 'https://ads.test/1.ts', '#EXTINF:5,', 'https://v.test/1.ts'].join('\n');
    window.fetch = (() => Promise.resolve(new Response(playlist))) as typeof fetch;
    SCRIPTLETS['m3u-prune']!('ads.test', '.m3u8');
    expect(await (await fetch('https://v.test/x.m3u8')).text()).toBe('#EXTM3U\n#EXTINF:5,\nhttps://v.test/1.ts');
    window.fetch = original;
  });
});
