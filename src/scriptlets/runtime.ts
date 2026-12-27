/**
 * Scriptlet runtime, injected into the MAIN world at document_start.
 *
 * The build produces up to two copies of this file per filter list, with that
 * list's scriptlet table as the module `filter-data`: one the
 * background registers only on the hostnames in the table, and one for
 * entities and other patterns, which has to run everywhere (see
 * shared/filters/scriptlet-pack.ts).
 */
import { filterData, filterKeys } from 'filter-data';
import { frameKeys, regexKeysIn, selectInvocations } from '../shared/filters/scriptlet-pack';
import { SCRIPTLETS } from './library';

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

  const keys = frameKeys(hostname, ancestors);
  if (filterKeys !== '') {
    keys.push(...regexKeysIn(filterKeys, hostname, location.pathname));
    if (!keys.some((k) => filterKeys.includes(`\n${k}\n`))) return;
  }

  for (const [name, ...args] of selectInvocations(filterData(), keys)) {
    const fn = name ? SCRIPTLETS[name] : undefined;
    if (!fn) continue;
    try {
      fn(...args);
    } catch {
      /* one broken scriptlet must not stop the others */
    }
  }
}

main();
