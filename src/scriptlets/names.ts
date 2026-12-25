/**
 * Scriptlet names and aliases understood by Shomer. Names follow uBlock
 * Origin's so that its filter lists can be used as-is.
 */
const ALIASES: Record<string, string[]> = {
  'set-constant': ['set'],
  'trusted-set-constant': ['trusted-set'],
  'abort-on-property-read': ['aopr'],
  'abort-on-property-write': ['aopw'],
  'abort-current-script': ['acs', 'abort-current-inline-script', 'acis'],
  'abort-on-stack-trace': ['aost'],
  'prevent-addEventListener': ['aeld', 'addEventListener-defuser'],
  'prevent-setTimeout': ['nostif', 'no-setTimeout-if', 'setTimeout-defuser'],
  'prevent-setInterval': ['nosiif', 'no-setInterval-if', 'setInterval-defuser'],
  'adjust-setTimeout': ['nano-stb', 'nano-setTimeout-booster'],
  'adjust-setInterval': ['nano-sib', 'nano-setInterval-booster'],
  'prevent-window-open': ['nowoif', 'no-window-open-if', 'window.open-defuser'],
  'set-cookie': [],
  'set-cookie-reload': [],
  'trusted-set-cookie': [],
  'trusted-set-cookie-reload': [],
  'set-local-storage-item': [],
  'trusted-set-local-storage-item': [],
  'set-session-storage-item': [],
  'trusted-set-session-storage-item': [],
  'trusted-click-element': [],
  'remove-attr': ['ra'],
  'remove-class': ['rc'],
  'remove-node-text': ['rmnt'],
  'set-attr': [],
  'trusted-set-attr': [],
  'prevent-eval': ['noeval', 'noeval-if', 'prevent-eval-if', 'silent-noeval'],
  'prevent-fetch': ['no-fetch-if'],
  'trusted-prevent-fetch': [],
  'prevent-xhr': ['no-xhr-if'],
  'trusted-prevent-xhr': [],
  'json-prune': [],
  'json-prune-fetch-response': [],
  'json-prune-xhr-response': [],
  'evaldata-prune': [],
  'json-edit': [],
  'trusted-json-edit': [],
  'json-edit-fetch-response': [],
  'trusted-json-edit-fetch-response': [],
  'json-edit-xhr-response': [],
  'trusted-json-edit-xhr-response': [],
  'json-edit-fetch-request': [],
  'trusted-json-edit-fetch-request': [],
  'jsonl-edit-fetch-response': [],
  'trusted-jsonl-edit-fetch-response': [],
  'jsonl-edit-xhr-response': [],
  'trusted-jsonl-edit-xhr-response': [],
  'edit-inbound-object': [],
  'trusted-edit-inbound-object': [],
  'edit-outbound-object': [],
  'trusted-edit-outbound-object': [],
  'edit-object-on-getter': [],
  'trusted-edit-object-on-getter': [],
  'edit-object-on-setter': [],
  'trusted-edit-object-on-setter': [],
  'trusted-replace-fetch-response': ['trusted-rpfr'],
  'trusted-replace-xhr-response': [],
  'trusted-replace-argument': [],
  'trusted-replace-outbound-text': [],
  'trusted-suppress-native-method': [],
  'trusted-prevent-dom-bypass': [],
  'trusted-override-element-method': [],
  'trusted-create-html': [],
  'xml-prune': ['mpegdash-prune'],
  'm3u-prune': [],
  'prevent-innerHTML': [],
  'spoof-css': [],
  'prevent-canvas': [],
  'prevent-navigation': [],
  'prevent-clipboard-write': [],
  'alert-buster': [],
  'close-window': ['window-close-if'],
  'window.name-defuser': [],
  'call-nothrow': [],
  'popads-dummy': ['popads.net'],
  'prevent-bab': ['nobab'],
  nowebrtc: [],
  'refresh-defuser': ['prevent-refresh'],
  'cookie-remover': ['remove-cookie'],
  'trusted-replace-node-text': ['rpnt', 'trusted-rpnt', 'replace-node-text'],
  'href-sanitizer': [],
  'prevent-requestAnimationFrame': ['norafif', 'no-requestAnimationFrame-if'],
  'fuckadblock-defuser': ['nofab'],
  'disable-newtab-links': [],
};

const CANONICAL = new Map<string, string>();
for (const [name, aliases] of Object.entries(ALIASES)) {
  CANONICAL.set(name, name);
  for (const a of aliases) CANONICAL.set(a, name);
}

export const SCRIPTLET_NAMES = Object.keys(ALIASES);

/** `aopr.js` → `abort-on-property-read`; null if unsupported. */
export function canonicalScriptletName(name: string): string | null {
  return CANONICAL.get(name.replace(/\.js$/, '')) ?? null;
}

/** Whether a filter using this name may only come from a trusted list. */
export function isTrustedScriptlet(name: string): boolean {
  return canonicalScriptletName(name)?.startsWith('trusted-') === true;
}
