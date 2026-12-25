/**
 * Pop-up and pop-under blocker.
 *
 * When a page opens a tab, the first few addresses that tab visits (ads tend to
 * go through a redirect or two) are checked against the `$popup` filters, and
 * the tab is closed if one matches. Tabs the user opened themselves have no
 * opener, and a tab stops being watched once it has settled on a page.
 */
import { enabledRulesetIds, isModuleActive, type Settings } from '../shared/settings';
import { PopupMatcher } from '../shared/filters/popup';
import { hostnameOf } from '../shared/util';
import { updateBadgeSoon } from './badge';
import { buildMeta } from './rulesets';
import { psl, ready, saveStatsSoon, setLastError, state } from './state';
import { recordBlocked } from './tabs';
import { isSameParty } from './tracker-logic';

/** How long after opening a tab still counts as a pop-up. */
const WATCH_MS = 10_000;

interface Watched {
  openerTabId: number;
  openerUrl: string;
  /** Address the tab was created with, if known. */
  url: string;
  until: number;
}

const watched = new Map<number, Watched>();
/** Main-frame requests can arrive before the event that links a tab to its opener. */
const early = new Map<number, string>();

let custom: string[] = [];
let matcher: { key: string; promise: Promise<PopupMatcher> } | null = null;

export function setCustomPopups(lines: string[]): void {
  custom = lines;
  matcher = null;
}

async function loadMatcher(ids: string[]): Promise<PopupMatcher> {
  const lists = await Promise.all(
    ids.map((id) =>
      fetch(chrome.runtime.getURL(`rulesets/${id}.popups.json`)).then((r) => r.json() as Promise<string[]>),
    ),
  );
  return new PopupMatcher([...lists.flat(), ...custom]);
}

async function currentMatcher(settings: Settings): Promise<PopupMatcher> {
  const meta = await buildMeta();
  const ids = enabledRulesetIds(settings).filter((id) => meta.popups.includes(id));
  const key = ids.join();
  if (matcher?.key !== key) matcher = { key, promise: loadMatcher(ids) };
  return matcher.promise;
}

function watch(tabId: number, openerTabId: number, openerUrl: string, url: string): void {
  watched.set(tabId, { openerTabId, openerUrl, url, until: Date.now() + WATCH_MS });
  const pending = early.get(tabId) ?? url;
  early.delete(tabId);
  if (pending) void checkPopup(tabId, pending);
}

export async function checkPopup(tabId: number, url: string): Promise<void> {
  if (!/^https?:/.test(url)) return;
  const entry = watched.get(tabId);
  if (!entry) {
    early.set(tabId, url);
    setTimeout(() => early.delete(tabId), 2000);
    return;
  }
  if (Date.now() > entry.until) {
    watched.delete(tabId);
    return;
  }
  try {
    await ready();
    const { settings } = state;
    const openerHostname = hostnameOf(entry.openerUrl);
    const openerSite = psl.getDomain(openerHostname);
    if (!openerHostname || !isModuleActive(settings, openerSite, 'adblock')) return;
    const base = psl.getDomain(hostnameOf(url));
    if (settings.allowlist.includes(base)) return;
    const thirdParty = !isSameParty(base, openerSite);
    const filter = (await currentMatcher(settings)).match({ url, openerHostname, thirdParty });
    if (filter === null || !watched.delete(tabId)) return;
    await chrome.tabs.remove(tabId);
    recordBlocked(entry.openerTabId, base, thirdParty);
    updateBadgeSoon(entry.openerTabId);
    state.stats.blocked++;
    saveStatsSoon();
  } catch (error) {
    setLastError(error);
  }
}

export function installPopupBlocker(): void {
  chrome.tabs.onCreated.addListener((tab) => {
    if (tab.id === undefined || tab.openerTabId === undefined || watched.has(tab.id)) return;
    const { id, openerTabId } = tab;
    const url = tab.pendingUrl ?? tab.url ?? '';
    // Ctrl+T also sets an opener, but starts on the browser's new-tab page.
    if (url !== '' && url !== 'about:blank' && !/^https?:/.test(url)) return;
    void chrome.tabs
      .get(openerTabId)
      .then((opener) => {
        if (opener.url && !watched.has(id)) watch(id, openerTabId, opener.url, url);
      })
      .catch(() => {});
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    watched.delete(tabId);
  });
}
