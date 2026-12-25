/** Prints the GitHub release notes for the version in package.json. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };

const section = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
  .split(/^(?=## \[)/m)
  .find((s) => s.startsWith(`## [${version}]`));
if (!section) throw new Error(`CHANGELOG.md has no entry for ${version}`);

console.log(`**Install:** [Chrome Web Store](https://chromewebstore.google.com/detail/hhpadafccabnegnmnlbcgkpodiccdfmg) · [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/shomer/). The stores may still show an earlier version while they review this one.

${section.slice(section.indexOf('\n')).trim()}`);
