/**
 * Where each bundled filter list comes from. Mirrors are tried in order; the
 * GitHub mirrors are listed first because they are the most reliable from CI.
 *
 * `!#include` directives are followed relative to the URL of the list.
 */
export interface ListSource {
  format: 'abp' | 'hosts';
  /** A file in this repository… */
  file?: string;
  /** …or remote URLs (first that works wins). */
  urls?: string[];
  /** May use `trusted-*` scriptlets; only for lists by the uBlock Origin team and our own. */
  trusted?: boolean;
}

const RAW = 'https://raw.githubusercontent.com';

const uAsset = (path: string): ListSource => ({
  format: 'abp',
  trusted: true,
  urls: [
    `${RAW}/uBlockOrigin/uAssets/master/filters/${path}`,
    `https://ublockorigin.github.io/uAssets/filters/${path}`,
  ],
});

const abp = (...urls: string[]): ListSource => ({ format: 'abp', urls });

export const LIST_SOURCES: Record<string, ListSource> = {
  'shomer-base': { format: 'abp', file: 'filters/shomer-base.txt', trusted: true },
  easylist: abp(`${RAW}/easylist/easylist/gh-pages/easylist.txt`, 'https://easylist.to/easylist/easylist.txt'),
  easyprivacy: abp(`${RAW}/easylist/easylist/gh-pages/easyprivacy.txt`, 'https://easylist.to/easylist/easyprivacy.txt'),
  'ublock-filters': uAsset('filters.txt'),
  'ublock-quick-fixes': uAsset('quick-fixes.txt'),
  'ublock-unbreak': uAsset('unbreak.txt'),
  'ublock-privacy': uAsset('privacy.txt'),
  'ublock-badware': uAsset('badware.txt'),
  urlhaus: abp(
    `${RAW}/uBlockOrigin/uAssets/master/thirdparties/urlhaus-filter/urlhaus-filter-online.txt`,
    'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt',
  ),
  'peter-lowe': {
    format: 'hosts',
    urls: [
      `${RAW}/uBlockOrigin/uAssets/master/thirdparties/pgl.yoyo.org/as/serverlist`,
      'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext',
    ],
  },
  cookies: uAsset('annoyances-cookies.txt'),
  annoyances: uAsset('annoyances-others.txt'),
  'region-he': abp(`${RAW}/easylist/EasyListHebrew/master/EasyListHebrew.txt`),
  'region-ar': abp(`${RAW}/easylist/listear/master/Liste_AR.txt`),
  'region-de': abp(
    `${RAW}/easylist/easylistgermany/gh-pages/easylistgermany.txt`,
    'https://easylist.to/easylistgermany/easylistgermany.txt',
  ),
  'region-fr': abp(`${RAW}/easylist/listefr/master/liste_fr.txt`),
  'region-pl': abp(`${RAW}/MajkiIT/polish-ads-filter/master/polish-adblock-filters/adblock.txt`),
  'region-zh': abp(`${RAW}/easylist/easylistchina/master/easylistchina.txt`),
};

export const PSL_URLS = [
  `${RAW}/publicsuffix/list/master/public_suffix_list.dat`,
  'https://publicsuffix.org/list/public_suffix_list.dat',
];
