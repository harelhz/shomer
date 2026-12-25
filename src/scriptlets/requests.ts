/**
 * Interception of `fetch` and `XMLHttpRequest`: answering requests with a stub,
 * and rewriting the responses (or bodies) of the ones that go through.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { needleMatches, parseNeedle, safe, wrapFunction, type Needle } from './helpers';

/** What a `propsToMatch` argument can test. */
type RequestDetails = Record<string, unknown>;

const REQUEST_PROPS = new Set([
  'url',
  'method',
  'body',
  'mode',
  'credentials',
  'cache',
  'redirect',
  'referrer',
  'referrerPolicy',
  'integrity',
  'keepalive',
  'priority',
  'async',
]);

export type RequestMatcher = (details: RequestDetails) => boolean;

/** Compiles `/ads/ method:POST`. A part without a known `name:` prefix tests the URL. */
export function requestMatcher(propsToMatch: string): RequestMatcher {
  const needles: [string, Needle][] = [];
  if (propsToMatch !== '*') {
    for (const part of propsToMatch.split(/\s+/).filter(Boolean)) {
      const colon = part.indexOf(':');
      const name = part.slice(0, colon);
      if (colon > 0 && REQUEST_PROPS.has(name)) needles.push([name, parseNeedle(part.slice(colon + 1))]);
      else needles.push(['url', parseNeedle(part)]);
    }
  }
  return (details) => needles.every(([name, needle]) => needleMatches(needle, String(details[name] ?? '')));
}

function fetchDetails([resource, init]: any[]): RequestDetails {
  const details: RequestDetails = { method: 'GET' };
  try {
    if (resource instanceof Request) {
      for (const p of REQUEST_PROPS) if (p in resource && p !== 'body') details[p] = (resource as any)[p];
    } else {
      details.url = String(resource);
    }
    if (init && typeof init === 'object') Object.assign(details, init);
  } catch {
    /* exotic arguments */
  }
  return details;
}

/** A Response that differs from `original` only in its body. */
function withBody(original: Response, body: string): Response {
  const response = new Response(body, {
    status: original.status,
    statusText: original.statusText,
    headers: original.headers,
  });
  for (const prop of ['ok', 'redirected', 'type', 'url'] as const) {
    safe.defineProperty(response, prop, { value: original[prop] });
  }
  return response;
}

/** Changes the text of a response. Returning the input unchanged leaves the response alone. */
export type Rewrite = (text: string) => string;

export function rewriteFetchResponses(matches: RequestMatcher, rewrite: Rewrite): void {
  wrapFunction(window, 'fetch', (call) => {
    const matched = matches(fetchDetails(call.args));
    const promise = call.proceed() as Promise<Response>;
    if (!matched) return promise;
    return promise.then(async (response) => {
      try {
        const before = await response.clone().text();
        const after = rewrite(before);
        return after === before ? response : withBody(response, after);
      } catch {
        return response;
      }
    });
  });
}

/** Edits the JSON body of outgoing `fetch` requests. */
export function rewriteFetchRequests(matches: RequestMatcher, rewrite: Rewrite): void {
  wrapFunction(window, 'fetch', (call) => {
    const init = call.args[1];
    if (typeof init?.body === 'string' && matches(fetchDetails(call.args))) {
      call.args[1] = { ...init, body: rewrite(init.body) };
    }
    return call.proceed();
  });
}

export function rewriteXhrResponses(
  matches: RequestMatcher,
  rewrite: Rewrite,
  rewriteObject?: (value: any) => void,
): void {
  const watched = new WeakMap<XMLHttpRequest, { before?: unknown; after?: unknown }>();
  const proto = XMLHttpRequest.prototype;
  wrapFunction(proto, 'open', (call) => {
    const [method, url] = call.args;
    if (matches({ method, url: String(url) })) watched.set(call.thisArg, {});
    else watched.delete(call.thisArg);
    return call.proceed();
  });
  for (const prop of ['response', 'responseText'] as const) {
    const desc = safe.getOwnPropertyDescriptor(proto, prop);
    if (!desc?.get) continue;
    const read = desc.get;
    safe.defineProperty(proto, prop, {
      ...desc,
      get(this: XMLHttpRequest) {
        const before: unknown = read.call(this);
        const entry = watched.get(this);
        if (!entry || this.readyState !== 4) return before;
        // Pages read these getters repeatedly; only do the work once.
        if (entry.before === before && 'after' in entry) return entry.after;
        let after = before;
        try {
          if (typeof before === 'string') after = rewrite(before);
          else if (this.responseType === 'json' && rewriteObject) rewriteObject(before);
        } catch {
          /* leave the response as it is */
        }
        entry.before = before;
        entry.after = after;
        return after;
      },
    });
  }
}

/** Applies an in-place edit to JSON text; anything that isn't JSON is returned as is. */
export function jsonRewrite(edit: (value: any) => boolean): Rewrite {
  return (text) => {
    let value: unknown;
    try {
      value = safe.jsonParse(text);
    } catch {
      return text;
    }
    return typeof value === 'object' && value !== null && edit(value) ? safe.jsonStringify(value) : text;
  };
}

/** The same for newline-delimited JSON. */
export function jsonLinesRewrite(edit: (value: any) => boolean): Rewrite {
  const rewriteLine = jsonRewrite(edit);
  return (text) => text.split('\n').map(rewriteLine).join('\n');
}

/* -------------------------------------------------------------------------- */
/* Stubs                                                                        */
/* -------------------------------------------------------------------------- */

function randomText(length: number): string {
  let out = '';
  while (out.length < length) out += `${Math.random().toString(36).slice(2)} `;
  return out.slice(0, length);
}

/** Body for a stubbed response, from the directive in the filter. */
function stubBody(directive: string, trusted: boolean): string {
  switch (directive) {
    case '':
    case 'emptyStr':
    case 'false':
      return '';
    case 'true':
      return randomText(10);
    case 'emptyObj':
      return '{}';
    case 'emptyArr':
      return '[]';
  }
  const length = /^length:(\d+)(?:-(\d+))?$/.exec(directive);
  if (length?.[1]) {
    const min = parseInt(length[1], 10);
    const max = Math.max(min, parseInt(length[2] ?? length[1], 10));
    return randomText(Math.min(500_000, min + Math.floor(Math.random() * (max - min + 1))));
  }
  // `war:` names an extension resource, which page scripts can't read.
  return trusted && !directive.startsWith('war:') ? directive : '';
}

const RESPONSE_TYPES = ['basic', 'cors', 'default', 'error', 'opaque'];

export function stubFetch(
  propsToMatch: string,
  directive: string,
  responseType: string,
  delay: number,
  trusted: boolean,
): void {
  const matches = requestMatcher(propsToMatch);
  const props: Record<string, unknown> = { type: 'basic' };
  if (RESPONSE_TYPES.includes(responseType)) props.type = responseType;
  else if (responseType.startsWith('{')) {
    try {
      const { ok, status, statusText, type } = safe.jsonParse(responseType) as Record<string, unknown>;
      if (typeof ok === 'boolean') props.ok = ok;
      if (status === 403) props.status = status;
      if (statusText === '' || statusText === 'Not Found') props.statusText = statusText;
      if (RESPONSE_TYPES.includes(type as string)) props.type = type;
    } catch {
      /* malformed: use the defaults */
    }
  }
  wrapFunction(window, 'fetch', (call) => {
    const details = fetchDetails(call.args);
    if (!matches(details)) return call.proceed();
    const body = stubBody(directive, trusted);
    const response = new Response(body, {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'text/plain', 'content-length': String(body.length) },
    });
    for (const [name, value] of Object.entries({ url: String(details.url ?? ''), ...props })) {
      safe.defineProperty(response, name, { value });
    }
    if (delay <= 0) return Promise.resolve(response);
    return new Promise((resolve) => safe.setTimeout(() => resolve(response), delay));
  });
}

export function stubXhr(propsToMatch: string, directive: string, trusted: boolean): void {
  const matches = requestMatcher(propsToMatch);
  const stubbed = new WeakMap<XMLHttpRequest, { url: string; sync: boolean }>();
  const proto = XMLHttpRequest.prototype;
  wrapFunction(proto, 'open', (call) => {
    const [method, url, async = true] = call.args;
    if (matches({ method, url: String(url) })) stubbed.set(call.thisArg, { url: String(url), sync: !async });
    else stubbed.delete(call.thisArg);
    return call.proceed();
  });
  wrapFunction(proto, 'send', (call) => {
    const xhr = call.thisArg as XMLHttpRequest;
    const request = stubbed.get(xhr);
    if (!request) return call.proceed();
    const define = (values: Record<string, unknown>) => {
      for (const [name, value] of Object.entries(values)) {
        safe.defineProperty(xhr, name, { value, configurable: true });
      }
    };
    const text = stubBody(directive, trusted);
    let response: unknown = text;
    if (xhr.responseType === 'json') {
      try {
        response = safe.jsonParse(text);
      } catch {
        response = {};
      }
    } else if (xhr.responseType === 'arraybuffer') response = new TextEncoder().encode(text).buffer;
    else if (xhr.responseType === 'blob') response = new Blob([text]);
    else if (xhr.responseType === 'document') response = new DOMParser().parseFromString(text, 'text/html');

    const finish = () => {
      let absolute = request.url;
      try {
        absolute = new URL(request.url, location.href).href;
      } catch {
        /* keep it as given */
      }
      define({ readyState: 4, status: 200, statusText: 'OK', responseURL: absolute, response });
      if (xhr.responseType === '' || xhr.responseType === 'text') define({ responseText: text });
      const progress = { lengthComputable: true, loaded: text.length, total: text.length };
      xhr.dispatchEvent(new Event('readystatechange'));
      xhr.dispatchEvent(new ProgressEvent('load', progress));
      xhr.dispatchEvent(new ProgressEvent('loadend', progress));
    };
    if (request.sync) finish();
    else safe.setTimeout(finish, 1);
    return undefined;
  });
  const headers: Record<string, string> = { 'content-type': 'text/plain' };
  wrapFunction(proto, 'getResponseHeader', (call) =>
    stubbed.has(call.thisArg) ? (headers[String(call.args[0]).toLowerCase()] ?? null) : call.proceed(),
  );
  wrapFunction(proto, 'getAllResponseHeaders', (call) =>
    stubbed.has(call.thisArg)
      ? Object.entries(headers)
          .map(([k, v]) => `${k}: ${v}\r\n`)
          .join('')
      : call.proceed(),
  );
}
