/**
 * uBlock Origin's filter-list preprocessor directives.
 *
 * uBO's main list is mostly an index: `!#include filters-2026.txt` pulls in the
 * files that hold the bulk of the filters, and `!#if env_firefox` … `!#else` …
 * `!#endif` selects filters by browser and capability. Both look like comments
 * to a plain ABP parser, so skipping this step silently loses most of the list.
 */

/** The directive tokens that are true for a given build. */
export type PreprocessorEnv = ReadonlySet<string>;

/**
 * Shomer has the same constraints as uBlock Origin Lite (declarativeNetRequest,
 * no response-body filtering), so it opts into the filters written for it.
 */
export function preprocessorEnv(browser: 'chrome' | 'firefox'): PreprocessorEnv {
  return new Set(['ext_ubol', 'env_mv3', 'cap_user_stylesheet', browser === 'chrome' ? 'env_chromium' : 'env_firefox']);
}

const IF_RE = /^!#if\s+(.+)$/;
const INCLUDE_RE = /^!#include\s+(\S+)\s*$/;

/** Evaluates `!a && (b || c)`. Unknown tokens are false, as in uBO. */
export function evaluateCondition(expression: string, env: PreprocessorEnv): boolean {
  const tokens = expression.match(/&&|\|\||[!()]|[\w-]+/g) ?? [];
  let i = 0;
  const or = (): boolean => {
    let value = and();
    while (tokens[i] === '||') {
      i++;
      const right = and();
      value = value || right;
    }
    return value;
  };
  const and = (): boolean => {
    let value = unary();
    while (tokens[i] === '&&') {
      i++;
      const right = unary();
      value = value && right;
    }
    return value;
  };
  const unary = (): boolean => {
    const token = tokens[i++];
    if (token === '!') return !unary();
    if (token === '(') {
      const value = or();
      i++; // ')'
      return value;
    }
    return token !== undefined && env.has(token);
  };
  return or();
}

/**
 * Blanks out directives and the branches that don't apply. Line numbers are
 * preserved so that error reports still point at the right line.
 */
export function pruneConditionals(text: string, env: PreprocessorEnv): string {
  if (!text.includes('!#')) return text;
  const stack: { condition: boolean; parentActive: boolean }[] = [];
  let active = true;
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line.startsWith('!#')) return active ? line : '';
      const condition = IF_RE.exec(line);
      if (condition?.[1]) {
        const value = evaluateCondition(condition[1], env);
        stack.push({ condition: value, parentActive: active });
        active = active && value;
        return '';
      }
      const top = stack.at(-1);
      if (/^!#else\b/.test(line) && top) active = top.parentActive && !top.condition;
      else if (/^!#endif\b/.test(line) && top) {
        active = top.parentActive;
        stack.pop();
      } else if (INCLUDE_RE.test(line)) return active ? line : '';
      return '';
    })
    .join('\n');
}

/** Every file referenced with `!#include`, whether or not its branch applies. */
export function includedFiles(text: string): string[] {
  return text.split(/\r?\n/).flatMap((line) => INCLUDE_RE.exec(line)?.[1] ?? []);
}

/** Replaces each `!#include name` with the text `resolve(name)` returns. */
export function expandIncludes(text: string, resolve: (name: string) => string): string {
  return text.replace(/^!#include\s+(\S+)\s*$/gm, (_line, name: string) => resolve(name));
}
