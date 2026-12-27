# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.1.2] — 2026-12-27

### Changed

- Updated all filter lists.

## [1.1.1] — 2026-12-27

### Changed

- **The packaged code is readable**: it's no longer minified, and filters are listed one per line. The build stops if a script contains encoded text.
- Base64 text inside filters is stored as what it says, and encoded when the filter runs. About 50 filters for single sites, where that isn't possible, were left out.
- Updated all filter lists.

## [1.1.0] — 2026-12-25

### Added

- **Video ads on YouTube**: ad data is removed from the player before it starts. Checked against live YouTube pages.
- **Pop-up blocker**: tabs opened by a page are closed when they lead to an address in a `$popup` filter.
- uBlock Origin's remaining default lists (Quick fixes, Unbreak, Badware risks) and the URLhaus malicious-URL list, plus an optional Annoyances list.
- **Regional lists** for Hebrew, Arabic, German, French, Polish and Chinese, turned on automatically by browser language or time zone.
- 48 more scriptlets (84 in total), including JSONPath-based ones that edit `fetch` and XHR responses.
- Filter syntax: `!#include`, `!#if`, `$csp`, `$permissions`, `$redirect-rule`, `$popup`, entities (`example.*`) in `domain=`, `$badfilter` across lists.
- `scripts/benchmark.ts` compares network blocking with uBlock Origin's own engine.

### Changed

- The interface is black, whatever the system theme.
- Rulesets are compiled separately for Chrome and Firefox, so Firefox keeps regex filters that Chrome can't run.
- Changing a setting only sends the browser what changed.

### Fixed

- Large parts of uBlock's lists were silently skipped, because included files weren't downloaded.
- Several scriptlets watching the same object overwrote each other.
- Scriptlet filters for `example.*` never ran.
- "Log in with Facebook" was blocked on other sites.
- Fixes that uBlock's lists make to other lists were ignored, which broke some sites.

## [1.0.1] — 2026-10-25

### Changed

- Links point to the project's GitHub repository.
- Reproducible builds: timestamps come from `releaseDate`, and the reviewer source package includes the filter-list snapshot.

## [1.0.0] — 2026-10-25

### Added

- **Ads & content blocking**: ABP/uBO filter compiler targeting Manifest V3 `declarativeNetRequest`; bundled EasyList, EasyPrivacy, uBlock filters (+ Privacy, + Cookie notices) and Peter Lowe's list; cosmetic filtering with lowly-generic optimisation; procedural filters; 36 uBO-compatible scriptlets; redirect surrogates; element picker and zapper; "My filters" editor.
- **Tracker learning**: cookie-entropy and fingerprinting heuristics, 3-site threshold, yellowlist cookie-blocking, multi-domain first parties, per-domain Block / Cookies / Allow controls, Global Privacy Control, URL cleaning.
- **Fingerprint shield**: deterministic canvas, WebGL and audio noise; native-looking patched functions; iframe-bypass protection with a shared per-page seed; strict mode for fonts, DOM rects and hardware info; WebRTC IP-leak protection.
- **Cookie banners**: reject rules for 33 consent platforms, a multilingual heuristic (including Hebrew), banner hiding and scroll restoration.
- Popup, dashboard and onboarding; Chrome and Firefox builds; unit and end-to-end test suites; CI.
