/**
 * Compiles a whole filter list into the three artefacts Shomer runs on:
 * declarativeNetRequest rules, a cosmetic bundle and a scriptlet bundle.
 *
 * Used at build time for the bundled lists and at runtime for "My filters".
 */
import { MAX_REGEX_RULES_PER_RULESET } from '../constants';
import type { DnrRuleDraft } from '../dnr-types';
import { canonicalScriptletName, isTrustedScriptlet } from '../../scriptlets/names';
import {
  addCosmeticFilter,
  addScriptletFilter,
  emptyCosmeticBundle,
  emptyScriptletBundle,
  finalizeCosmeticBundle,
  finalizeScriptletBundle,
  type CosmeticBundle,
  type ScriptletBundle,
} from './cosmetic';
import { readableArgument } from './encoded-text';
import { convertHostsEntry, convertNetworkFilter, optimizeRules, type ConvertOptions } from './dnr';
import { badfilterKey, parseFilter, type NetworkFilter, type ParseOptions } from './parser';

export interface CompileOptions extends ParseOptions, ConvertOptions {
  /** Keep every unsupported line (for the "My filters" editor). */
  collectUnsupported?: boolean;
  /** Whether `##+js()` scriptlets are allowed (they aren't in "My filters"). */
  allowScriptlets?: boolean;
  /**
   * Whether the list may use `trusted-*` scriptlets, which can write arbitrary
   * values into pages. Only for lists maintained by the uBlock Origin team.
   */
  trusted?: boolean;
  /** `badfilterKey`s cancelled by other lists. */
  badfilters?: ReadonlySet<string>;
}

export interface CompileStats {
  lines: number;
  network: number;
  cosmetic: number;
  scriptlets: number;
  rules: number;
  unsupported: number;
  reasons: Record<string, number>;
}

export interface CompiledList {
  rules: DnrRuleDraft[];
  cosmetic: CosmeticBundle;
  scriptlets: ScriptletBundle;
  /** `$popup` filters, as source lines; matched by the background (see popup.ts). */
  popups: string[];
  stats: CompileStats;
  unsupportedLines: { line: number; text: string; reason: string }[];
}

const PURE_HOST_RE = /^\|\|([a-z0-9_.-]+)\^?\|?$/i;

/** Hostnames a cosmetic network exception (`@@||host^$generichide`) applies to. */
function exceptionHosts(f: NetworkFilter): string[] {
  const m = PURE_HOST_RE.exec(f.pattern);
  if (m?.[1]) return [m[1].toLowerCase()];
  if (f.pattern === '' || f.pattern === '*') return f.domains.include;
  return [];
}

/** What one list needs to know about the others. */
export interface ListFacts {
  /** `badfilterKey`s of the filters cancelled with `$badfilter`. */
  badfilters: Set<string>;
  /** Hostnames blocked outright. */
  blockedHosts: Set<string>;
  /** Patterns of the other blocking filters. */
  blockedPatterns: Set<string>;
}

const BLOCKED_HOST_RE = /^\|\|([a-z0-9_.-]+)\^?$/i;
const PATTERN_HOST_RE = /^\|\|([a-z0-9_-]+(?:\.[a-z0-9_-]+)+)/i;

export function collectFacts(
  text: string,
  options: ParseOptions = {},
  facts: ListFacts = { badfilters: new Set(), blockedHosts: new Set(), blockedPatterns: new Set() },
): ListFacts {
  for (const line of text.split(/\r?\n/)) {
    if (line.includes('##') || line.includes('#@#')) continue;
    const parsed = parseFilter(line, options);
    if (parsed?.kind === 'hosts') facts.blockedHosts.add(parsed.domain);
    if (parsed?.kind !== 'network') continue;
    if (parsed.badfilter) facts.badfilters.add(badfilterKey(parsed.raw));
    else if (!parsed.exception && !parsed.redirectRule && parsed.removeparam === null && parsed.regex === null) {
      const host = BLOCKED_HOST_RE.exec(parsed.pattern)?.[1];
      // `||example.com^$popup` or `$domain=…` don't block the host everywhere.
      if (host && parsed.domains.include.length === 0) facts.blockedHosts.add(host.toLowerCase());
      else if (parsed.pattern !== '') facts.blockedPatterns.add(parsed.pattern);
    }
  }
  return facts;
}

/** Whether something in `facts` blocks (at least part of) what `pattern` matches. */
export function isBlockedIn(facts: ListFacts, pattern: string): boolean {
  if (facts.blockedPatterns.has(pattern)) return true;
  let host = PATTERN_HOST_RE.exec(pattern)?.[1]?.toLowerCase() ?? '';
  while (host.includes('.')) {
    if (facts.blockedHosts.has(host)) return true;
    host = host.slice(host.indexOf('.') + 1);
  }
  return false;
}

export function compileFilterList(text: string, options: CompileOptions = {}): CompiledList {
  const lines = text.split(/\r?\n/);
  const stats: CompileStats = {
    lines: 0,
    network: 0,
    cosmetic: 0,
    scriptlets: 0,
    rules: 0,
    unsupported: 0,
    reasons: {},
  };
  const unsupportedLines: CompiledList['unsupportedLines'] = [];
  const cosmetic = emptyCosmeticBundle();
  const scriptlets = emptyScriptletBundle();
  const popups: string[] = [];
  const drafts: DnrRuleDraft[] = [];
  const allowScriptlets = options.allowScriptlets ?? true;
  let regexRules = 0;

  const reject = (lineNo: number, raw: string, reason: string) => {
    stats.unsupported++;
    const bucket = reason.replace(/:.*/, '');
    stats.reasons[bucket] = (stats.reasons[bucket] ?? 0) + 1;
    if (options.collectUnsupported) unsupportedLines.push({ line: lineNo, text: raw, reason });
  };

  // $badfilter lines cancel matching filters, wherever they appear.
  const { badfilters } = collectFacts(text, options);
  const isCancelled = (key: string) => badfilters.has(key) || options.badfilters?.has(key) === true;

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    const parsed = parseFilter(line, options);
    if (parsed === null) return;
    stats.lines++;

    switch (parsed.kind) {
      case 'unsupported':
        reject(lineNo, parsed.raw, parsed.reason);
        return;

      case 'hosts': {
        if (isCancelled(`||${parsed.domain}^`)) return;
        const result = convertHostsEntry(parsed, options);
        if (result.ok === true) {
          drafts.push(result.rule);
          stats.network++;
        } else if (result.ok === false) {
          reject(lineNo, parsed.raw, result.reason);
        }
        return;
      }

      case 'network': {
        if (parsed.badfilter) return;
        if (isCancelled(badfilterKey(parsed.raw))) return;

        const isPopup = parsed.types?.some((t) => t === 'popup' || t === 'all') === true;
        if (isPopup) popups.push(parsed.raw);

        if (
          parsed.exception &&
          (parsed.elemhide || parsed.generichide || parsed.specifichide || parsed.types?.includes('document'))
        ) {
          const hosts = exceptionHosts(parsed);
          const all = parsed.elemhide || (parsed.types?.includes('document') ?? false);
          for (const h of hosts) {
            if (all) cosmetic.elemhide.push(h);
            else if (parsed.generichide) cosmetic.generichide.push(h);
            else if (parsed.specifichide) cosmetic.specifichide.push(h);
          }
        }

        const result = convertNetworkFilter(parsed, options);
        if (result.ok === 'cosmetic') {
          stats.network++;
          return;
        }
        if (result.ok === false) {
          if (isPopup) stats.network++;
          else reject(lineNo, parsed.raw, result.reason);
          return;
        }
        if (result.rule.condition.regexFilter !== undefined) {
          if (regexRules >= MAX_REGEX_RULES_PER_RULESET) {
            reject(lineNo, parsed.raw, 'regex-limit');
            return;
          }
          regexRules++;
        }
        drafts.push(result.rule);
        stats.network++;
        return;
      }

      case 'cosmetic':
        addCosmeticFilter(cosmetic, parsed);
        stats.cosmetic++;
        return;

      case 'scriptlet': {
        if (!allowScriptlets) {
          reject(lineNo, parsed.raw, 'scriptlets-not-allowed');
          return;
        }
        const name = parsed.name === '' ? '' : canonicalScriptletName(parsed.name);
        if (name === null) {
          reject(lineNo, parsed.raw, `scriptlet:${parsed.name}`);
          return;
        }
        if (!options.trusted && !parsed.exception && isTrustedScriptlet(parsed.name)) {
          reject(lineNo, parsed.raw, 'untrusted-list');
          return;
        }
        if (!parsed.exception && parsed.args.some((argument) => readableArgument(argument) === null)) {
          reject(lineNo, parsed.raw, 'encoded-text');
          return;
        }
        addScriptletFilter(scriptlets, parsed, name);
        stats.scriptlets++;
        return;
      }
    }
  });

  const rules = optimizeRules(drafts);
  stats.rules = rules.length;
  return {
    rules,
    cosmetic: finalizeCosmeticBundle(cosmetic),
    scriptlets: finalizeScriptletBundle(scriptlets),
    popups: [...new Set(popups)],
    stats,
    unsupportedLines,
  };
}
