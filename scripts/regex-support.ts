/**
 * Predicts at build time which regular expressions a browser accepts in
 * declarativeNetRequest rules. This has to be right: Chrome refuses to load an
 * extension at all if a single static rule has a regex it doesn't support.
 */
import { RE2JS } from 're2js';

/**
 * Chrome gives each regex 2 KiB of memory for its compiled RE2 program. The
 * program isn't observable from here, but its size can be estimated from
 * re2js's: a character class costs one instruction per range plus the branches
 * between them. Measured against `isRegexSupported()` on the regexes of all our
 * lists, everything Chrome rejected scored 117 or more. The e2e tests ask Chrome
 * about each regex we ship, in case that ever stops being true.
 */
const MAX_COST = 110;

interface Instruction {
  runes?: ArrayLike<number>;
}

function programCost(source: string, caseSensitive: boolean): number {
  const compiled = RE2JS.compile(source, caseSensitive ? 0 : RE2JS.CASE_INSENSITIVE) as unknown as {
    re2Input: { prog: { inst: Instruction[] } };
  };
  let cost = 0;
  for (const { runes = [] } of compiled.re2Input.prog.inst) {
    const ranges: [number, number][] = [];
    for (let i = 0; i + 1 < runes.length; i += 2) {
      const lo = runes[i] ?? 0;
      if (lo <= 0xff) ranges.push([lo, Math.min(0xff, runes[i + 1] ?? lo)]);
    }
    // RE2 folds `[A-Za-z]` into one range when ignoring case.
    const has = (lo: number, hi: number) => ranges.some(([a, b]) => a === lo && b === hi);
    const distinct = caseSensitive
      ? ranges
      : ranges.filter(([lo, hi]) => !(lo >= 65 && hi <= 90 && has(lo + 32, hi + 32)));
    cost += distinct.length > 1 ? 2 * distinct.length - 1 : 1;
  }
  return cost;
}

const isAscii = (source: string) => /^[\x20-\x7e]*$/.test(source);

export function isSupportedByChrome(source: string, caseSensitive: boolean): boolean {
  if (!isAscii(source)) return false;
  try {
    return programCost(source, caseSensitive) <= MAX_COST;
  } catch {
    return false; // look-around, back-references, huge repetitions…
  }
}

/** Firefox runs these as ordinary JavaScript regular expressions. */
export function isSupportedByFirefox(source: string): boolean {
  if (!isAscii(source)) return false;
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}
