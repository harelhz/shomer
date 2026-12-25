import { describe, expect, it } from 'vitest';
import {
  evaluateCondition,
  expandIncludes,
  includedFiles,
  preprocessorEnv,
  pruneConditionals,
} from '../../src/shared/filters/preprocess';

const chrome = preprocessorEnv('chrome');
const firefox = preprocessorEnv('firefox');

describe('filter list preprocessor', () => {
  it('evaluates conditions with precedence, negation and parentheses', () => {
    expect(evaluateCondition('env_chromium', chrome)).toBe(true);
    expect(evaluateCondition('!env_chromium', chrome)).toBe(false);
    expect(evaluateCondition('env_firefox || env_chromium && !nope', chrome)).toBe(true);
    expect(evaluateCondition('!(env_firefox || env_chromium)', chrome)).toBe(false);
    expect(evaluateCondition('unknown_token', chrome)).toBe(false);
  });

  it('keeps only the branches that apply, and line numbers', () => {
    const text = [
      'a',
      '!#if env_firefox',
      'ff',
      '!#if nope',
      'x',
      '!#else',
      'y',
      '!#endif',
      '!#else',
      'cr',
      '!#endif',
      'z',
    ];
    const run = (env: typeof chrome) => pruneConditionals(text.join('\n'), env).split('\n');
    expect(run(chrome).filter(Boolean)).toEqual(['a', 'cr', 'z']);
    expect(run(firefox).filter(Boolean)).toEqual(['a', 'ff', 'y', 'z']);
    expect(run(chrome)).toHaveLength(text.length);
  });

  it('finds and expands includes', () => {
    const text = 'a\n!#include more.txt\nb';
    expect(includedFiles(text)).toEqual(['more.txt']);
    expect(expandIncludes(text, () => '$&x')).toBe('a\n$&x\nb');
  });
});
