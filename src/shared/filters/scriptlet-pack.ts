/**
 * Compact representation of a scriptlet table, as inlined into the injected
 * scripts, and the lookup that runs in every matching frame.
 *
 * Tables are split in two. Plain hostnames go into a script that is registered
 * only on those hosts. Entities (`example.*`), regular expressions and
 * ancestors (`example.com>>`) can't be written as match patterns, so they go
 * into a script that runs everywhere. That one carries its keys separately, so
 * a page nothing applies to only pays for a few string searches.
 */
import { regexDomainMatches, type ScriptletBundle } from './cosmetic';
import { originalArgument, readableArgument, type Argument } from './encoded-text';

export interface PackedScriptlets {
  /** Every distinct `[name, ...args]`. */
  invocations: Argument[][];
  /** hostname key → indexes into `invocations`. */
  hosts: Record<string, number[]>;
  /** hostname key → indexes that must not run there; `-1` means all of them. */
  exceptions: Record<string, number[]>;
}

export interface SplitScriptlets {
  /** Entries on plain hostnames, or null if there are none. */
  exact: PackedScriptlets | null;
  /** Entries on entities, regular expressions and ancestors. */
  pattern: PackedScriptlets | null;
}

const isPlainHost = (key: string) => !key.endsWith('.*') && !key.endsWith('>>') && !key.startsWith('/');

function readable(argument: string): Argument {
  const result = readableArgument(argument);
  // The compiler rejects these filters.
  if (result === null) throw new Error(`Encoded text in a scriptlet: ${argument}`);
  return result;
}

function pack(bundle: ScriptletBundle, hosts: string[]): PackedScriptlets | null {
  if (hosts.length === 0) return null;
  const packed: PackedScriptlets = { invocations: [], hosts: {}, exceptions: {} };
  const ids = new Map<string, number>();
  for (const host of hosts) {
    packed.hosts[host] = (bundle.entries[host] ?? []).map((invocation) => {
      const key = JSON.stringify(invocation);
      let id = ids.get(key);
      if (id === undefined) {
        id = packed.invocations.push(invocation.map(readable)) - 1;
        ids.set(key, id);
      }
      return id;
    });
  }
  for (const [host, keys] of Object.entries(bundle.exceptions)) {
    const list = keys.flatMap((k) => (k === '*' ? -1 : (ids.get(k) ?? [])));
    if (list.length > 0) packed.exceptions[host] = list;
  }
  return packed;
}

export function packScriptlets(bundle: ScriptletBundle): SplitScriptlets {
  const hosts = Object.keys(bundle.entries);
  return {
    exact: pack(bundle, hosts.filter(isPlainHost)),
    pattern: pack(
      bundle,
      hosts.filter((h) => !isPlainHost(h)),
    ),
  };
}

/** Joins keys so that `includes('\n' + key + '\n')` tests membership without parsing. */
export function joinKeys(packed: PackedScriptlets): string {
  return `\n${Object.keys(packed.hosts).join('\n')}\n`;
}

/** Hostname keys without a public suffix list: parents plus every `label.*` entity. */
export function scriptletKeys(hostname: string): string[] {
  const labels = hostname.split('.');
  const keys: string[] = [];
  for (let i = 0; i < labels.length; i++) keys.push(labels.slice(i).join('.'));
  for (let i = 0; i < labels.length - 1; i++) {
    for (let j = i + 1; j < labels.length; j++) keys.push(`${labels.slice(i, j).join('.')}.*`);
  }
  return keys;
}

/**
 * All keys that can apply to a frame. `ancestors` are the hostnames of the
 * frames it's nested in.
 */
export function frameKeys(hostname: string, ancestors: readonly string[] = []): string[] {
  return [...scriptletKeys(hostname), ...[hostname, ...ancestors].flatMap(scriptletKeys).map((k) => `${k}>>`)];
}

export function regexKeysIn(joined: string, hostname: string, pathname: string): string[] {
  if (!joined.includes('\n/')) return [];
  return joined.split('\n').filter((k) => k.startsWith('/') && regexDomainMatches(k, hostname, pathname));
}

export function selectInvocations(data: PackedScriptlets, keys: readonly string[]): string[][] {
  const excluded = new Set(keys.flatMap((k) => data.exceptions[k] ?? []));
  if (excluded.has(-1)) return [];
  const selected = new Set(keys.flatMap((k) => data.hosts[k] ?? []));
  return [...selected]
    .filter((id) => !excluded.has(id))
    .map((id) => (data.invocations[id] ?? []).map(originalArgument));
}
