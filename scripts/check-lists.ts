/**
 * Compares freshly compiled lists with an earlier release, and fails if one
 * lost so many filters that the download must have been cut short or replaced
 * by an error page. Automatic updates rely on this, as nobody reads them first.
 *
 * Usage: tsx scripts/check-lists.ts <rulesets/meta.json of the earlier release>
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { BuildMeta } from '../src/background/rulesets';

type Lists = BuildMeta['lists'];

const MAX_LOSS = 0.25;
/** URLhaus lists the malware sites that are online right now, which varies a lot. */
const MAX_LOSS_BY_LIST: Record<string, number> = { urlhaus: 0.9 };

const size = (list: Lists[string] | undefined) => (list ? list.network + list.cosmetic + list.scriptlets : 0);

export function suspiciousLosses(before: Lists, after: Lists): string[] {
  return Object.keys(before).flatMap((id) => {
    const [old, now] = [size(before[id]), size(after[id])];
    const limit = MAX_LOSS_BY_LIST[id] ?? MAX_LOSS;
    return now < old * (1 - limit) ? [`${id} went from ${old} to ${now} filters`] : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = (path: string) => (JSON.parse(readFileSync(path, 'utf8')) as BuildMeta).lists;
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const before = read(process.argv[2] ?? '');
  const after = read(join(root, 'build/chrome/rulesets/meta.json'));
  for (const id of Object.keys(after)) console.log(`${id.padEnd(20)} ${size(before[id])} → ${size(after[id])}`);
  const losses = suspiciousLosses(before, after);
  if (losses.length > 0) {
    console.error(`\nLists look broken:\n  ${losses.join('\n  ')}`);
    process.exit(1);
  }
}
