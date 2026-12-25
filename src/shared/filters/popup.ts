/**
 * Matching of `$popup` filters.
 *
 * declarativeNetRequest can't tell a pop-up from an ordinary navigation, so
 * these filters are matched in the background when a page opens a new tab.
 * There are only a few thousand, and pop-ups are rare events, so a small
 * matcher indexed by hostname is plenty.
 */
import { parseFilter, type DomainList, type NetworkFilter } from './parser';

interface Entry {
  filter: NetworkFilter;
  /** Compiled on first use; most entries are never tested. */
  regex?: RegExp | null;
}

export interface PopupRequest {
  url: string;
  /** Hostname of the page that opened the pop-up. */
  openerHostname: string;
  thirdParty: boolean;
}

const HOST_PREFIX_RE = /^\|\|([a-z0-9_-]+(?:\.[a-z0-9_-]+)+)(?=[\^/]|$)/i;
/** What `^` matches: anything but a letter, digit or one of `_-.%`, or the end. */
const SEPARATOR = '(?:[^\\w.%-]|$)';

/** Translates an ABP pattern (`||ads.example^*pop|`) into a regular expression. */
export function patternToRegExp(pattern: string, matchCase = false): RegExp {
  let source = pattern;
  let prefix = '';
  let suffix = '';
  if (source.startsWith('||')) {
    prefix = '^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?';
    source = source.slice(2);
  } else if (source.startsWith('|')) {
    prefix = '^';
    source = source.slice(1);
  }
  if (source.endsWith('|')) {
    suffix = '$';
    source = source.slice(0, -1);
  }
  const body = source
    .replace(/[.+?${}()|[\]\\]/g, '\\$&')
    .replace(/\*+/g, '.*')
    .replace(/\^/g, SEPARATOR);
  return new RegExp(prefix + body + suffix, matchCase ? '' : 'i');
}

function hostMatches(hostname: string, domain: string): boolean {
  if (domain.endsWith('.*')) return `.${hostname}`.includes(`.${domain.slice(0, -1)}`);
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function domainListMatches(list: DomainList, hostname: string): boolean {
  if (list.exclude.some((d) => hostMatches(hostname, d))) return false;
  return list.include.length === 0 || list.include.some((d) => hostMatches(hostname, d));
}

export class PopupMatcher {
  private readonly byHost = new Map<string, Entry[]>();
  private readonly others: Entry[] = [];

  constructor(lines: Iterable<string>) {
    for (const line of lines) {
      const filter = parseFilter(line);
      if (filter?.kind !== 'network') continue;
      const entry: Entry = { filter };
      const host = filter.regex === null ? HOST_PREFIX_RE.exec(filter.pattern)?.[1]?.toLowerCase() : undefined;
      if (host === undefined) this.others.push(entry);
      else {
        const bucket = this.byHost.get(host);
        if (bucket) bucket.push(entry);
        else this.byHost.set(host, [entry]);
      }
    }
  }

  /** The filter that blocks this pop-up, or null if it may open. */
  match(request: PopupRequest): string | null {
    let hostname: string;
    try {
      hostname = new URL(request.url).hostname;
    } catch {
      return null;
    }
    let blockedBy: NetworkFilter | null = null;
    for (const entry of this.candidates(hostname)) {
      const { filter } = entry;
      // Once something blocks, only exceptions and $important can change the outcome.
      if (blockedBy && !filter.exception && !filter.important) continue;
      if (!this.matches(entry, request, hostname)) continue;
      if (filter.exception) {
        if (!blockedBy?.important) return null;
      } else blockedBy = filter;
    }
    return blockedBy?.raw ?? null;
  }

  private *candidates(hostname: string): Generator<Entry> {
    for (let h = hostname; ; h = h.slice(h.indexOf('.') + 1)) {
      yield* this.byHost.get(h) ?? [];
      if (!h.includes('.')) break;
    }
    yield* this.others;
  }

  private matches(entry: Entry, request: PopupRequest, hostname: string): boolean {
    const { filter } = entry;
    if (filter.party !== null && (filter.party === 'third') !== request.thirdParty) return false;
    if (!domainListMatches(filter.domains, request.openerHostname)) return false;
    if (!domainListMatches(filter.to, hostname)) return false;
    if (filter.denyallow.some((d) => hostMatches(hostname, d))) return false;
    if (filter.pattern === '' || filter.pattern === '*') {
      // `$popup` alone would close every new tab.
      return filter.party !== null || filter.domains.include.length > 0 || filter.to.include.length > 0;
    }
    if (entry.regex === undefined) {
      try {
        entry.regex =
          filter.regex === null
            ? patternToRegExp(filter.pattern, filter.matchCase)
            : new RegExp(filter.regex, filter.matchCase ? '' : 'i');
      } catch {
        entry.regex = null;
      }
    }
    return entry.regex?.test(request.url) === true;
  }
}
