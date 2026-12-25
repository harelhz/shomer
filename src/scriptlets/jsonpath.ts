/**
 * The JSONPath dialect used by uBlock Origin's `json-edit` family of scriptlets.
 *
 *   ..itemSection.contents.*[?.adSlot]        delete every match
 *   .player[?.kind=="ad"].skippable=true      assign
 *   .context.client+={"screen":"WATCH"}       merge
 *   .referer=repl({"regex":"#.*$","replacement":""})
 *
 * It's RFC 9535 without slices, plus `/regex/` keys, string operators in
 * filters (`^=`, `$=`, `*=`, `=/re/`) and assignment. Queries are data, never
 * code: nothing here evaluates JavaScript.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Key = string | number | RegExp;

interface Segment {
  recursive: boolean;
  /** Keys to select; `*` selects all. */
  keys?: Key[];
  /** …or a filter the candidates must pass. */
  filter?: { query: Path; negated: boolean };
}

interface Comparison {
  op: string;
  value: any;
}

interface Path {
  segments: Segment[];
  comparison?: Comparison;
}

/** A location in the document: `parent[key]`. */
interface Node {
  parent: any;
  key: string | number;
}

type Edit =
  { kind: 'delete' } | { kind: 'set' | 'merge'; value: any } | { kind: 'replace'; regex: RegExp; replacement: string };

const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null;
const hasOwn = (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k);

class SyntaxProblem extends Error {}

class Parser {
  pos = 0;
  constructor(private readonly text: string) {}

  get rest(): string {
    return this.text.slice(this.pos);
  }

  private eat(token: string): boolean {
    if (!this.text.startsWith(token, this.pos)) return false;
    this.pos += token.length;
    return true;
  }

  private match(re: RegExp): RegExpExecArray | null {
    const m = re.exec(this.rest);
    if (m) this.pos += m[0].length;
    return m;
  }

  path(nested = false): Path {
    this.match(/^\s*[$@]?/);
    const path: Path = { segments: [] };
    while (this.pos < this.text.length) {
      this.match(/^\s+/);
      const recursive = this.eat('..');
      const dotted = recursive || this.eat('.');
      if (this.eat('[')) {
        if (dotted && !recursive) throw new SyntaxProblem();
        path.segments.push(this.bracket(recursive));
      } else if (dotted) {
        path.segments.push({ recursive, keys: [this.name()] });
      } else break;
    }
    if (nested) {
      const comparison = this.comparison();
      if (comparison) path.comparison = comparison;
    }
    return path;
  }

  private bracket(recursive: boolean): Segment {
    if (this.eat('?')) {
      const negated = this.eat('!');
      const query = this.path(true);
      this.match(/^\s+/);
      if (!this.eat(']')) throw new SyntaxProblem();
      return { recursive, filter: { query, negated } };
    }
    const keys: Key[] = [];
    do {
      this.match(/^\s+/);
      const index = this.match(/^-?\d+/);
      keys.push(index ? parseInt(index[0], 10) : (this.quoted() ?? this.name()));
      this.match(/^\s+/);
    } while (this.eat(','));
    if (!this.eat(']')) throw new SyntaxProblem();
    return { recursive, keys };
  }

  private name(): Key {
    if (this.text[this.pos] === '/') return new RegExp(this.delimited('/'));
    const m = this.match(/^(?:[A-Za-z_]\w*|\*)/);
    if (!m) throw new SyntaxProblem();
    return m[0];
  }

  private quoted(): string | null {
    const c = this.text[this.pos];
    return c === '"' || c === "'" ? this.delimited(c) : null;
  }

  /** Text up to the next unescaped `delimiter`. */
  private delimited(delimiter: string): string {
    let out = '';
    for (let i = this.pos + 1; i < this.text.length; i++) {
      const c = this.text.charAt(i);
      if (c === delimiter) {
        this.pos = i + 1;
        return out;
      }
      if (c === '\\' && this.text[i + 1] === delimiter) out += this.text[++i];
      else out += c;
    }
    throw new SyntaxProblem();
  }

  private comparison(): Comparison | null {
    this.match(/^\s+/);
    if (this.text.startsWith('=/', this.pos)) {
      this.pos++;
      const source = this.delimited('/');
      return { op: 'regex', value: new RegExp(source, this.eat('i') ? 'i' : '') };
    }
    const op = this.match(/^(?:[!=^$*]=|[<>]=?)\s*/)?.[0].trim();
    if (op === undefined) return null;
    if (this.text[this.pos] === "'") return { op, value: this.delimited("'") };
    const literal = this.match(/^(?:"(?:[^"\\]|\\.)*"|[^\]]+)/);
    if (!literal) throw new SyntaxProblem();
    return { op, value: JSON.parse(literal[0]) };
  }

  edit(): Edit {
    if (this.rest === '') return { kind: 'delete' };
    const call = /^=repl\((.+)\)$/.exec(this.rest);
    if (call?.[1]) {
      const { regex, pattern, flags, replacement } = JSON.parse(call[1]) as Record<string, string>;
      const source = regex ?? (pattern ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return { kind: 'replace', regex: new RegExp(source, flags), replacement: replacement ?? '' };
    }
    if (this.eat('+=')) return { kind: 'merge', value: JSON.parse(this.rest) };
    if (this.eat('=')) return { kind: 'set', value: JSON.parse(this.rest) };
    throw new SyntaxProblem();
  }
}

function compare({ op, value }: Comparison, actual: any): boolean {
  switch (op) {
    case '==':
      return actual === value;
    case '!=':
      return actual !== value;
    case '<':
      return actual < value;
    case '<=':
      return actual <= value;
    case '>':
      return actual > value;
    case '>=':
      return actual >= value;
    case '^=':
      return String(actual).startsWith(value);
    case '$=':
      return String(actual).endsWith(value);
    case '*=':
      return String(actual).includes(value);
    case 'regex':
      return (value as RegExp).test(String(actual));
    default:
      return false;
  }
}

function selectKeys(owner: any, keys: Key[]): (string | number)[] {
  return keys.flatMap((k): (string | number)[] => {
    if (typeof k === 'number') {
      if (!Array.isArray(owner)) return [];
      const i = k < 0 ? owner.length + k : k;
      return i in owner ? [i] : [];
    }
    if (k === '*') return Array.isArray(owner) ? [...owner.keys()] : Object.keys(owner);
    if (k instanceof RegExp) return Object.keys(owner).filter((name) => k.test(name));
    return hasOwn(owner, k) || owner[k] !== undefined ? [k] : [];
  });
}

/** Every object at or below `value`, visiting shared and cyclic references once. */
function* objectsWithin(value: any, seen = new Set<object>()): Generator<Record<string, any>> {
  if (!isObject(value) || seen.has(value)) return;
  seen.add(value);
  yield value;
  for (const k of Object.keys(value)) yield* objectsWithin(value[k], seen);
}

export class JsonPath {
  private constructor(
    private readonly path: Path,
    private readonly change: Edit,
    /** `v2:` queries always apply filters to children, as RFC 9535 does. */
    private readonly strict: boolean,
  ) {}

  /** Returns null if the query is malformed. */
  static parse(query: string): JsonPath | null {
    const strict = query.startsWith('v2:');
    const parser = new Parser(strict ? query.slice(3) : query);
    try {
      const path = parser.path();
      if (path.segments.length === 0) return null;
      return new JsonPath(path, parser.edit(), strict);
    } catch {
      return null;
    }
  }

  /** Whether the query writes values, as opposed to only deleting. */
  get assigns(): boolean {
    return this.change.kind !== 'delete';
  }

  /** The values the query selects. */
  select(root: unknown): unknown[] {
    return this.evaluate(this.path, { parent: { $: root }, key: '$' }).map((n) => n.parent[n.key]);
  }

  /** Applies the query's edit in place. Returns whether anything matched. */
  apply(root: unknown): boolean {
    const nodes = this.evaluate(this.path, { parent: { $: root }, key: '$' });
    // Backwards, so that removing array items doesn't shift the ones still to come.
    for (const { parent, key } of nodes.reverse()) this.edit(parent, key);
    return nodes.length > 0;
  }

  private edit(parent: any, key: string | number): void {
    const change = this.change;
    switch (change.kind) {
      case 'delete':
        if (Array.isArray(parent) && typeof key === 'number') parent.splice(key, 1);
        else delete parent[key];
        break;
      case 'set':
        parent[key] = change.value;
        break;
      case 'merge':
        if (Array.isArray(parent[key])) parent[key].push(...[change.value].flat());
        else if (isObject(parent[key])) Object.assign(parent[key], change.value);
        break;
      case 'replace':
        if (typeof parent[key] === 'string') parent[key] = parent[key].replace(change.regex, change.replacement);
        break;
    }
  }

  private evaluate(path: Path, start: Node): Node[] {
    let nodes = [start];
    for (const segment of path.segments) {
      nodes = nodes.flatMap((node) => this.step(segment, node));
      if (nodes.length === 0) return nodes;
    }
    const { comparison } = path;
    return comparison ? nodes.filter((n) => compare(comparison, n.parent[n.key])) : nodes;
  }

  private step(segment: Segment, node: Node): Node[] {
    const value = node.parent[node.key];
    if (!isObject(value)) return [];
    const { filter, recursive } = segment;
    // A filter right after an object tests the object itself:
    // `.client[?.name=="WEB"]` is `.client`, if its name is WEB.
    if (filter && !recursive && !this.strict && !Array.isArray(value)) return this.passes(filter, node) ? [node] : [];

    const out: Node[] = [];
    for (const owner of recursive ? objectsWithin(value) : [value]) {
      for (const key of selectKeys(owner, segment.keys ?? ['*'])) {
        const child = { parent: owner, key };
        if (!filter || this.passes(filter, child)) out.push(child);
      }
    }
    return out;
  }

  private passes(filter: NonNullable<Segment['filter']>, node: Node): boolean {
    return this.evaluate(filter.query, node).length > 0 !== filter.negated;
  }
}
