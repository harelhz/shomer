/**
 * How close does Shomer's network blocking get to uBlock Origin's?
 *
 * Replays recorded requests through a built Chrome extension, using the
 * browser's own `declarativeNetRequest.testMatchOutcome`, and through uBlock
 * Origin's filtering engine (@gorhill/ubo-core) with uBO's default lists. Every
 * request on which they disagree is a translation loss or an overblock.
 *
 * Usage: tsx scripts/benchmark.ts <requests.jsonl> [--extension dist/chrome] [--sample 20000] [--show 20]
 *
 * The requests file has one `{"frameUrl":…,"url":…,"cpt":…}` per line, e.g.
 * data/requests.json from https://github.com/brave/adblock-rust.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StaticNetFilteringEngine } from '@gorhill/ubo-core';
import { chromium } from 'playwright';
import { expandIncludes, pruneConditionals } from '../src/shared/filters/preprocess';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'lists');
const argv = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (argv[i + 1] ?? fallback);
};
const extension = resolve(option('extension', join(ROOT, 'dist/chrome')));
const sampleSize = Number(option('sample', '20000'));
const show = Number(option('show', '0'));

/** The lists uBlock Origin enables by default. */
const UBO_DEFAULTS = [
  'ublock-filters',
  'ublock-badware',
  'ublock-privacy',
  'ublock-quick-fixes',
  'ublock-unbreak',
  'easylist',
  'easyprivacy',
  'peter-lowe',
  'urlhaus',
];

interface Recorded {
  frameUrl: string;
  url: string;
  cpt: string;
}

function readRequests(path: string): Recorded[] {
  const seen = new Set<string>();
  const all: Recorded[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.trim() === '' || seen.has(line)) continue;
    seen.add(line);
    const request = JSON.parse(line) as Recorded;
    if (/^https?:/.test(request.url) && /^https?:/.test(request.frameUrl) && request.cpt !== 'document')
      all.push(request);
  }
  // Evenly spaced, so that the sample covers every site in the recording.
  const step = Math.max(1, all.length / sampleSize);
  return Array.from({ length: Math.min(sampleSize, all.length) }, (_, i) => all[Math.floor(i * step)] as Recorded);
}

/** What uBO on Chromium sees. */
const UBO_ENV = new Set(['ext_ublock', 'env_chromium', 'cap_user_stylesheet']);

function uboList(id: string): string {
  const load = (name: string): string =>
    expandIncludes(readFileSync(join(CACHE, `${name}.txt`), 'utf8'), (file) =>
      load(`${name}+${file.replace(/\.txt$/, '')}`),
    );
  return pruneConditionals(load(id), UBO_ENV);
}

const UBO_TYPES: Record<string, string> = {
  fetch: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  eventsource: 'xmlhttprequest',
};
const DNR_TYPES: Record<string, string> = { ...UBO_TYPES, beacon: 'ping', texttrack: 'other', manifest: 'other' };

async function uboVerdicts(requests: Recorded[]): Promise<boolean[]> {
  const engine = await StaticNetFilteringEngine.create();
  await engine.useLists(UBO_DEFAULTS.map((name) => ({ name, raw: uboList(name) })));
  return requests.map(
    ({ frameUrl, url, cpt }) => engine.matchRequest({ originURL: frameUrl, url, type: UBO_TYPES[cpt] ?? cpt }) === 1,
  );
}

/** The `ruleset#rule` that blocks each request, if any. */
async function shomerVerdicts(requests: Recorded[]): Promise<(string | undefined)[]> {
  // testMatchOutcome says which rule applies; look up what that rule does.
  const blocking = new Map<string, Set<number>>();
  for (const file of readdirSync(join(extension, 'rulesets'))) {
    if (!/^[\w-]+\.json$/.test(file) || file === 'meta.json') continue;
    const rules = JSON.parse(readFileSync(join(extension, 'rulesets', file), 'utf8')) as {
      id: number;
      action: { type: string; redirect?: { extensionPath?: string } };
    }[];
    blocking.set(
      file.replace('.json', ''),
      new Set(rules.filter((r) => r.action.type === 'block' || r.action.redirect?.extensionPath).map((r) => r.id)),
    );
  }

  const context = await chromium.launchPersistentContext('', {
    ...(process.env.SHOMER_CHROMIUM ? { executablePath: process.env.SHOMER_CHROMIUM } : { channel: 'chromium' }),
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const out: (string | undefined)[] = [];
  const BATCH = 1000;
  for (let i = 0; i < requests.length; i += BATCH) {
    const batch = requests
      .slice(i, i + BATCH)
      .map(({ frameUrl, url, cpt }) => ({ url, initiator: new URL(frameUrl).origin, type: DNR_TYPES[cpt] ?? cpt }));
    const matched = await worker.evaluate(
      (items) =>
        Promise.all(
          items.map(async (r) => {
            const result = await chrome.declarativeNetRequest.testMatchOutcome(
              r as chrome.declarativeNetRequest.TestMatchRequestDetails,
            );
            return result.matchedRules.map((m) => [m.rulesetId, m.ruleId] as const);
          }),
        ),
      batch,
    );
    for (const rules of matched) out.push(rules.find(([set, id]) => blocking.get(set)?.has(id))?.join('#'));
  }
  await context.close();
  return out;
}

const requests = readRequests(resolve(argv[0] ?? ''));
const [ubo, blockedBy] = await Promise.all([uboVerdicts(requests), shomerVerdicts(requests)]);
const shomer = blockedBy.map((rule) => rule !== undefined);

const count = (test: (i: number) => boolean) => requests.filter((_, i) => test(i)).length;
const both = count((i) => ubo[i] === true && shomer[i] === true);
const missed = count((i) => ubo[i] === true && !shomer[i]);
const extra = count((i) => !ubo[i] && shomer[i] === true);
const percent = (n: number, of: number) => `${((100 * n) / of).toFixed(2)} %`;
console.log(
  `${requests.length} requests from ${new Set(requests.map((r) => new URL(r.frameUrl).hostname)).size} sites`,
);
console.log(`uBlock Origin blocks ${both + missed}; Shomer blocks ${both + extra}`);
console.log(`  blocked by both:            ${both} (${percent(both, both + missed)} of what uBO blocks)`);
console.log(`  missed by Shomer:           ${missed}`);
console.log(
  `  blocked by Shomer only:     ${extra} (${percent(extra, requests.length - both - missed)} of what uBO allows)`,
);
for (const [label, test] of [
  ['MISSED', (i: number) => ubo[i] === true && !shomer[i]],
  ['EXTRA', (i: number) => !ubo[i] && shomer[i] === true],
] as const) {
  requests
    .map((r, i) => ({ ...r, i }))
    .filter(({ i }) => test(i))
    .slice(0, show)
    .forEach(({ cpt, frameUrl, url, i }) => {
      console.log(`${label} ${cpt} ${new URL(frameUrl).hostname} → ${url.slice(0, 160)} ${blockedBy[i] ?? ''}`);
    });
}
