/**
 * Scriptlet implementations.
 *
 * Each scriptlet is a small function that runs in the page's MAIN world at
 * document_start and neutralises one specific behaviour: an anti-adblock
 * check, an ad loader, a consent dialog, etc. Names and argument conventions
 * match uBlock Origin's so its lists work unchanged; the implementations are
 * Shomer's own.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  abortError,
  expandValuePlaceholders,
  isSafeValue,
  needleMatches,
  observeDom,
  onDomReady,
  onPropertyChain,
  parseNeedle,
  parseVarargs,
  patternToRegex,
  querySelectorDeep,
  runAt,
  safe,
  splitTopLevel,
  stackMatches,
  toText,
  wrapFunction,
  wrapPath,
} from './helpers';
import { JsonPath } from './jsonpath';
import {
  jsonLinesRewrite,
  jsonRewrite,
  requestMatcher,
  rewriteFetchRequests,
  rewriteFetchResponses,
  rewriteXhrResponses,
  stubFetch,
  stubXhr,
  type Rewrite,
} from './requests';

type Scriptlet = (...args: string[]) => void;

const noop = function () {};

/* -------------------------------------------------------------------------- */
/* Property traps                                                               */
/* -------------------------------------------------------------------------- */

const INVALID = Symbol('invalid');

function resolveConstant(raw: string): unknown {
  switch (raw) {
    case 'undefined':
      return undefined;
    case 'false':
      return false;
    case 'true':
      return true;
    case 'null':
      return null;
    case "''":
    case '""':
    case '':
    case 'emptyStr':
      return '';
    case 'noopFunc':
      return function () {};
    case 'trueFunc':
      return function () {
        return true;
      };
    case 'falseFunc':
      return function () {
        return false;
      };
    case 'throwFunc':
      return function () {
        throw abortError();
      };
    case 'noopCallbackFunc':
      return function () {
        return noop;
      };
    case 'noopPromiseResolve':
      return function () {
        return Promise.resolve(new Response());
      };
    case 'noopPromiseReject':
      return function () {
        return Promise.reject(new Error());
      };
    case 'emptyArr':
    case '[]':
      return [];
    case 'emptyObj':
    case '{}':
      return {};
    case 'yes':
    case 'no':
      return raw;
  }
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10);
  if (/^-?\d+\.\d+$/.test(raw)) return parseFloat(raw);
  try {
    return safe.jsonParse(raw.replace(/^json:/, ''));
  } catch {
    return INVALID;
  }
}

const isNullish = (v: unknown) => v === undefined || v === null;

const setConstant: Scriptlet = (chain = '', rawValue = '', ...extra) => {
  if (chain === '') return;
  let value = resolveConstant(rawValue);
  if (value === INVALID) return;
  const options = parseVarargs(extra);
  const wrap =
    extra.find((e) => /^as(Function|Callback|Resolved|Rejected)$/.test(e)) ??
    (options.as ? `as${options.as.charAt(0).toUpperCase()}${options.as.slice(1)}` : undefined);
  if (wrap === 'asFunction') {
    const v = value;
    value = () => v;
  } else if (wrap === 'asCallback') {
    const v = value;
    value = () => () => v;
  } else if (wrap === 'asResolved') {
    value = Promise.resolve(value);
  } else if (wrap === 'asRejected') {
    value = Promise.reject(value);
  }

  // A value of another type means the name is used for something else on this
  // page than what the filter was written for.
  const conflicts = (v: unknown) => !isNullish(v) && !isNullish(value) && typeof v !== typeof value;
  const trap = () =>
    onPropertyChain(window, chain, (owner, prop) => {
      const desc = safe.getOwnPropertyDescriptor(owner, prop);
      if ((desc && !desc.configurable) || conflicts(owner[prop])) return;
      try {
        safe.defineProperty(owner, prop, {
          configurable: true,
          enumerable: desc?.enumerable ?? true,
          get: () => value,
          set(v) {
            if (conflicts(v)) value = v;
          },
        });
      } catch {
        /* ignore */
      }
    });
  runAt(trap, options.runAt);
};

const abortOnPropertyRead: Scriptlet = (chain = '') => {
  if (chain === '') return;
  onPropertyChain(window, chain, (owner, prop) => {
    try {
      safe.defineProperty(owner, prop, {
        configurable: true,
        get() {
          throw abortError();
        },
        set: noop,
      });
    } catch {
      /* ignore */
    }
  });
};

const abortOnPropertyWrite: Scriptlet = (chain = '') => {
  if (chain === '') return;
  onPropertyChain(window, chain, (owner, prop) => {
    let value = owner[prop];
    try {
      safe.defineProperty(owner, prop, {
        configurable: true,
        get: () => value,
        set(v) {
          value = undefined;
          void v;
          throw abortError();
        },
      });
    } catch {
      /* ignore */
    }
  });
};

/** Wraps a property so that `check()` runs on every read and write. */
function guardProperty(chain: string, check: () => void): void {
  onPropertyChain(window, chain, (owner, prop) => {
    const desc = safe.getOwnPropertyDescriptor(owner, prop);
    if (desc && !desc.configurable) return;
    let value = desc && 'value' in desc ? desc.value : owner[prop];
    try {
      safe.defineProperty(owner, prop, {
        configurable: true,
        enumerable: desc?.enumerable ?? true,
        get() {
          check();
          return desc?.get ? desc.get.call(this) : value;
        },
        set(v) {
          check();
          if (desc?.set) desc.set.call(this, v);
          else value = v;
        },
      });
    } catch {
      /* ignore */
    }
  });
}

function scriptText(el: HTMLScriptElement): string {
  const text = el.textContent ?? '';
  if (text.trim() !== '') return text;
  if (el.src.startsWith('data:')) {
    try {
      const comma = el.src.indexOf(',');
      const payload = el.src.slice(comma + 1);
      return el.src.slice(0, comma).includes(';base64') ? atob(payload) : decodeURIComponent(payload);
    } catch {
      return '';
    }
  }
  return '';
}

const abortCurrentScript: Scriptlet = (target = '', needle = '', context = '') => {
  if (target === '') return;
  const reNeedle = patternToRegex(needle);
  const reContext = patternToRegex(context);
  const thisScript = document.currentScript;
  guardProperty(target, () => {
    const el = document.currentScript;
    if (!(el instanceof HTMLScriptElement) || el === thisScript) return;
    if (context !== '' && !safe.reTest(reContext, el.src)) return;
    if (!safe.reTest(reNeedle, scriptText(el))) return;
    throw abortError();
  });
};

const abortOnStackTrace: Scriptlet = (chain = '', needle = '') => {
  if (chain === '' || needle === '') return;
  guardProperty(chain, () => {
    if (stackMatches(needle)) throw abortError();
  });
};

/* -------------------------------------------------------------------------- */
/* API wrappers                                                                 */
/* -------------------------------------------------------------------------- */

function elementMatches(target: unknown, spec: string): boolean {
  if (spec === 'window') return target === window;
  if (spec === 'document') return target === document;
  try {
    return target instanceof Element && target.matches(spec);
  } catch {
    return false;
  }
}

const preventAddEventListener: Scriptlet = (type = '', pattern = '', ...extra) => {
  if (type === '' && pattern === '') return;
  const typeNeedle = parseNeedle(type);
  const handlerNeedle = parseNeedle(pattern);
  const options = parseVarargs(extra);
  const install = () =>
    wrapPath('EventTarget.prototype.addEventListener', (call) => {
      const [evType, handler] = call.args;
      let text = '';
      try {
        text = toText(typeof handler === 'function' ? handler : (handler?.handleEvent ?? handler));
      } catch {
        /* ignore */
      }
      const prevent =
        needleMatches(typeNeedle, String(evType)) &&
        needleMatches(handlerNeedle, text) &&
        (!options.elements || elementMatches(call.thisArg ?? window, options.elements));
      return prevent ? undefined : call.proceed();
    });
  runAt(install, options.runAt);
};

/** Matches a timer delay against `250`, `!250`, `100-300`, `-300` or `100-`. */
function delayMatches(spec: string, delay: unknown): boolean {
  if (spec === '' || spec === '*') return true;
  const negated = spec.startsWith('!');
  const m = /^(\d*)(-?)(\d*)$/.exec(negated ? spec.slice(1) : spec);
  if (!m) return true;
  const n = Math.floor(Number(delay) || 0);
  const min = m[1] ? parseInt(m[1], 10) : 0;
  const max = m[2] ? (m[3] ? parseInt(m[3], 10) : Infinity) : min;
  return (n >= min && n <= max) !== negated;
}

function makeTimerDefuser(timer: 'setTimeout' | 'setInterval'): Scriptlet {
  return (needle = '', delay = '') => {
    if (needle === '' && delay === '') return;
    const n = parseNeedle(needle);
    wrapFunction(window, timer, (call) => {
      if (needleMatches(n, toText(call.args[0])) && delayMatches(delay, call.args[1])) call.args[0] = noop;
      return call.proceed();
    });
  };
}

function makeTimerBooster(timer: 'setTimeout' | 'setInterval'): Scriptlet {
  return (needle = '', delay = '1000', boost = '0.05') => {
    const n = parseNeedle(needle);
    const delayValue = delay === '*' ? -1 : parseInt(delay, 10) || 1000;
    let factor = parseFloat(boost);
    if (!Number.isFinite(factor)) factor = 0.05;
    factor = Math.min(50, Math.max(0.001, factor));
    wrapFunction(window, timer, (call) => {
      const { args } = call;
      if (needleMatches(n, toText(args[0])) && (delayValue === -1 || Number(args[1]) === delayValue)) {
        args[1] = Number(args[1] ?? 0) * factor;
      }
      return call.proceed();
    });
  };
}

const preventRequestAnimationFrame: Scriptlet = (needle = '') => {
  const n = parseNeedle(needle);
  wrapFunction(window, 'requestAnimationFrame', (call) => {
    if (needleMatches(n, toText(call.args[0]))) call.args[0] = noop;
    return call.proceed();
  });
};

/**
 * Without a delay, `window.open()` returns null like a pop-up blocker would.
 * With one, the page gets a decoy window for that many seconds, for scripts
 * that check whether their pop-up really opened.
 */
const preventWindowOpen: Scriptlet = (pattern = '', delay = '', decoy = '') => {
  const n = parseNeedle(pattern);
  const lifetime = (parseFloat(delay) || 0) * 1000;
  wrapFunction(window, 'open', (call) => {
    if (!needleMatches(n, call.args.join(' '))) return call.proceed();
    if (delay === '') return null;
    if (decoy === 'blank') {
      call.args[0] = 'about:blank';
      const popup = call.proceed() as Window | null;
      safe.setTimeout(() => popup?.close(), lifetime);
      return popup;
    }
    const url = String(call.args[0] ?? '');
    const frame = document.createElement(decoy === 'obj' ? 'object' : 'iframe');
    if (frame instanceof HTMLIFrameElement) frame.src = url;
    else frame.data = url;
    for (const [prop, value] of [
      ['position', 'fixed'],
      ['top', '-1px'],
      ['width', '1px'],
      ['height', '1px'],
    ] as const) {
      frame.style.setProperty(prop, value, 'important');
    }
    (document.body ?? document.documentElement).appendChild(frame);
    safe.setTimeout(() => frame.remove(), lifetime);
    const popup = frame.contentWindow;
    if (!popup) return null;
    try {
      safe.defineProperty(popup, 'closed', { value: false });
    } catch {
      /* cross-origin */
    }
    return popup;
  });
};

const preventEval: Scriptlet = (needle = '') => {
  const n = parseNeedle(needle);
  wrapFunction(window, 'eval', (call) => (needleMatches(n, String(call.args[0])) ? undefined : call.proceed()));
};

const makePreventFetch =
  (trusted: boolean): Scriptlet =>
  (propsToMatch = '', responseBody = '', responseType = '', ...extra) => {
    if (propsToMatch === '' && responseBody === '') return;
    stubFetch(propsToMatch, responseBody, responseType, parseInt(parseVarargs(extra).throttle ?? '', 10) || 0, trusted);
  };

const makePreventXhr =
  (trusted: boolean): Scriptlet =>
  (propsToMatch = '', directive = '') => {
    if (propsToMatch === '' && directive === '') return;
    stubXhr(propsToMatch, directive, trusted);
  };

/* -------------------------------------------------------------------------- */
/* JSON pruning                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Finds `a.b.c`-style paths and, if `prune` is set, deletes what they lead to.
 * `[]` and `{}` stand for every item of an array or object, `*` for every key.
 * `[-]` and `{-}` delete the items in which the rest of the path exists, so
 * `items.[-].isAd` removes the ads and keeps everything else.
 */
function walkPath(obj: any, segments: readonly string[], prune: boolean): boolean {
  if (obj === null || typeof obj !== 'object') return false;
  const [head, ...rest] = segments;
  if (head === undefined) return true;
  const isArray = Array.isArray(obj);
  if (head === '[-]' || head === '{-}') {
    if (isArray !== (head === '[-]')) return false;
    const doomed = Object.keys(obj).filter((k) => (rest.length === 0 ? true : walkPath(obj[k], rest, false)));
    if (prune) {
      for (const k of doomed.reverse()) {
        if (isArray) obj.splice(Number(k), 1);
        else delete obj[k];
      }
    }
    return doomed.length > 0;
  }
  let keys: string[];
  if (head === '[]' || head === '{}') keys = isArray === (head === '[]') ? Object.keys(obj) : [];
  else if (head === '*') keys = Object.keys(obj);
  else keys = Object.prototype.hasOwnProperty.call(obj, head) ? [head] : [];
  let found = false;
  for (const key of keys) {
    if (rest.length > 0) found = walkPath(obj[key], rest, prune) || found;
    else {
      if (prune) delete obj[key];
      found = true;
    }
  }
  return found;
}

/** Splits a space-separated list of paths; `a[].b` is accepted for `a.[].b`. */
const parsePaths = (text: string) =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .map((path) => path.replace(/([^.])\[\]/g, '$1.[]').split('.'));

function makePruner(propsToRemove: string, requiredPaths: string, stack?: string): (obj: unknown) => boolean {
  const remove = parsePaths(propsToRemove);
  const required = parsePaths(requiredPaths);
  return (obj) => {
    if (!required.every((path) => walkPath(obj, path, false)) || !stackMatches(stack)) return false;
    let pruned = false;
    for (const path of remove) pruned = walkPath(obj, path, true) || pruned;
    return pruned;
  };
}

/** Runs `edit` on everything that comes out of `JSON.parse` and `Response.json()`. */
function editParsedJson(edit: (obj: any) => unknown, sourceMatches: (text: string) => boolean = () => true): void {
  const apply = (obj: unknown) => {
    try {
      if (typeof obj === 'object' && obj !== null) edit(obj);
    } catch {
      /* leave it alone */
    }
    return obj;
  };
  wrapFunction(JSON, 'parse', (call) => {
    const obj: unknown = call.proceed();
    return sourceMatches(String(call.args[0])) ? apply(obj) : obj;
  });
  wrapFunction(Response.prototype, 'json', (call) => (call.proceed() as Promise<unknown>).then(apply));
}

const jsonPrune: Scriptlet = (propsToRemove = '', requiredPaths = '', stack = '') => {
  if (propsToRemove !== '') editParsedJson(makePruner(propsToRemove, requiredPaths, stack));
};

const jsonPruneFetchResponse: Scriptlet = (propsToRemove = '', requiredPaths = '', ...extra) => {
  if (propsToRemove === '') return;
  const { propsToMatch = '', stackToMatch } = parseVarargs(extra);
  rewriteFetchResponses(
    requestMatcher(propsToMatch),
    jsonRewrite(makePruner(propsToRemove, requiredPaths, stackToMatch)),
  );
};

const jsonPruneXhrResponse: Scriptlet = (propsToRemove = '', requiredPaths = '', ...extra) => {
  if (propsToRemove === '') return;
  const { propsToMatch = '', stackToMatch } = parseVarargs(extra);
  const prune = makePruner(propsToRemove, requiredPaths, stackToMatch);
  rewriteXhrResponses(requestMatcher(propsToMatch), jsonRewrite(prune), prune);
};

const evaldataPrune: Scriptlet = (propsToRemove = '', requiredPaths = '') => {
  if (propsToRemove === '') return;
  const prune = makePruner(propsToRemove, requiredPaths);
  wrapFunction(window, 'eval', (call) => {
    const result: unknown = call.proceed();
    if (typeof result === 'object') prune(result);
    return result;
  });
};

/* -------------------------------------------------------------------------- */
/* JSONPath editing                                                             */
/* -------------------------------------------------------------------------- */

/** Parses a query, refusing ones that write values unless the scriptlet is trusted. */
function parseQuery(query: string, trusted: boolean): JsonPath | null {
  const path = JsonPath.parse(query);
  return path && (trusted || !path.assigns) ? path : null;
}

/** Builds the trusted and untrusted variants of a scriptlet whose query is its first argument. */
const jsonEditor = (install: (edit: (obj: any) => boolean, options: Record<string, string>) => void) =>
  [false, true].map((trusted): Scriptlet => (query = '', ...extra) => {
    const path = parseQuery(query, trusted);
    if (path) install((obj) => path.apply(obj), parseVarargs(extra));
  }) as [Scriptlet, Scriptlet];

const [jsonEdit, trustedJsonEdit] = jsonEditor((edit, options) => {
  const re = patternToRegex(options.matches ?? '');
  editParsedJson(edit, (text) => safe.reTest(re, text));
});
const [jsonEditFetchResponse, trustedJsonEditFetchResponse] = jsonEditor((edit, options) =>
  rewriteFetchResponses(requestMatcher(options.propsToMatch ?? ''), jsonRewrite(edit)),
);
const [jsonEditXhrResponse, trustedJsonEditXhrResponse] = jsonEditor((edit, options) =>
  rewriteXhrResponses(requestMatcher(options.propsToMatch ?? ''), jsonRewrite(edit), edit),
);
const [jsonEditFetchRequest, trustedJsonEditFetchRequest] = jsonEditor((edit, options) =>
  rewriteFetchRequests(requestMatcher(options.propsToMatch ?? ''), jsonRewrite(edit)),
);
const [jsonlEditFetchResponse, trustedJsonlEditFetchResponse] = jsonEditor((edit, options) =>
  rewriteFetchResponses(requestMatcher(options.propsToMatch ?? ''), jsonLinesRewrite(edit)),
);
const [jsonlEditXhrResponse, trustedJsonlEditXhrResponse] = jsonEditor((edit, options) =>
  rewriteXhrResponses(requestMatcher(options.propsToMatch ?? ''), jsonLinesRewrite(edit)),
);

/** Edits an object on its way into a function. The caller's object is left untouched. */
const makeEditInboundObject =
  (trusted: boolean): Scriptlet =>
  (chain = '', position = '', query = '') => {
    const path = parseQuery(query, trusted);
    const index = parseInt(position, 10);
    if (!path || chain === '' || Number.isNaN(index)) return;
    wrapPath(chain, (call) => {
      const i = index < 0 ? call.args.length + index : index;
      const value: unknown = call.args[i];
      if (typeof value === 'object' && value !== null) {
        try {
          const copy: unknown = structuredClone(value);
          if (path.apply(copy)) call.args[i] = copy;
        } catch {
          /* not cloneable */
        }
      }
      return call.proceed();
    });
  };

/** Edits the object a function returns. */
const makeEditOutboundObject =
  (trusted: boolean): Scriptlet =>
  (chain = '', query = '') => {
    const path = parseQuery(query, trusted);
    if (!path || chain === '') return;
    wrapPath(chain, (call) => {
      const result: unknown = call.proceed();
      if (result instanceof Promise) {
        return result.then((value: unknown) => {
          path.apply(value);
          return value;
        });
      }
      path.apply(result);
      return result;
    });
  };

/** Edits an object when the page stores it in, or reads it from, a property. */
const makeEditObjectOn =
  (event: 'get' | 'set', trusted: boolean): Scriptlet =>
  (chain = '', query = '') => {
    const path = parseQuery(query, trusted);
    if (!path || chain === '') return;
    onPropertyChain(window, chain, (owner, prop) => {
      let value = owner[prop];
      path.apply(value);
      try {
        safe.defineProperty(owner, prop, {
          configurable: true,
          enumerable: true,
          get() {
            if (event === 'get') path.apply(value);
            return value;
          },
          set(v) {
            value = v;
            if (event === 'set') path.apply(value);
          },
        });
      } catch {
        /* ignore */
      }
    });
  };

/* -------------------------------------------------------------------------- */
/* Text, XML and playlist responses                                             */
/* -------------------------------------------------------------------------- */

const replaceIn =
  (pattern: string, replacement: string): Rewrite =>
  (text) => {
    const re = patternToRegex(pattern === '*' ? '/^.*$/s' : pattern);
    return safe.strReplace(text, re, replacement);
  };

const replaceFetchResponse: Scriptlet = (pattern = '', replacement = '', propsToMatch = '') => {
  if (pattern !== '') rewriteFetchResponses(requestMatcher(propsToMatch), replaceIn(pattern, replacement));
};

const replaceXhrResponse: Scriptlet = (pattern = '', replacement = '', propsToMatch = '') => {
  if (pattern !== '') rewriteXhrResponses(requestMatcher(propsToMatch), replaceIn(pattern, replacement));
};

function rewriteResponses(urlPattern: string, rewrite: Rewrite): void {
  const re = patternToRegex(urlPattern);
  const matches = ({ url }: Record<string, unknown>) => safe.reTest(re, String(url));
  rewriteFetchResponses(matches, rewrite);
  rewriteXhrResponses(matches, rewrite);
}

const xmlPrune: Scriptlet = (selector = '', requiredSelector = '', urlPattern = '') => {
  if (selector === '') return;
  const xpath = /^xpath\((.+)\)$/s.exec(selector)?.[1];
  rewriteResponses(urlPattern, (text) => {
    if (!/^\s*</.test(text)) return text;
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    if (requiredSelector !== '' && !doc.querySelector(requiredSelector)) return text;
    let nodes: (Node | null)[];
    if (xpath) {
      const result = doc.evaluate(xpath, doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      nodes = Array.from({ length: result.snapshotLength }, (_, i) => result.snapshotItem(i));
    } else nodes = [...doc.querySelectorAll(selector)];
    if (nodes.length === 0) return text;
    for (const node of nodes) {
      if (node instanceof Attr) node.ownerElement?.removeAttributeNode(node);
      else (node as Element | null)?.remove();
    }
    return new XMLSerializer().serializeToString(doc);
  });
};

/** Drops ad segments from HLS playlists. */
const m3uPrune: Scriptlet = (pattern = '', urlPattern = '') => {
  if (pattern === '') return;
  const re = /^\/.+\/[gmsi]*$/.test(pattern)
    ? patternToRegex(pattern)
    : new RegExp(pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*?'));
  rewriteResponses(urlPattern, (text) => {
    if (!/^\s*#EXTM3U/.test(text)) return text;
    // A multiline expression describes the block to remove…
    if (re.multiline) {
      const flags = [...new Set(`${re.flags}s`)].join('');
      return safe.strReplace(text, new RegExp(re.source, flags), '').replace(/\n{2,}/g, '\n');
    }
    // …anything else matches the URL of a segment, which follows its #EXTINF line.
    const lines = text.split(/\r?\n/);
    const kept: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]?.startsWith('#EXTINF') && safe.reTest(re, lines[i + 1] ?? '')) {
        i += lines[i + 2]?.startsWith('#EXT-X-DISCONTINUITY') ? 2 : 1;
      } else kept.push(lines[i] ?? '');
    }
    return kept.join('\n');
  });
};

/* -------------------------------------------------------------------------- */
/* Cookies & storage                                                            */
/* -------------------------------------------------------------------------- */

function readCookie(name: string): string | null {
  for (const part of document.cookie.split(/;\s*/)) {
    const eq = part.indexOf('=');
    const key = eq === -1 ? part : part.slice(0, eq);
    if (key === name) return eq === -1 ? '' : part.slice(eq + 1);
  }
  return null;
}

function writeCookie(name: string, value: string, path: string, expiresSec?: number, domain?: string): boolean {
  if (/[;\s]/.test(name) || value.includes(';')) return false;
  let cookie = `${name}=${value}`;
  if (domain) cookie += `; domain=${domain}`;
  if (path !== 'none') cookie += `; path=${path || '/'}`;
  if (expiresSec !== undefined) cookie += `; expires=${new Date(Date.now() + expiresSec * 1000).toUTCString()}`;
  if (location.protocol === 'https:') cookie += '; Secure; SameSite=Lax';
  try {
    document.cookie = cookie;
  } catch {
    return false;
  }
  return readCookie(name) === value;
}

function makeSetCookie(trusted: boolean, reload: boolean): Scriptlet {
  return (name = '', rawValue = '', third = '', fourth = '', ...extra) => {
    if (name === '') return;
    let value: string;
    let expires: number | undefined;
    let path: string;
    if (trusted) {
      value = expandValuePlaceholders(rawValue);
      const offset = third.trim();
      if (offset === '1day') expires = 86400;
      else if (offset === '1year') expires = 31536000;
      else if (/^\d+$/.test(offset)) expires = parseInt(offset, 10);
      path = fourth;
    } else {
      if (!isSafeValue(rawValue)) return;
      value = encodeURIComponent(rawValue);
      path = third;
    }
    if (readCookie(name) === value) return;
    const wasSet = readCookie(name) !== null;
    if (writeCookie(name, value, path, expires, trusted ? parseVarargs(extra).domain : undefined) && reload && !wasSet)
      location.reload();
  };
}

function makeSetStorageItem(kind: 'localStorage' | 'sessionStorage', trusted: boolean): Scriptlet {
  return (key = '', rawValue = '') => {
    if (key === '') return;
    let storage: Storage;
    try {
      storage = window[kind];
    } catch {
      return;
    }
    if (rawValue === '$remove$' || rawValue === 'undefined') {
      storage.removeItem(key);
      return;
    }
    let value: string;
    if (trusted) {
      value = expandValuePlaceholders(rawValue);
    } else {
      if (!isSafeValue(rawValue)) return;
      value = rawValue === 'emptyArr' ? '[]' : rawValue === 'emptyObj' ? '{}' : rawValue;
    }
    try {
      storage.setItem(key, value);
    } catch {
      /* quota or disabled */
    }
  };
}

const cookieRemover: Scriptlet = (needle = '', ...extra) => {
  const re = patternToRegex(needle);
  const remove = () => {
    for (const part of document.cookie.split(/;\s*/)) {
      const name = part.split('=', 1)[0] ?? '';
      if (name === '' || !safe.reTest(re, name)) continue;
      const expired = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
      const labels = location.hostname.split('.');
      for (let i = 0; i < labels.length - 1; i++) {
        const domain = labels.slice(i).join('.');
        document.cookie = `${expired}; path=/; domain=${domain}`;
        document.cookie = `${expired}; path=/; domain=.${domain}`;
      }
      document.cookie = `${expired}; path=/`;
      document.cookie = expired;
    }
  };
  remove();
  onDomReady(remove);
  window.addEventListener('beforeunload', remove);
  for (const event of (parseVarargs(extra).when ?? '').split(/\s+/).filter(Boolean)) {
    document.addEventListener(event, remove, { passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') remove();
  });
};

/* -------------------------------------------------------------------------- */
/* DOM                                                                          */
/* -------------------------------------------------------------------------- */

function checkExtraMatch(spec: string): boolean {
  for (let cond of splitTopLevel(spec)) {
    const negated = cond.startsWith('!');
    if (negated) cond = cond.slice(1);
    const m = /^(cookie|localStorage):(.+)$/.exec(cond);
    if (!m?.[1] || !m[2]) continue;
    const re = patternToRegex(m[2]);
    let found = false;
    if (m[1] === 'cookie') {
      found = document.cookie.split(/;\s*/).some((c) => safe.reTest(re, c.split('=', 1)[0] ?? ''));
    } else {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          if (safe.reTest(re, localStorage.key(i) ?? '')) found = true;
        }
      } catch {
        /* storage disabled */
      }
    }
    if (found === negated) return false;
  }
  return true;
}

const trustedClickElement: Scriptlet = (selectors = '', extraMatch = '', delay = '') => {
  const queue = splitTopLevel(selectors);
  if (queue.length === 0) return;
  if (extraMatch !== '' && !checkExtraMatch(extraMatch)) return;
  const pause = Math.min(10000, Math.max(100, parseInt(delay, 10) || 100));
  const deadline = Date.now() + 10000;
  let busy = false;

  const step = () => {
    if (busy || queue.length === 0 || Date.now() > deadline) return;
    const el = querySelectorDeep(queue[0] ?? '');
    if (!el) return;
    busy = true;
    // Give the page a moment to attach its handlers before clicking.
    safe.setTimeout(() => {
      busy = false;
      if (el.isConnected && el instanceof HTMLElement) {
        el.click();
        queue.shift();
      }
      step();
    }, pause);
  };
  observeDom(step, 10000, true);
};

function runOnElements(selector: string, behavior: string, fn: (el: Element) => void): void {
  const apply = () => {
    try {
      document.querySelectorAll(selector).forEach(fn);
    } catch {
      /* invalid selector */
    }
  };
  if (behavior.includes('asap')) apply();
  if (behavior.includes('stay')) observeDom(apply, 0, true);
  else if (behavior.includes('complete')) window.addEventListener('load', apply, { once: true });
  else observeDom(apply, 10000, true);
}

const removeAttr: Scriptlet = (attrs = '', selector = '', behavior = '') => {
  const names = attrs.split(/\s*\|\s*/).filter(Boolean);
  if (names.length === 0) return;
  const sel = selector || names.map((a) => `[${a}]`).join(',');
  runOnElements(sel, behavior, (el) => names.forEach((a) => el.removeAttribute(a)));
};

const removeClass: Scriptlet = (classes = '', selector = '', behavior = '') => {
  const names = classes.split(/\s*\|\s*/).filter(Boolean);
  if (names.length === 0) return;
  const sel = selector || names.map((c) => `.${CSS.escape(c)}`).join(',');
  runOnElements(sel, behavior, (el) => el.classList.remove(...names));
};

const makeSetAttr =
  (trusted: boolean): Scriptlet =>
  (selector = '', attr = '', value = '') => {
    if (selector === '' || attr === '' || /^on/i.test(attr)) return;
    const copyFrom = /^\[([\w-]+)\]$/.exec(value)?.[1];
    if (!copyFrom && !trusted && !isSafeValue(value)) return;
    runOnElements(selector, 'stay', (el) => {
      const v = copyFrom ? el.getAttribute(copyFrom) : value;
      if (v !== null && el.getAttribute(attr) !== v) el.setAttribute(attr, v);
    });
  };

/**
 * Sets the text of a node, also on pages that enforce Trusted Types (YouTube
 * does), where assigning a plain string to a script would throw.
 */
function setText(node: Node, text: string): void {
  try {
    node.textContent = text;
  } catch {
    const { trustedTypes } = window as any;
    const policy = trustedTypes?.createPolicy(`p${Math.random().toString(36).slice(2)}`, {
      createScript: (s: string) => s,
    });
    node.textContent = policy?.createScript(text) ?? node.textContent;
  }
}

function observeTextNodes(nodeName: string, onNode: (node: Node) => boolean): void {
  const reNode = patternToRegex(nodeName, 'i');
  const matchesName = (node: Node) =>
    nodeName.startsWith('/')
      ? safe.reTest(reNode, node.nodeName)
      : node.nodeName.toLowerCase() === nodeName.toLowerCase();
  const own = document.currentScript;
  const visit = (node: Node) => {
    if (node !== own && matchesName(node)) onNode(node);
  };
  const observer = new safe.MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        visit(node);
        if (node.nodeType === Node.TEXT_NODE && node.parentNode) visit(node.parentNode);
      }
    }
    observer.takeRecords(); // our own edits
  });
  observer.observe(document, { childList: true, subtree: true });
  document.querySelectorAll('*').forEach(visit);
}

const removeNodeText: Scriptlet = (nodeName = '', pattern = '', ...extra) =>
  replaceNodeText(nodeName, '/^.*$/s', '', 'condition', pattern, ...extra);

const replaceNodeText: Scriptlet = (nodeName = '', pattern = '', replacement = '', ...extra) => {
  if (nodeName === '' || pattern === '') return;
  const re = patternToRegex(pattern, 's');
  const options = parseVarargs(extra);
  const condition = parseNeedle(options.condition ?? options.includes ?? '');
  const text = expandValuePlaceholders(replacement);
  observeTextNodes(nodeName, (node) => {
    const before = node.textContent ?? '';
    if (before === '' || !needleMatches(condition, before)) return false;
    const after = safe.strReplace(before, re, text);
    if (after === before) return false;
    setText(node, after);
    return true;
  });
};

/** Extracts a destination from a redirect link: `?url`, optionally followed by more steps. */
function followUrlSteps(href: string, steps: string[]): string | null {
  let value: string | null = href;
  try {
    for (const step of steps) {
      if (value === null) return null;
      if (step.startsWith('?')) value = new URL(value).searchParams.get(step.slice(1));
      else if (step === '-base64') value = atob(value);
      else if (step === '-uricomponent') value = decodeURIComponent(value);
      else if (step === '+https') value = value.replace(/^https?:\/\/|^/, 'https://');
      else return null;
    }
  } catch {
    return null;
  }
  return value;
}

const hrefSanitizer: Scriptlet = (selector = '', source = 'text') => {
  if (selector === '') return;
  const sanitize = (el: Element) => {
    if (!(el instanceof HTMLAnchorElement)) return;
    let candidate: string | null = null;
    if (source === 'text' || source === '') candidate = el.textContent?.trim() ?? null;
    else if (source.startsWith('?')) candidate = followUrlSteps(el.href, source.split(/\s+/));
    else if (/^\[[\w-]+\]$/.test(source)) candidate = el.getAttribute(source.slice(1, -1));
    if (!candidate || !/^https?:\/\//.test(candidate)) return;
    try {
      el.href = new URL(candidate).href;
    } catch {
      /* invalid URL */
    }
  };
  runOnElements(selector, 'stay', sanitize);
};

const refreshDefuser: Scriptlet = () => {
  runOnElements('meta[http-equiv="refresh" i]', '', (el) => el.remove());
};

const disableNewtabLinks: Scriptlet = () => {
  document.addEventListener(
    'click',
    (ev) => {
      const link = (ev.target as Element | null)?.closest?.('a[target]');
      if (link) link.removeAttribute('target');
    },
    true,
  );
};

/* -------------------------------------------------------------------------- */
/* Misc                                                                         */
/* -------------------------------------------------------------------------- */

const nowebrtc: Scriptlet = () => {
  const Stub = function (this: any) {
    this.localDescription = null;
    this.remoteDescription = null;
  } as unknown as { prototype: Record<string, unknown> };
  Stub.prototype = {
    close: noop,
    createDataChannel: noop,
    createOffer: () => Promise.reject(new DOMException('Not allowed', 'NotAllowedError')),
    createAnswer: () => Promise.reject(new DOMException('Not allowed', 'NotAllowedError')),
    setLocalDescription: () => Promise.resolve(),
    setRemoteDescription: () => Promise.resolve(),
    addIceCandidate: () => Promise.resolve(),
    addEventListener: noop,
    removeEventListener: noop,
    getStats: () => Promise.resolve(new Map()),
  };
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
    if (name in window) (window as any)[name] = Stub;
  }
};

const fuckadblockDefuser: Scriptlet = () => {
  function Detector(this: any) {}
  const proto = Detector.prototype as Record<string, unknown>;
  proto.check = noop;
  proto.clearEvent = noop;
  proto.emitEvent = noop;
  proto.setOption = noop;
  proto.on = function (this: unknown, detected: boolean, fn: () => void) {
    if (!detected) fn();
    return this;
  };
  proto.onDetected = function (this: unknown) {
    return this;
  };
  proto.onNotDetected = function (this: unknown, fn: () => void) {
    fn();
    return this;
  };
  const instance = new (Detector as any)();
  for (const [name, value] of [
    ['FuckAdBlock', Detector],
    ['BlockAdBlock', Detector],
    ['fuckAdBlock', instance],
    ['blockAdBlock', instance],
  ] as const) {
    try {
      safe.defineProperty(window, name, { value, writable: false, configurable: false });
    } catch {
      /* already defined */
    }
  }
};

/* -------------------------------------------------------------------------- */
/* Trusted function wrappers                                                    */
/* -------------------------------------------------------------------------- */

const replaceArgument: Scriptlet = (chain = '', position = '', value = '', ...extra) => {
  if (chain === '' || position === '') return;
  let replace: (before: any) => unknown;
  if (value.startsWith('repl:/')) {
    const m = /^\/((?:[^/\\]|\\.|\[(?:[^\]\\]|\\.)*\])+)\/((?:[^/\\]|\\.)*)\/([a-z]*)$/s.exec(value.slice(5));
    if (!m?.[1]) return;
    const re = new RegExp(m[1], m[3]);
    const replacement = (m[2] ?? '').replaceAll('\\/', '/');
    replace = (before) => String(before).replace(re, replacement);
  } else if (value.startsWith('add:')) {
    const delta = parseFloat(value.slice(4));
    replace = (before) => Number(before) + delta;
  } else {
    const constant = resolveConstant(value);
    if (constant === INVALID) return;
    replace = () => constant;
  }
  const condition = parseNeedle(parseVarargs(extra).condition ?? '');
  const index = parseInt(position, 10) || 0;
  wrapPath(chain, (call) => {
    if (position === 'this') {
      if (needleMatches(condition, toText(call.thisArg))) call.thisArg = replace(call.thisArg);
      return call.proceed();
    }
    const i = index < 0 ? call.args.length + index : index;
    if (i in call.args && needleMatches(condition, toText(call.args[i]))) call.args[i] = replace(call.args[i]);
    return call.proceed();
  });
};

const replaceOutboundText: Scriptlet = (chain = '', pattern = '', replacement = '', ...extra) => {
  if (chain === '' || pattern === '') return;
  const re = patternToRegex(pattern);
  const options = parseVarargs(extra);
  const condition = parseNeedle(options.condition ?? '');
  const base64 = options.encoding === 'base64';
  wrapPath(chain, (call) => {
    const result: unknown = call.proceed();
    if (typeof result !== 'string') return result;
    try {
      const before = base64 ? atob(result) : result;
      if (!needleMatches(condition, before)) return result;
      const after = safe.strReplace(before, re, replacement);
      if (after === before) return result;
      return base64 ? btoa(after) : after;
    } catch {
      return result;
    }
  });
};

/** One `|`-separated element of a call signature; undefined accepts anything. */
function parseSignaturePart(part: string): ((value: unknown) => boolean) | undefined {
  const quoted = /^"(.*)"$/s.exec(part)?.[1];
  if (quoted !== undefined || /^\/.+\/$/.test(part)) {
    const re = patternToRegex(quoted ?? part);
    return (value) => safe.reTest(re, toText(value));
  }
  const constants: Record<string, unknown> = { true: true, false: false, null: null, undefined: undefined };
  return part in constants ? (value) => value === constants[part] : undefined;
}

const suppressNativeMethod: Scriptlet = (chain = '', signature = '', how = '', stack = '') => {
  if (chain === '' || signature === '') return;
  const tests = signature.split(/\s*\|\s*/).map(parseSignaturePart);
  wrapPath(chain, (call) => {
    if (!tests.every((test, i) => !test || test(call.args[i])) || !stackMatches(stack)) return call.proceed();
    if (how === 'abort') throw abortError();
    return undefined;
  });
};

/**
 * Pages can dodge scriptlets by creating an about:blank frame and borrowing its
 * untouched `fetch` or `JSON`. When a frame is inserted through `chain`, this
 * hands it the (patched) functions of the main page instead.
 */
const preventDomBypass: Scriptlet = (chain = '', targets = '') => {
  if (chain === '') return;
  const frames = 'iframe,frame,object';
  wrapPath(chain, (call) => {
    const inserted: Element[] = [];
    for (const arg of call.args) {
      if (arg instanceof Element && arg.matches(frames)) inserted.push(arg);
      if (arg instanceof Element || arg instanceof DocumentFragment) inserted.push(...arg.querySelectorAll(frames));
    }
    const result: unknown = call.proceed();
    for (const frame of inserted as HTMLIFrameElement[]) {
      try {
        const inner = frame.contentWindow as any;
        if (!inner || !['about:blank', location.href].includes(inner.location.href)) continue;
        if (targets === '') {
          safe.defineProperty(frame, 'contentWindow', { value: window });
          continue;
        }
        for (const target of targets.split(/\s+/)) {
          const path = target.split('.');
          const name = path.pop() ?? '';
          const from = path.reduce((o: any, k) => o[k], window);
          path.reduce((o: any, k) => o[k], inner)[name] = from[name];
        }
      } catch {
        /* cross-origin */
      }
    }
    return result;
  });
};

const overrideElementMethod: Scriptlet = (chain = '', selector = '', disposition = '') => {
  if (chain === '') return;
  const value = disposition === '' ? undefined : resolveConstant(disposition);
  wrapPath(chain, (call) => {
    if (selector !== '' && !elementMatches(call.thisArg, selector)) return call.proceed();
    if (disposition === 'throw') throw abortError();
    return value === INVALID ? undefined : value;
  });
};

const createHtml: Scriptlet = (parentSelector = '', html = '', duration = '', ...extra) => {
  // Not in frames: the HTML may itself contain some, and this would never end.
  if (parentSelector === '' || html === '' || window !== window.top) return;
  const lifetime = parseInt(duration, 10);
  let done = false;
  const insert = () => {
    if (done) return;
    const parent = document.querySelector(parentSelector);
    if (!parent) return;
    done = true;
    const nodes = [...new DOMParser().parseFromString(html, 'text/html').body.childNodes];
    parent.append(...nodes.map((n) => document.adoptNode(n)));
    if (!Number.isNaN(lifetime)) safe.setTimeout(() => nodes.forEach((n) => n.parentNode?.removeChild(n)), lifetime);
  };
  runAt(() => observeDom(insert, 30_000, true), parseVarargs(extra).runAt);
};

/** Ignores assignments to `innerHTML` that match. */
const preventInnerHtml: Scriptlet = (selector = '', pattern = '') => {
  const needle = parseNeedle(pattern);
  const desc = safe.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (!desc?.set) return;
  const write = desc.set;
  safe.defineProperty(Element.prototype, 'innerHTML', {
    ...desc,
    set(this: Element, value) {
      const prevent = (selector === '' || elementMatches(this, selector)) && needleMatches(needle, String(value));
      if (!prevent) write.call(this, value);
    },
  });
};

/** Lies about computed styles, for anti-adblock scripts that check if a bait is visible. */
const spoofCss: Scriptlet = (selector = '', ...declarations) => {
  if (selector === '') return;
  const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const spoofed = new Map<string, string>();
  for (let i = 0; i + 1 < declarations.length; i += 2) {
    spoofed.set(camel(declarations[i] ?? ''), declarations[i + 1] ?? '');
  }
  wrapFunction(window, 'getComputedStyle', (call) => {
    const style = call.proceed() as CSSStyleDeclaration;
    if (!elementMatches(call.args[0], selector)) return style;
    return new safe.Proxy(style, {
      get(target, prop) {
        if (prop === 'getPropertyValue') {
          return (name: string) => spoofed.get(camel(name)) ?? target.getPropertyValue(name);
        }
        const value: unknown = safe.Reflect.get(target, prop);
        if (typeof value === 'function') return value.bind(target);
        return typeof prop === 'string' ? (spoofed.get(camel(prop)) ?? value) : value;
      },
    });
  });
  wrapPath('Element.prototype.getBoundingClientRect', (call) => {
    const rect = call.proceed() as DOMRect;
    if (!(spoofed.has('width') || spoofed.has('height')) || !elementMatches(call.thisArg, selector)) return rect;
    const size = (name: string, real: number) => parseFloat(spoofed.get(name) ?? '') || real;
    return new DOMRect(rect.x, rect.y, size('width', rect.width), size('height', rect.height));
  });
};

const preventCanvas: Scriptlet = (contextType = '') => {
  const needle = parseNeedle(contextType);
  wrapPath('HTMLCanvasElement.prototype.getContext', (call) =>
    needleMatches(needle, String(call.args[0])) ? null : call.proceed(),
  );
};

const preventNavigation: Scriptlet = (pattern = '') => {
  if (pattern === '') return;
  const needle = parseNeedle(pattern === 'location.href' ? location.href : pattern);
  const { navigation } = window as unknown as { navigation?: EventTarget };
  navigation?.addEventListener('navigate', (event) => {
    const { destination } = event as Event & { destination: { url: string } };
    if (needleMatches(needle, destination.url)) event.preventDefault();
  });
};

/** Stops pages from placing a (typically malicious) command on the clipboard. */
const preventClipboardWrite: Scriptlet = (pattern = '') => {
  const needle = parseNeedle(pattern);
  wrapPath('Clipboard.prototype.writeText', (call) =>
    needleMatches(needle, String(call.args[0])) ? Promise.resolve() : call.proceed(),
  );
  wrapPath('Document.prototype.execCommand', (call) => {
    if (/^(copy|cut)$/i.test(String(call.args[0]))) {
      const active = document.activeElement;
      const text = active && 'value' in active ? String(active.value) : String(getSelection());
      if (needleMatches(needle, text)) return false;
    }
    return call.proceed();
  });
};

const alertBuster: Scriptlet = () => {
  wrapFunction(window, 'alert', noop);
};

const closeWindow: Scriptlet = (pattern = '') => {
  const subject = /^\/.*\/$/.test(pattern) ? location.href : location.pathname + location.search;
  if (safe.reTest(patternToRegex(pattern), subject)) window.close();
};

const windowNameDefuser: Scriptlet = () => {
  if (window === window.top) window.name = '';
};

/** Keeps a page working when a function it calls throws. */
const callNothrow: Scriptlet = (chain = '') => {
  if (chain === '') return;
  wrapPath(chain, (call) => {
    try {
      return call.proceed();
    } catch {
      return undefined;
    }
  });
};

/** Decoys for the pop-under scripts of PopAds, which give up if they're already defined. */
const popadsDummy: Scriptlet = () => {
  for (const name of ['PopAds', 'popns']) {
    try {
      delete (window as any)[name];
      safe.defineProperty(window, name, { value: {} });
    } catch {
      /* already locked */
    }
  }
};

/** BlockAdBlock hides its code in an `eval` with a recognisable preamble. */
const preventBab: Scriptlet = () => {
  const signature = [/\.bait\b/, /blockadblock|babasbm|\bbab_/i, /getElementById\('babasbm/, /visibility:\s*visible/];
  const isDetector = (text: string) => signature.filter((re) => safe.reTest(re, text)).length >= 2;
  wrapFunction(window, 'eval', (call) => (isDetector(String(call.args[0])) ? undefined : call.proceed()));
  wrapFunction(window, 'setTimeout', (call) =>
    typeof call.args[0] === 'string' && /\.bab_elementid.$/.test(call.args[0]) ? undefined : call.proceed(),
  );
};

export const SCRIPTLETS: Record<string, Scriptlet> = {
  'set-constant': setConstant,
  'trusted-set-constant': setConstant,
  'abort-on-property-read': abortOnPropertyRead,
  'abort-on-property-write': abortOnPropertyWrite,
  'abort-current-script': abortCurrentScript,
  'abort-on-stack-trace': abortOnStackTrace,
  'prevent-addEventListener': preventAddEventListener,
  'prevent-setTimeout': makeTimerDefuser('setTimeout'),
  'prevent-setInterval': makeTimerDefuser('setInterval'),
  'adjust-setTimeout': makeTimerBooster('setTimeout'),
  'adjust-setInterval': makeTimerBooster('setInterval'),
  'prevent-requestAnimationFrame': preventRequestAnimationFrame,
  'prevent-window-open': preventWindowOpen,
  'prevent-eval': preventEval,
  'prevent-fetch': makePreventFetch(false),
  'trusted-prevent-fetch': makePreventFetch(true),
  'prevent-xhr': makePreventXhr(false),
  'trusted-prevent-xhr': makePreventXhr(true),
  'json-prune': jsonPrune,
  'json-prune-fetch-response': jsonPruneFetchResponse,
  'json-prune-xhr-response': jsonPruneXhrResponse,
  'evaldata-prune': evaldataPrune,
  'json-edit': jsonEdit,
  'trusted-json-edit': trustedJsonEdit,
  'json-edit-fetch-response': jsonEditFetchResponse,
  'trusted-json-edit-fetch-response': trustedJsonEditFetchResponse,
  'json-edit-xhr-response': jsonEditXhrResponse,
  'trusted-json-edit-xhr-response': trustedJsonEditXhrResponse,
  'json-edit-fetch-request': jsonEditFetchRequest,
  'trusted-json-edit-fetch-request': trustedJsonEditFetchRequest,
  'jsonl-edit-fetch-response': jsonlEditFetchResponse,
  'trusted-jsonl-edit-fetch-response': trustedJsonlEditFetchResponse,
  'jsonl-edit-xhr-response': jsonlEditXhrResponse,
  'trusted-jsonl-edit-xhr-response': trustedJsonlEditXhrResponse,
  'edit-inbound-object': makeEditInboundObject(false),
  'trusted-edit-inbound-object': makeEditInboundObject(true),
  'edit-outbound-object': makeEditOutboundObject(false),
  'trusted-edit-outbound-object': makeEditOutboundObject(true),
  'edit-object-on-getter': makeEditObjectOn('get', false),
  'trusted-edit-object-on-getter': makeEditObjectOn('get', true),
  'edit-object-on-setter': makeEditObjectOn('set', false),
  'trusted-edit-object-on-setter': makeEditObjectOn('set', true),
  'trusted-replace-fetch-response': replaceFetchResponse,
  'trusted-replace-xhr-response': replaceXhrResponse,
  'trusted-replace-argument': replaceArgument,
  'trusted-replace-outbound-text': replaceOutboundText,
  'trusted-suppress-native-method': suppressNativeMethod,
  'trusted-prevent-dom-bypass': preventDomBypass,
  'trusted-override-element-method': overrideElementMethod,
  'trusted-create-html': createHtml,
  'xml-prune': xmlPrune,
  'm3u-prune': m3uPrune,
  'prevent-innerHTML': preventInnerHtml,
  'spoof-css': spoofCss,
  'prevent-canvas': preventCanvas,
  'prevent-navigation': preventNavigation,
  'prevent-clipboard-write': preventClipboardWrite,
  'alert-buster': alertBuster,
  'close-window': closeWindow,
  'window.name-defuser': windowNameDefuser,
  'call-nothrow': callNothrow,
  'popads-dummy': popadsDummy,
  'prevent-bab': preventBab,
  'set-cookie': makeSetCookie(false, false),
  'set-cookie-reload': makeSetCookie(false, true),
  'trusted-set-cookie': makeSetCookie(true, false),
  'trusted-set-cookie-reload': makeSetCookie(true, true),
  'set-local-storage-item': makeSetStorageItem('localStorage', false),
  'trusted-set-local-storage-item': makeSetStorageItem('localStorage', true),
  'set-session-storage-item': makeSetStorageItem('sessionStorage', false),
  'trusted-set-session-storage-item': makeSetStorageItem('sessionStorage', true),
  'cookie-remover': cookieRemover,
  'trusted-click-element': trustedClickElement,
  'remove-attr': removeAttr,
  'remove-class': removeClass,
  'set-attr': makeSetAttr(false),
  'trusted-set-attr': makeSetAttr(true),
  'remove-node-text': removeNodeText,
  'trusted-replace-node-text': replaceNodeText,
  'href-sanitizer': hrefSanitizer,
  'refresh-defuser': refreshDefuser,
  'disable-newtab-links': disableNewtabLinks,
  nowebrtc,
  'fuckadblock-defuser': fuckadblockDefuser,
};
