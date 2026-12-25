/**
 * MAIN-world content scripts: the fingerprint shield, the GPC property and
 * the per-list scriptlet bundles.
 *
 * They must run before any page script, which rules out injecting them on
 * demand with messaging (too late). Instead they're registered with
 * `scripting.registerContentScripts`, and re-registered whenever settings
 * change, with `excludeMatches` implementing per-site switches.
 */
import { RULESETS } from '../shared/constants';
import { enabledRulesetIds, sitesWithModuleOff, type Settings } from '../shared/settings';
import { sitePatterns } from '../shared/util';
import { buildMeta } from './rulesets';

type Registration = chrome.scripting.RegisteredContentScript;

const WEB = ['http://*/*', 'https://*/*'];

function exclude(sites: string[]): string[] | undefined {
  return sites.length > 0 ? sites.flatMap(sitePatterns) : undefined;
}

export async function desiredScripts(settings: Settings): Promise<Registration[]> {
  const out: Registration[] = [];
  const base = {
    runAt: 'document_start' as const,
    allFrames: true,
    persistAcrossSessions: true,
    world: 'MAIN' as const,
  };

  if (settings.modules.fingerprint) {
    out.push({
      ...base,
      id: 'fingerprint',
      js: [`content/fingerprint-${settings.fingerprintLevel}.js`],
      matches: WEB,
      excludeMatches: exclude(sitesWithModuleOff(settings, 'fingerprint')),
      matchOriginAsFallback: true,
    });
  }

  if (settings.rulesets['privacy-headers']) {
    out.push({ ...base, id: 'gpc', js: ['content/gpc.js'], matches: WEB, excludeMatches: exclude(settings.allowlist) });
  }

  const meta = await buildMeta();
  const enabled = new Set(enabledRulesetIds(settings));
  for (const list of RULESETS) {
    const entry = meta.scriptlets[list.id];
    if (!entry || !enabled.has(list.id)) continue;
    const excludeMatches = exclude(sitesWithModuleOff(settings, list.module === 'privacy' ? 'adblock' : list.module));
    const common = { ...base, excludeMatches, matchOriginAsFallback: true };
    if (entry.exact?.matches.length) {
      out.push({ ...common, id: `scriptlets-${list.id}`, js: [entry.exact.file], matches: entry.exact.matches });
    }
    if (entry.pattern) {
      out.push({ ...common, id: `scriptlets-${list.id}-patterns`, js: [entry.pattern.file], matches: WEB });
    }
  }
  return out;
}

/** The update that turns `current` into `desired`, or null if they are the same. */
export function difference(current: Registration, desired: Registration): Registration | null {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const patch = { id: desired.id } as Registration;
  if (!same(current.js, desired.js)) patch.js = desired.js;
  if (!same(current.matches, desired.matches)) patch.matches = desired.matches;
  // An omitted property is left as it was, so clearing exclusions takes an empty list.
  if (!same(current.excludeMatches ?? [], desired.excludeMatches ?? [])) {
    patch.excludeMatches = desired.excludeMatches ?? [];
  }
  return Object.keys(patch).length > 1 ? patch : null;
}

/** Older Firefox versions don't know matchOriginAsFallback. */
function withoutOriginFallback(r: Registration): Registration {
  const { matchOriginAsFallback: _unused, ...rest } = r;
  return { ...rest, matchAboutBlank: true } as unknown as Registration;
}

/**
 * Brings the registered scripts in line with the settings. Between them they
 * have tens of thousands of match patterns, and the browser reprocesses all of
 * them on every call, so changes are made in as few calls as possible.
 */
export async function syncScripts(settings: Settings): Promise<void> {
  const desired = await desiredScripts(settings);
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const desiredIds = new Set(desired.map((r) => r.id));
  const existingById = new Map(existing.map((r) => [r.id, r]));

  const obsolete = existing.filter((r) => !desiredIds.has(r.id)).map((r) => r.id);
  const added = desired.filter((r) => !existingById.has(r.id));
  // Only what differs is sent: resending every match pattern takes seconds.
  const changes = desired.flatMap((r) => {
    const current = existingById.get(r.id);
    const patch = current ? difference(current, r) : null;
    return patch ? [patch] : [];
  });

  if (obsolete.length > 0) await chrome.scripting.unregisterContentScripts({ ids: obsolete });
  if (changes.length > 0) await chrome.scripting.updateContentScripts(changes);
  if (added.length > 0) {
    await chrome.scripting
      .registerContentScripts(added)
      .catch(() => chrome.scripting.registerContentScripts(added.map(withoutOriginFallback)));
  }
}
