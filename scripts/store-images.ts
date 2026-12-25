/**
 * Makes the store pictures in store/images: five 1280×800 screenshots and the
 * two Chrome promo tiles. Everything shown is the real extension, running on a
 * made-up news site whose ads are served from real ad domains (all of which
 * resolve to a local server).
 *
 * Usage: npm run build:chrome && tsx scripts/store-images.ts
 */
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSION = join(ROOT, 'dist/chrome');
const OUT = join(ROOT, 'store/images');
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------
// The demo site
// ---------------------------------------------------------------------------
const SITES = ['harborpost.example', 'dailykite.example', 'orchardnews.example', 'tidelines.example'];
const LEARNED = [
  'px.metricloop.example',
  'id.adpulse.example',
  'sync.trailmark.example',
  't.crowdlens.example',
  'cdn.audiencekit.example',
  'beacon.profilr.example',
  'match.reachgrid.example',
];
const LISTED = [
  'securepubads.g.doubleclick.net/tag/js/gpt.js',
  'cdn.taboola.com/libtrc/loader.js',
  'static.criteo.net/js/ld/publishertag.js',
  'sb.scorecardresearch.com/beacon.js',
  'static.hotjar.com/c/hotjar-1.js',
];

const creative = (title: string, text: string, from: string, to: string) =>
  `<div style="height:100%;display:flex;align-items:center;align-content:center;justify-content:center;gap:18px;flex-wrap:wrap;text-align:center;padding:14px;background:linear-gradient(120deg,${from},${to});color:#fff;position:relative">` +
  `<b style="font-size:30px;line-height:1.1">${title}</b><span style="font-size:16px">${text}</span>` +
  `<span style="background:#fff;color:#111;font-weight:700;border-radius:6px;padding:9px 18px">CLICK HERE</span>` +
  `<small style="position:absolute;top:0;right:0;background:#0008;padding:1px 6px;font-size:11px">Ad</small></div>`;

/** What the ad network's script does when nothing stops it. */
const AD_SCRIPT = `addEventListener('DOMContentLoaded', () => {
  const ads = ${JSON.stringify([
    creative('MEGA SALE −70%', 'Only today!', '#e11d48', '#f97316'),
    creative('You won’t believe this!', 'Doctors are amazed', '#7c3aed', '#db2777'),
    creative('HOT DEALS', 'Hurry, 3 left in stock', '#ca8a04', '#dc2626'),
  ])};
  document.querySelectorAll('ins.adsbygoogle').forEach((slot, i) => { slot.innerHTML = ads[i % ads.length]; });
});`;

function newsPage(host: string, port: number, options: { banner: boolean; ads: boolean }): string {
  const story = (title: string, art: string) =>
    `<article><div class="art" style="background:${art}"></div><h3>${title}</h3><p>By the newsroom · 4 min read</p></article>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>The Harbor Post</title>
<script src="http://pagead2.googlesyndication.com:${port}/pagead/js/adsbygoogle.js"></script>
${LISTED.map((path) => `<script async src="http://${path.replace('/', `:${port}/`)}"></script>`).join('')}
<style>
*{box-sizing:border-box} body{margin:0;font:16px/1.5 Inter,system-ui,sans-serif;background:#fff;color:#16181d}
header{display:flex;align-items:baseline;gap:26px;padding:20px 32px;border-bottom:1px solid #e3e5ea}
header b{font:700 27px Georgia,serif} nav{color:#5b606b;font-size:15px;word-spacing:14px}
main{padding:22px 32px;display:grid;grid-template-columns:1fr auto;gap:0} .ins{display:block;text-decoration:none}
.top{grid-column:1/-1;height:112px;margin-bottom:22px} .side{width:230px;height:430px;margin-left:26px}
h1{font:700 33px/1.2 Georgia,serif;margin:16px 0 8px} .hero{height:250px;border-radius:8px}
.lead p{margin:0 0 18px;color:#474c57} .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px 20px}
.art{height:104px;border-radius:6px} h3{font:700 17px/1.3 Georgia,serif;margin:10px 0 2px} article p{margin:0;color:#7a7f8a;font-size:13px}
#onetrust-banner-sdk{position:fixed;inset:auto 0 0;background:#fff;box-shadow:0 -6px 40px #0005;padding:26px 32px}
#onetrust-banner-sdk h2{margin:0 0 6px;font-size:22px} #onetrust-banner-sdk p{margin:0 0 16px;color:#474c57}
#onetrust-banner-sdk button{font:600 16px Inter,sans-serif;padding:12px 26px;border-radius:7px;border:1px solid #1f7a4d;margin-right:12px;background:#fff;color:#1f7a4d}
#onetrust-banner-sdk #onetrust-accept-btn-handler{background:#1f7a4d;color:#fff}
</style></head><body>
<header><b>The Harbor Post</b><nav>World Science Culture Sport</nav></header>
<main>${options.ads ? '<ins class="adsbygoogle ins top"></ins>' : ''}
<section class="lead"><svg class="hero" viewBox="0 0 860 250" preserveAspectRatio="xMidYMid slice" style="width:100%;display:block">
<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#f9d29a"/><stop offset="1" stop-color="#e58a6b"/></linearGradient><linearGradient id="sea" x2="0" y2="1"><stop stop-color="#2f6685"/><stop offset="1" stop-color="#17384f"/></linearGradient></defs>
<rect width="860" height="170" fill="url(#sky)"/><circle cx="300" cy="138" r="38" fill="#fff1cf"/><rect y="150" width="860" height="100" fill="url(#sea)"/>
<path d="M470 72 0 20v70zM500 72l360-46v64z" fill="#fff6dc" opacity=".45"/><path d="M380 200q100-62 210-14 60 22 90 64H330z" fill="#24303a"/>
<path d="M466 92h40l9 88h-58z" fill="#fbfaf7"/><path d="M463.500 116h45l2.500 24h-50z" fill="#c8463f"/><rect x="460" y="86" width="52" height="7" fill="#24303a"/><rect x="471" y="62" width="30" height="24" fill="#ffe7a3"/><path d="M466 62h40l-20-17z" fill="#c8463f"/></svg>
<h1>The old lighthouse shines again after forty years</h1><p>Volunteers spent three winters restoring the lamp that once guided every ship into the bay.</p>
<div class="grid">${story('A quieter way to cross the city', 'linear-gradient(135deg,#9ad0c2,#2d9596)')}${story('What the tides taught us', 'linear-gradient(135deg,#a7c7e7,#3b6ea5)')}${story('The bakery that never closes', 'linear-gradient(135deg,#f3d9b1,#c98b5b)')}${story('Seven walks for a windy day', 'linear-gradient(135deg,#c3d9a5,#5d8a4a)')}${story('The orchestra on the ferry', 'linear-gradient(135deg,#d3c4ee,#7a62b3)')}${story('Why gulls love this rooftop', 'linear-gradient(135deg,#f6c6c0,#c7625c)')}</div></section>
${options.ads ? '<ins class="adsbygoogle ins side"></ins>' : ''}</main>
<img alt="" width="1" height="1" style="position:absolute" src="http://images.harborcdn.example:${port}/logo.gif">
${LEARNED.map((t) => `<img alt="" width="1" height="1" style="position:absolute" src="http://${t}:${port}/id.gif">`).join('')}
${
  options.banner
    ? `<script>setTimeout(()=>{const b=document.createElement('div');b.id='onetrust-banner-sdk';
b.innerHTML='<h2>We value your privacy</h2><p>We and our 842 partners store and access information on your device to show you personalised ads.</p><button id="onetrust-accept-btn-handler">Accept all</button><button id="onetrust-reject-all-handler">Reject all</button>';
b.querySelectorAll('button').forEach((x)=>x.onclick=()=>b.remove());document.body.append(b)},200)</script>`
    : ''
}</body></html>`;
}

let port = 0;
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (url.pathname.endsWith('.gif')) {
    const unique = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    res.writeHead(200, {
      'content-type': 'image/gif',
      'cache-control': 'no-store',
      ...(LEARNED.includes(url.hostname) && { 'set-cookie': `uid=${unique}; Path=/` }),
    });
    res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
  } else if (url.pathname.endsWith('.js')) {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end(url.pathname.endsWith('adsbygoogle.js') ? AD_SCRIPT : '');
  } else {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(
      newsPage(
        url.hostname,
        port,
        url.pathname === '/cookies' ? { banner: true, ads: false } : { banner: false, ads: true },
      ),
    );
  }
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
port = typeof address === 'object' && address ? address.port : 0;

// ---------------------------------------------------------------------------
// Capturing
// ---------------------------------------------------------------------------
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const launch = (args: string[]) =>
  chromium.launchPersistentContext('', {
    ...(process.env.SHOMER_CHROMIUM ? { executablePath: process.env.SHOMER_CHROMIUM } : { channel: 'chromium' }),
    headless: true,
    deviceScaleFactor: 2,
    args: [...args, '--host-resolver-rules=MAP * 127.0.0.1'],
  });

const dataUrl = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`;

async function visit(context: BrowserContext, host: string, path = '/'): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 930, height: 800 });
  // Some of these hosts are HTTPS-only in browsers, which the local server isn't.
  if (context === plain) await page.route(/doubleclick|taboola|criteo|scorecard|hotjar/, (route) => route.abort());
  await page.goto(`http://${host}:${port}${path}`, { waitUntil: 'load' });
  return page;
}

async function shoot(page: Page): Promise<string> {
  await wait(1800);
  const image = dataUrl(await page.screenshot());
  await page.close();
  return image;
}

const plain = await launch([]);
const shielded = await launch([`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`]);
const worker = shielded.serviceWorkers()[0] ?? (await shielded.waitForEvent('serviceworker'));
const id = new URL(worker.url()).host;
await wait(4000);

for (let round = 0; round < 3; round++) {
  for (const site of SITES) {
    const page = await visit(shielded, site, round === 0 ? '/cookies' : '/');
    await wait(round === 0 ? 1200 : 150);
    await page.close();
  }
}
await wait(2500);

const [adsBefore, cookiesBefore, adsAfter, cookiesAfter] = await Promise.all([
  visit(plain, 'harborpost.example').then(shoot),
  visit(plain, 'harborpost.example', '/cookies').then(shoot),
  visit(shielded, 'harborpost.example').then(shoot),
  visit(shielded, 'harborpost.example', '/cookies').then(shoot),
]);

const site = await visit(shielded, 'harborpost.example', '/cookies');
await wait(2500);
const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({ url }))[0]?.id, site.url());
const popupPage = await shielded.newPage();
await popupPage.setViewportSize({ width: 360, height: 760 });
await popupPage.goto(`chrome-extension://${id}/ui/popup.html?tabId=${tabId}`);
await popupPage.waitForSelector('.site-name');
await wait(500);
const popup = dataUrl(await popupPage.screenshot({ fullPage: true }));

async function dashboard(section: string, height: number): Promise<string> {
  const page = await shielded.newPage();
  await page.setViewportSize({ width: 1120, height });
  await page.goto(`chrome-extension://${id}/ui/dashboard.html#${section}`);
  await page.waitForSelector('main h1');
  await wait(500);
  const image = dataUrl(await page.screenshot());
  await page.close();
  return image;
}
const trackers = await dashboard('trackers', 560);
const protection = await dashboard('protection', 560);

// ---------------------------------------------------------------------------
// Composing
// ---------------------------------------------------------------------------
const logo = `data:image/svg+xml;base64,${readFileSync(join(ROOT, 'src/icons/icon.svg')).toString('base64')}`;

const STYLE = `*{box-sizing:border-box;margin:0}
body{background:#000 radial-gradient(75% 60% at 50% -8%,#16336f 0,#081226 55%,#000 100%);color:#f5f5f5;font:20px/1.45 Inter,system-ui,sans-serif;overflow:hidden;position:relative}
h1{font-size:50px;line-height:1.1;letter-spacing:-1.4px;font-weight:750} .sub{color:#b4b9c4;font-size:21px}
.head{text-align:center;padding-top:50px} .head .sub{margin-top:12px}
.window{border-radius:12px;overflow:hidden;border:1px solid #333a48;background:#0f1115;box-shadow:0 12px 30px #0009}
.bar{height:32px;display:flex;align-items:center;gap:7px;padding:0 13px} .bar i{width:10px;height:10px;border-radius:50%;background:#3a3f4b}
.window img{display:block;width:100%}
.pair{position:absolute;inset:216px 46px auto;display:grid;grid-template-columns:1fr 1fr;gap:32px} .pair p{font-weight:650;margin-bottom:12px;display:flex;align-items:center;gap:10px}
.dot{width:12px;height:12px;border-radius:50%}
.brand{display:flex;align-items:center;gap:12px;font-weight:700;font-size:26px}`;

const frame = (image: string, style = '') =>
  `<div class="window" style="${style}"><div class="bar"><i></i><i></i><i></i></div><img src="${image}"></div>`;
const head = (title: string, text: string) => `<div class="head"><h1>${title}</h1><p class="sub">${text}</p></div>`;
const pair = (before: string, after: string) =>
  `<div class="pair"><div><p><span class="dot" style="background:#f87171"></span>Without Shomer</p>${frame(before)}</div>` +
  `<div><p><span class="dot" style="background:#22c55e"></span>With Shomer</p>${frame(after)}</div></div>`;
const brand = (size: number) => `<div class="brand"><img src="${logo}" width="${size}" height="${size}">Shomer</div>`;

const pictures: { name: string; width: number; height: number; html: string }[] = [
  {
    name: '1-ads',
    width: 1280,
    height: 800,
    html:
      head('The web, without the ads', 'Blocks ads, pop-ups and trackers from the moment you install it.') +
      pair(adsBefore, adsAfter),
  },
  {
    name: '2-popup',
    width: 1280,
    height: 800,
    html: `<div style="position:absolute;left:76px;top:0;bottom:0;width:560px;display:flex;flex-direction:column;justify-content:center;gap:22px">${brand(44)}
<h1>See who’s tracking you on every page</h1><p class="sub">One click shows what was blocked. Decide for each company: block it, stop only its cookies, or allow it.</p></div>
<div class="window" style="position:absolute;right:110px;top:56px;width:420px;height:800px"><img src="${popup}"></div>`,
  },
  {
    name: '3-cookies',
    width: 1280,
    height: 800,
    html:
      head('Says no to cookies for you', 'Clicks “Reject” on cookie banners, never “Accept”.') +
      pair(cookiesBefore, cookiesAfter),
  },
  {
    name: '4-trackers',
    width: 1280,
    height: 800,
    html:
      head(
        'Catches trackers nobody knows yet',
        'Companies that follow you across three sites are blocked automatically.',
      ) + frame(trackers, 'position:absolute;left:80px;right:80px;top:214px'),
  },
  {
    name: '5-control',
    width: 1280,
    height: 800,
    html:
      head(
        'You’re in control',
        'Turn each protection on or off, everywhere or just on one site. Shomer collects no data.',
      ) + frame(protection, 'position:absolute;left:80px;right:80px;top:214px'),
  },
  {
    name: 'promo-small-440x280',
    width: 440,
    height: 280,
    html: `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center"><img src="${logo}" width="92" height="92"><h1 style="font-size:42px">Shomer</h1><p class="sub" style="font-size:20px;color:#d5d9e2">No ads. No trackers.</p></div>`,
  },
  {
    name: 'promo-marquee-1400x560',
    width: 1400,
    height: 560,
    html: `<div style="position:absolute;left:90px;top:0;bottom:0;width:600px;display:flex;flex-direction:column;justify-content:center;gap:20px">${brand(56)}
<h1 style="font-size:62px">The web, without the ads</h1><p class="sub" style="font-size:24px">Blocks ads, trackers, pop-ups and cookie banners.</p></div>
${frame(adsAfter, 'position:absolute;left:760px;top:70px;width:700px')}
<div class="window" style="position:absolute;right:60px;top:110px;width:300px;height:520px"><img src="${popup}"></div>`,
  },
];

for (const { name, width, height, html } of pictures) {
  const page = await plain.newPage();
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>${STYLE}body{width:${width}px;height:${height}px}</style>${html}`);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  // The stores want exact pixel sizes, whatever the scale of the captures.
  await page.screenshot({ path: join(OUT, `${name}.png`), scale: 'css' });
  await page.close();
}

await Promise.all([plain.close(), shielded.close()]);
server.close();
console.log(`${pictures.length} pictures written to ${OUT}`);
