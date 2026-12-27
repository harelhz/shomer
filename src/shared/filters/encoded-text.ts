/**
 * Keeps encoded text out of the package.
 *
 * Some filters contain Base64: a site stores its settings that way, so a
 * filter that sets them has to as well. The Chrome Web Store treats it as
 * obfuscated code, and fairly so, since nobody can read what it says. Where
 * the text can be decoded, the package has the readable text and encodes it
 * when the filter runs. Filters where it can't be are left out.
 */

/** A piece of a scriptlet argument that has to be encoded before use. */
export interface EncodedPart {
  base64: string;
}

/** A scriptlet argument, split into parts if some of them are encoded. */
export type Argument = string | (string | EncodedPart)[];

/** Lists of all letters, which filters use to recognise a site's own decoder. */
const ALPHABET = /abcdefghijklmnopqrstuvwxyz|ABCDEFGHIJKLMNOPQRSTUVWXYZ/i;

const RUN = /[A-Za-z0-9+/_-]{16,}={0,2}/g;
/** Base64 can contain slashes, but one can also be next to it, as in a regex. */
const WORDS = [/[A-Za-z0-9+/]{16,}={0,2}/g, /[A-Za-z0-9+]{16,}={0,2}/g];

function decode(text: string): string | null {
  try {
    const decoded = atob(text);
    return /^[\t\r\n\x20-\x7e]+$/.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/** Finds text in `source` that is encoded, or can't be told apart from it. */
export function findEncodedText(source: string): string | null {
  for (const [run] of source.matchAll(RUN)) {
    if (ALPHABET.test(run)) continue;
    for (const words of WORDS) {
      for (const [word] of run.matchAll(words)) if (decode(word) !== null) return word;
    }
    // Encoded binary data: long, with everything mixed and no words.
    for (const [word] of run.matchAll(/[A-Za-z0-9+_]{40,}/g)) {
      if (/[a-z]/.test(word) && /[A-Z]/.test(word) && /[0-9]/.test(word)) return word;
    }
  }
  return null;
}

/** The argument in readable form, or null if it has none. */
export function readableArgument(argument: string): Argument | null {
  const parts: (string | EncodedPart)[] = [];
  let rest = argument;
  for (let found = findEncodedText(rest); found !== null; found = findEncodedText(rest)) {
    const decoded = decode(found);
    if (decoded === null || btoa(decoded) !== found || findEncodedText(decoded) !== null) return null;
    // Settings are fine, but there's no good reason to encode HTML or code.
    if (/[<>;]/.test(decoded)) return null;
    const start = rest.indexOf(found);
    if (start > 0) parts.push(rest.slice(0, start));
    parts.push({ base64: decoded });
    rest = rest.slice(start + found.length);
  }
  if (parts.length === 0) return argument;
  if (rest !== '') parts.push(rest);
  // Text before a match can be encoded in a way that has no readable form.
  return parts.some((part) => typeof part === 'string' && findEncodedText(part) !== null) ? null : parts;
}

export const originalArgument = (argument: Argument): string =>
  typeof argument === 'string'
    ? argument
    : argument.map((part) => (typeof part === 'string' ? part : btoa(part.base64))).join('');
