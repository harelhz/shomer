/**
 * Builds the extension for Chrome and/or Firefox into dist/<browser>/.
 *
 * Usage: tsx scripts/build.ts [--browser chrome|firefox|all] [--dev]
 *
 * Runs compile-lists.ts first if its output is missing.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { RULESETS } from '../src/shared/constants';
import { RESOURCES_DIR } from '../src/shared/filters/resources';
import { findEncodedText } from '../src/shared/filters/encoded-text';
import { joinKeys, type PackedScriptlets, type SplitScriptlets } from '../src/shared/filters/scriptlet-pack';
import { buildDate } from './build-date';

type Browser = 'chrome' | 'firefox';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, 'build');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string; description: string };

const argv = process.argv.slice(2);
const browserArg = argv[argv.indexOf('--browser') + 1] ?? 'all';
const dev = argv.includes('--dev');
const browsers: Browser[] = browserArg === 'chrome' || browserArg === 'firefox' ? [browserArg] : ['chrome', 'firefox'];

function manifest(browser: Browser): Record<string, unknown> {
  const icons = {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  };
  const base: Record<string, unknown> = {
    manifest_version: 3,
    name: 'Shomer — Privacy Shield',
    short_name: 'Shomer',
    version: pkg.version,
    description: pkg.description,
    icons,
    action: { default_popup: 'ui/popup.html', default_icon: icons, default_title: 'Shomer' },
    options_ui: { page: 'ui/dashboard.html', open_in_tab: true },
    permissions: [
      'declarativeNetRequest',
      'declarativeNetRequestFeedback',
      'scripting',
      'storage',
      'webRequest',
      'contextMenus',
      'privacy',
    ],
    host_permissions: ['<all_urls>'],
    content_scripts: [
      {
        matches: ['http://*/*', 'https://*/*'],
        js: ['content/content.js'],
        run_at: 'document_start',
        all_frames: true,
        match_about_blank: true,
      },
    ],
    declarative_net_request: {
      rule_resources: RULESETS.map((r) => ({ id: r.id, enabled: r.defaultEnabled, path: `rulesets/${r.id}.json` })),
    },
    web_accessible_resources: [{ resources: [`${RESOURCES_DIR}/*`], matches: ['<all_urls>'] }],
    commands: {
      'open-picker': {
        suggested_key: { default: 'Alt+Shift+B' },
        description: 'Block an element on the current page',
      },
    },
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
  };

  if (browser === 'chrome') {
    return {
      ...base,
      minimum_chrome_version: '121',
      background: { service_worker: 'background.js', type: 'module' },
      web_accessible_resources: [{ resources: [`${RESOURCES_DIR}/*`], matches: ['<all_urls>'], use_dynamic_url: true }],
    };
  }
  return {
    ...base,
    background: { scripts: ['background.js'], type: 'module' },
    browser_specific_settings: {
      gecko: {
        id: 'shomer@shomer-privacy.github.io',
        strict_min_version: '128.0',
        data_collection_permissions: { required: ['none'] },
      },
    },
  };
}

/** A list's scriptlets as a module, laid out to be read: one filter or site per line. */
function filterDataModule(data: PackedScriptlets, keys: string): string {
  const lines = (values: string[]) => values.map((value) => `    ${value},\n`).join('');
  const entries = (table: Record<string, number[]>) =>
    lines(Object.entries(table).map(([host, ids]) => `${JSON.stringify(host)}: ${JSON.stringify(ids)}`));
  return `export const filterKeys = [
${lines(keys.split('\n').map((key) => JSON.stringify(key)))}].join('\\n');
export const filterData = () => ({
  invocations: [
${lines(data.invocations.map((invocation) => JSON.stringify(invocation)))}  ],
  hosts: {
${entries(data.hosts)}  },
  exceptions: {
${entries(data.exceptions)}  },
});
`;
}

/** The stores reject code that people can't read, even inside a filter. */
function checkReadable(out: string): void {
  for (const file of readdirSync(out, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.js')) continue;
    const found = findEncodedText(readFileSync(join(out, file), 'utf8'));
    if (found !== null) throw new Error(`${file} contains encoded text: ${found}`);
  }
}

async function bundle(browser: Browser, out: string): Promise<void> {
  const common: esbuild.BuildOptions = {
    bundle: true,
    // Not minified, and with letters instead of \\u codes, so that store reviewers
    // and anyone else can read what they install.
    charset: 'utf8',
    sourcemap: dev ? 'inline' : false,
    target: browser === 'chrome' ? 'chrome121' : 'firefox128',
    legalComments: 'none',
    logLevel: 'warning',
    define: {
      __VERSION__: JSON.stringify(pkg.version),
      __BUILD_TIME__: JSON.stringify(buildDate().toISOString()),
      __BROWSER__: JSON.stringify(browser),
    },
  };
  const src = join(ROOT, 'src');

  await esbuild.build({
    ...common,
    format: 'esm',
    entryPoints: [join(src, 'background/index.ts')],
    outfile: join(out, 'background.js'),
  });

  await esbuild.build({
    ...common,
    format: 'iife',
    entryPoints: {
      'content/content': join(src, 'content/index.ts'),
      'content/fingerprint-standard': join(src, 'content/fingerprint/standard.ts'),
      'content/fingerprint-strict': join(src, 'content/fingerprint/strict.ts'),
      'content/gpc': join(src, 'content/gpc.ts'),
      'content/picker': join(src, 'content/picker/picker.ts'),
      'ui/popup': join(src, 'ui/popup/popup.ts'),
      'ui/dashboard': join(src, 'ui/dashboard/dashboard.ts'),
      'ui/onboarding': join(src, 'ui/onboarding/onboarding.ts'),
    },
    outdir: out,
  });

  // Up to two scriptlet bundles per list, with the list's table inlined.
  const packed = JSON.parse(readFileSync(join(BUILD, browser, 'scriptlets.json'), 'utf8')) as Record<
    string,
    SplitScriptlets
  >;
  for (const [id, { exact, pattern }] of Object.entries(packed)) {
    for (const [data, keys, file] of [
      [exact, '', `${id}.js`],
      [pattern, pattern ? joinKeys(pattern) : '', `${id}.patterns.js`],
    ] as const) {
      if (!data) continue;
      await esbuild.build({
        ...common,
        format: 'iife',
        entryPoints: [join(src, 'scriptlets/runtime.ts')],
        outfile: join(out, 'scriptlets', file),
        banner: {
          js: `// Scriptlets for the filter list "${id}": what each filter does (from src/scriptlets/library.ts),
// then the list's filters and the sites they run on.
// Source: https://github.com/harelhz/shomer`,
        },
        plugins: [
          {
            name: 'filter-data',
            setup(build) {
              build.onResolve({ filter: /^filter-data$/ }, ({ path }) => ({ path, namespace: 'filter-data' }));
              build.onLoad({ filter: /.*/, namespace: 'filter-data' }, () => ({
                contents: filterDataModule(data, keys),
              }));
            },
          },
        ],
      });
    }
  }
}

function copyStatic(browser: Browser, out: string): void {
  const src = join(ROOT, 'src');
  for (const page of ['popup', 'dashboard', 'onboarding']) {
    cpSync(join(src, `ui/${page}/${page}.html`), join(out, `ui/${page}.html`));
    cpSync(join(src, `ui/${page}/${page}.css`), join(out, `ui/${page}.css`));
  }
  cpSync(join(src, 'ui/shared/theme.css'), join(out, 'ui/theme.css'));
  cpSync(join(src, 'icons'), join(out, 'icons'), { recursive: true });
  cpSync(join(src, 'resources', RESOURCES_DIR), join(out, RESOURCES_DIR), { recursive: true });
  cpSync(join(BUILD, browser, 'rulesets'), join(out, 'rulesets'), { recursive: true });
  cpSync(join(ROOT, 'LICENSE'), join(out, 'LICENSE'));
}

async function main(): Promise<void> {
  if (!browsers.every((b) => existsSync(join(BUILD, b, 'scriptlets.json')))) {
    execFileSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/compile-lists.ts')], { stdio: 'inherit' });
  }
  for (const browser of browsers) {
    const out = join(ROOT, 'dist', browser);
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    await bundle(browser, out);
    copyStatic(browser, out);
    checkReadable(out);
    writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest(browser), null, 2)}\n`);
    process.stdout.write(`Built dist/${browser}\n`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
