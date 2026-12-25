/**
 * Scriptlet runtime, injected into the MAIN world at document_start.
 *
 * The build produces up to two copies of this file per filter list, with that
 * list's scriptlet table substituted for `__SCRIPTLET_DATA__`: one the
 * background registers only on the hostnames in the table, and one for
 * entities and other patterns, which has to run everywhere (see
 * shared/filters/scriptlet-pack.ts).
 */
import { frameKeys, regexKeysIn, selectInvocations, type PackedScriptlets } from '../shared/filters/scriptlet-pack';
import { SCRIPTLETS } from './library';

/** JSON of a PackedScriptlets. Kept as a string so it's only parsed when needed. */
declare const __SCRIPTLET_DATA__: string;
/** Its hostname keys (see `joinKeys`), or '' when registration already filtered by host. */
declare const __SCRIPTLET_KEYS__: string;

function hostnameOf(url: string | undefined): string {
  try {
    return new URL(url ?? '').hostname;
  } catch {
    return '';
  }
}

function ancestorHostnames(): string[] {
  if (window === window.top) return [];
  const origins = location.ancestorOrigins as DOMStringList | undefined;
  return (origins ? [...origins] : [document.referrer]).map(hostnameOf).filter(Boolean);
}

function main(): void {
  const ancestors = ancestorHostnames();
  // about:blank / srcdoc frames inherit their parent's origin.
  const hostname = location.hostname || (ancestors[0] ?? '');
  if (hostname === '') return;

  const joined = __SCRIPTLET_KEYS__;
  const keys = frameKeys(hostname, ancestors);
  if (joined !== '') {
    keys.push(...regexKeysIn(joined, hostname, location.pathname));
    if (!keys.some((k) => joined.includes(`\n${k}\n`))) return;
  }

  const data = JSON.parse(__SCRIPTLET_DATA__) as PackedScriptlets;
  for (const [name, ...args] of selectInvocations(data, keys)) {
    const fn = name ? SCRIPTLETS[name] : undefined;
    if (!fn) continue;
    try {
      fn(...args);
    } catch {
      /* one broken scriptlet must not stop the others */
    }
  }
}

if (typeof __SCRIPTLET_DATA__ !== 'undefined') main();
