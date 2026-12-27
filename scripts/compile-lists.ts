/**
 * Downloads the filter lists and the Public Suffix List, compiles them, and
 * writes everything the extension needs into build/. Lists are compiled once
 * per browser, because they contain `!#if env_firefox`-style conditions:
 *
 *   build/<browser>/rulesets/<id>.json             static DNR ruleset
 *   build/<browser>/rulesets/<id>.cosmetic.json    cosmetic bundle (if any)
 *   build/<browser>/rulesets/<id>.popups.json      pop-up filters (if any)
 *   build/<browser>/rulesets/meta.json             counts, build time, scriptlet registrations
 *   build/<browser>/scriptlets.json                packed scriptlets (inlined into JS by build.ts)
 *   build/report.json                              what couldn't be converted, and why
 *   src/generated/psl.ts                           the Public Suffix List
 *
 * Usage: tsx scripts/compile-lists.ts [--offline] [--refresh]
 *   --offline  only use cached downloads
 *   --refresh  ignore the cache age and re-download
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { BuildMeta } from '../src/background/rulesets';
import { MAX_REGEX_RULES_PER_RULESET, PRIORITY, RULESETS } from '../src/shared/constants';
import {
  collectFacts,
  compileFilterList,
  isBlockedIn,
  type CompileStats,
  type CompiledList,
} from '../src/shared/filters/compiler';
import type { CosmeticBundle } from '../src/shared/filters/cosmetic';
import { assignIds, pruneSubdomains } from '../src/shared/filters/dnr';
import { expandIncludes, includedFiles, preprocessorEnv, pruneConditionals } from '../src/shared/filters/preprocess';
import { packScriptlets, type SplitScriptlets } from '../src/shared/filters/scriptlet-pack';
import type { DnrRuleDraft } from '../src/shared/dnr-types';
import { ALL_RESOURCE_TYPES } from '../src/shared/dnr-types';
import { TRACKING_PARAMS } from '../src/data/trackers';
import { buildDate } from './build-date';
import { LIST_SOURCES, PSL_URLS } from './lists.config';
import { isSupportedByChrome, isSupportedByFirefox } from './regex-support';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'lists');
const BUILD = join(ROOT, 'build');
const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;

/** Servers have short outages, and one missing list fails the whole build. */
const RETRY_WAITS_MS = [0, 5_000, 20_000, 60_000];

/** Chrome guarantees every extension this many enabled static rules. */
const GUARANTEED_STATIC_RULES = 30_000;

const args = new Set(process.argv.slice(2));
const offline = args.has('--offline');
const refresh = args.has('--refresh');

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

async function download(id: string, urls: string[]): Promise<string> {
  mkdirSync(CACHE, { recursive: true });
  const cached = join(CACHE, `${id}.txt`);
  const fresh = existsSync(cached) && Date.now() - statSync(cached).mtimeMs < MAX_CACHE_AGE_MS;
  if (offline || (fresh && !refresh)) {
    if (existsSync(cached)) return readFileSync(cached, 'utf8');
    if (offline) throw new Error(`No cached copy of ${id} (offline mode)`);
  }
  for (const wait of RETRY_WAITS_MS) {
    if (wait > 0) {
      log(`  … ${id}: trying again in ${wait / 1000} s`);
      await sleep(wait);
    }
    for (const url of urls) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        if (text.length < 100) throw new Error('suspiciously short response');
        writeFileSync(cached, text);
        log(`  ↓ ${id} ← ${url} (${(text.length / 1024).toFixed(0)} KiB)`);
        return text;
      } catch (error) {
        log(`  ! ${id}: ${url} failed (${error instanceof Error ? error.message : String(error)})`);
      }
    }
  }
  if (existsSync(cached)) {
    log(`  ! ${id}: using stale cache`);
    return readFileSync(cached, 'utf8');
  }
  throw new Error(`Could not download ${id}`);
}

/** Downloads a list and, recursively, the files it `!#include`s. */
async function downloadWithIncludes(id: string, urls: string[]): Promise<string> {
  const text = await download(id, urls);
  const parts = new Map<string, string>();
  for (const name of includedFiles(text)) {
    if (!/^[\w.-]+\.txt$/.test(name)) throw new Error(`${id}: refusing to include ${name}`);
    parts.set(
      name,
      await downloadWithIncludes(
        `${id}+${name.replace(/\.txt$/, '')}`,
        urls.map((url) => new URL(name, url).href),
      ),
    );
  }
  return expandIncludes(text, (name) => parts.get(name) ?? '');
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

/**
 * "Clean URLs": strip tracking parameters from page loads.
 *
 * The regex only exists so we redirect when there is something to remove.
 * Chrome's RE2 has a small per-rule memory budget, and one alternation of all
 * the parameter names exceeds it, so the names are split across several rules.
 */
function urlCleaningRules(): DnrRuleDraft[] {
  const names = TRACKING_PARAMS.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const rules: DnrRuleDraft[] = [];
  for (let i = 0; i < names.length; i += 8) {
    rules.push({
      priority: PRIORITY.LIST_REDIRECT,
      action: { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: [...TRACKING_PARAMS] } } } },
      condition: {
        regexFilter: `[?&](${names.slice(i, i + 8).join('|')})=`,
        resourceTypes: ['main_frame', 'sub_frame'],
      },
    });
  }
  return rules;
}

/** Global Privacy Control + Do Not Track on every request. */
function privacyHeaderRules(): DnrRuleDraft[] {
  return [
    {
      priority: PRIORITY.PRIVACY_HEADERS,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [
          { header: 'Sec-GPC', operation: 'set', value: '1' },
          { header: 'DNT', operation: 'set', value: '1' },
        ],
      },
      condition: { resourceTypes: [...ALL_RESOURCE_TYPES] },
    },
  ];
}

const generatedList = (rules: DnrRuleDraft[]): Pick<CompiledList, 'rules' | 'stats'> => ({
  rules,
  stats: {
    lines: 0,
    network: rules.length,
    cosmetic: 0,
    scriptlets: 0,
    rules: rules.length,
    unsupported: 0,
    reasons: {},
  },
});

function scriptletMatches(hosts: string[]): string[] {
  const patterns = new Set<string>();
  for (const host of pruneSubdomains(hosts)) {
    if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(host)) continue;
    // `*.` also matches the bare hostname, but isn't allowed before an IP address.
    patterns.add(/^\d+\.\d+\.\d+\.\d+$/.test(host) ? `*://${host}/*` : `*://*.${host}/*`);
  }
  return [...patterns].sort();
}

const isEmptyBundle = (bundle: CosmeticBundle) => Object.values(bundle).every((v) => Object.keys(v).length === 0);

function compileFor(browser: 'chrome' | 'firefox', texts: Map<string, string>): Record<string, CompileStats> {
  const out = join(BUILD, browser, 'rulesets');
  rmSync(join(BUILD, browser), { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const env = preprocessorEnv(browser);
  const pruned = new Map([...texts].map(([id, text]) => [id, pruneConditionals(text, env)]));

  // Lists correct each other: unbreak.txt cancels filters and scriptlets from
  // EasyList and the rest. Only lists that are on by default get a say, since
  // the others may well be off.
  const facts = collectFacts('');
  const defaults = RULESETS.filter((r) => r.defaultEnabled && pruned.has(r.id));
  for (const { id } of defaults) collectFacts(pruned.get(id) ?? '', { format: LIST_SOURCES[id]?.format }, facts);

  const commonBlockedHosts = [...collectFacts(pruned.get('shomer-base') ?? '').blockedHosts].filter(
    (host) => !facts.badfilters.has(`||${host}^`),
  );

  const compiled = new Map<string, CompiledList>();
  for (const [id, text] of pruned) {
    const source = LIST_SOURCES[id];
    compiled.set(
      id,
      compileFilterList(text, {
        format: source?.format,
        trusted: source?.trusted,
        badfilters: facts.badfilters,
        commonBlockedHosts,
        isBlocked: (pattern) => isBlockedIn(facts, pattern),
        isRegexSupported: browser === 'chrome' ? isSupportedByChrome : isSupportedByFirefox,
      }),
    );
  }
  const sharedExceptions: Record<string, string[]> = {};
  for (const { id } of defaults) {
    for (const [host, keys] of Object.entries(compiled.get(id)?.scriptlets.exceptions ?? {})) {
      (sharedExceptions[host] ??= []).push(...keys);
    }
  }

  const meta: BuildMeta = {
    version: (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version,
    builtAt: buildDate().toISOString(),
    lists: {},
    scriptlets: {},
    cosmetic: [],
    popups: [],
  };
  const scriptlets: Record<string, SplitScriptlets> = {};
  const report: Record<string, CompileStats> = {};
  const enabled = { rules: 0, regex: 0 };

  log(`\n${browser}`);
  for (const ruleset of RULESETS) {
    const list = compiled.get(ruleset.id);
    let rules: DnrRuleDraft[];
    let stats: CompileStats;
    if (list) {
      ({ rules, stats } = list);
      if (!isEmptyBundle(list.cosmetic)) {
        writeJson(join(out, `${ruleset.id}.cosmetic.json`), list.cosmetic);
        meta.cosmetic.push(ruleset.id);
      }
      if (list.popups.length > 0) {
        writeJson(join(out, `${ruleset.id}.popups.json`), list.popups);
        meta.popups.push(ruleset.id);
      }
      const exceptions = { ...sharedExceptions };
      for (const [host, keys] of Object.entries(list.scriptlets.exceptions)) {
        exceptions[host] = [...new Set([...(exceptions[host] ?? []), ...keys])];
      }
      const { exact, pattern } = packScriptlets({ entries: list.scriptlets.entries, exceptions });
      if (exact || pattern) {
        scriptlets[ruleset.id] = { exact, pattern };
        meta.scriptlets[ruleset.id] = {
          ...(exact && {
            exact: { file: `scriptlets/${ruleset.id}.js`, matches: scriptletMatches(Object.keys(exact.hosts)) },
          }),
          ...(pattern && { pattern: { file: `scriptlets/${ruleset.id}.patterns.js` } }),
        };
      }
    } else {
      ({ rules, stats } = generatedList(ruleset.id === 'url-cleaning' ? urlCleaningRules() : privacyHeaderRules()));
    }

    const regex = rules.filter((r) => r.condition.regexFilter !== undefined).length;
    if (regex > MAX_REGEX_RULES_PER_RULESET) throw new Error(`${ruleset.id}: too many regex rules (${regex})`);
    if (ruleset.defaultEnabled) {
      enabled.rules += rules.length;
      enabled.regex += regex;
    }

    writeJson(join(out, `${ruleset.id}.json`), assignIds(rules));
    meta.lists[ruleset.id] = {
      network: stats.network,
      rules: rules.length,
      cosmetic: stats.cosmetic,
      scriptlets: stats.scriptlets,
      unsupported: stats.unsupported,
    };
    report[ruleset.id] = stats;
    log(
      `  ✓ ${ruleset.id.padEnd(18)} ${String(stats.network).padStart(6)} network → ${String(rules.length).padStart(5)} rules ` +
        `(${String(regex).padStart(3)} regex), ${String(stats.cosmetic).padStart(6)} cosmetic, ` +
        `${String(stats.scriptlets).padStart(5)} scriptlets, ${String(stats.unsupported).padStart(4)} unsupported`,
    );
  }
  log(`  On by default: ${enabled.rules} rules, ${enabled.regex} of them regex.`);
  if (enabled.rules > GUARANTEED_STATIC_RULES || enabled.regex > MAX_REGEX_RULES_PER_RULESET) {
    throw new Error('The default lists exceed what browsers guarantee an extension');
  }

  writeJson(join(out, 'meta.json'), meta);
  writeJson(join(BUILD, browser, 'scriptlets.json'), scriptlets);
  return report;
}

async function main(): Promise<void> {
  log('Compiling filter lists…');
  const psl = await download('public_suffix_list', PSL_URLS);
  mkdirSync(join(ROOT, 'src', 'generated'), { recursive: true });
  writeFileSync(
    join(ROOT, 'src', 'generated', 'psl.ts'),
    `// Generated by scripts/compile-lists.ts from the Public Suffix List (MPL-2.0). Do not edit.\n` +
      // A template, so that it has one domain per line in the package too.
      `export const PSL_TEXT = \`${psl
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l !== '' && !l.startsWith('//'))
        .join('\n')}\`;\n`,
  );

  const texts = new Map<string, string>();
  for (const { id } of RULESETS) {
    const source = LIST_SOURCES[id];
    if (!source) continue;
    texts.set(
      id,
      source.file ? readFileSync(join(ROOT, source.file), 'utf8') : await downloadWithIncludes(id, source.urls ?? []),
    );
  }

  const report = { chrome: compileFor('chrome', texts), firefox: compileFor('firefox', texts) };
  writeFileSync(join(BUILD, 'report.json'), JSON.stringify(report, null, 2));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
