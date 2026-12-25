/**
 * Prepares a release that only updates the filter lists: raises the patch
 * version, sets the release date and adds a changelog entry.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = join(ROOT, 'package.json');
const CHANGELOG = join(ROOT, 'CHANGELOG.md');

execFileSync('npm', ['version', 'patch', '--no-git-tag-version'], { cwd: ROOT, stdio: 'ignore' });

const manifest = JSON.parse(readFileSync(PACKAGE, 'utf8')) as { version: string; releaseDate: string };
manifest.releaseDate = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
writeFileSync(PACKAGE, `${JSON.stringify(manifest, null, 2)}\n`);

const entry = `## [${manifest.version}] — ${manifest.releaseDate.slice(0, 10)}

### Changed

- Updated all filter lists.

`;
const changelog = readFileSync(CHANGELOG, 'utf8');
const latest = changelog.indexOf('## [');
if (latest === -1) throw new Error('CHANGELOG.md has no releases');
writeFileSync(CHANGELOG, changelog.slice(0, latest) + entry + changelog.slice(latest));

console.log(manifest.version);
