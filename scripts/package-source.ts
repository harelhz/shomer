/**
 * Zips the source for the reviewers at addons.mozilla.org: every tracked file,
 * plus the downloaded filter lists the build used, so that they can rebuild
 * exactly what was uploaded (see docs/REPRODUCIBLE_BUILD.md).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { buildDate } from './build-date';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LISTS = '.cache/lists';
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
const lists = readdirSync(join(ROOT, LISTS)).map((name) => `${LISTS}/${name}`);

const files: Record<string, Uint8Array> = {};
for (const path of [...tracked, ...lists].sort()) files[path] = readFileSync(join(ROOT, path));

const target = join(ROOT, 'artifacts', `shomer-source-${version}.zip`);
mkdirSync(dirname(target), { recursive: true });
const zip = zipSync(files, { level: 9, mtime: buildDate() });
writeFileSync(target, zip);
console.log(`${relative(ROOT, target)}  ${(zip.length / 1024 / 1024).toFixed(2)} MiB`);
