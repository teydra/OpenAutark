// Owns: fast checks of the site's sources: base path from SITE_URL, platform order, file links on OpenAutark, the
// per-platform pages, a home page without status chips or umbrella links, the store links, the iPhone page – and one offline
// build (OFFLINE=1 into dist/) for the site's hosting headers.
// Never: network or a browser (scripts/qa.mjs does the browser pass). Run: node --test apps/website/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { site, release, platforms, platformKinds, downloads, legacyFileLinks, maker, stores, IPHONE_COMPANY_ID, iphoneStoreNote } = await import('../src/config.mjs');
const { SUMS_PATH } = await import('../src/file-links.mjs');
const { BASE } = await import('../src/layout.mjs');
const { platformPages } = await import('../src/platform.mjs');
const { installSteps, iphoneCodeNote } = await import('../src/data/install.mjs');
const home = (await import('../src/pages/home.mjs')).default;
const download = (await import('../src/pages/download.mjs')).default;

const rel = { ...structuredClone(release.fallback), history: [] };
test('About keeps historical names without old Meta Jarvis links', async () => {
  const about = (await import('../src/pages/about.mjs')).default;
  const html = about(rel);
  assert.ok(html.includes('Meta Jarvis'));
  assert.ok(!html.includes('metajarvis.teydralab.com'));
  assert.ok(!html.includes('href="undefined"'));
  assert.equal(maker.umbrellaUrl, undefined);
  assert.equal(maker.telecodingUrl, undefined);
});
test('My ID is in the profile menu and the Company ID under Team; the older place stands beside both', async () => {
  const { faq } = await import('../src/data/faq.mjs');
  const said = (words) => faq.find(({ q }) => q === words).a;
  const older = /before version 0\.3\.77[^)]*Settings › Devices/;
  assert.match(said('Can I use it from my phone?'), /open the profile menu: My ID is the small QR code beside your name/);
  assert.match(said('Can I use it from my phone?'), older);
  assert.match(said('Can colleagues join my company?'), /Company ID on their own device\. You find it in Settings › Team under Add a person/);
  assert.match(said('Can colleagues join my company?'), older);
  for (const kind of ['android', 'iphone']) {
    const text = installSteps[kind]('Download').replace(/<[^>]+>/g, '');
    assert.match(text, /profile menu/, kind);
    assert.match(text, /before version 0\.3\.77: Settings [›→] Devices/, kind);
    assert.match(text, /Back on the (computer|PC), open Settings [›→] Devices, type the full code/, kind);
  }
});
test('phone overviews distinguish the newer Android flow from the iPhone company code', async () => {
  const how = (await import('../src/pages/how-it-works.mjs')).default(rel);
  assert.match(how, /On Android, link your user with My ID, then add a company separately/);
  assert.match(how, /On iPhone, use the code for <em>iPhone or older Autark app<\/em> to connect to one company/);
  assert.match(download(rel), /connect it to your company using the code for <em>iPhone or older Autark app<\/em>/);
});
test('My ID product copy explains the number and no longer claims no server holds data', async () => {
  const { faq } = await import('../src/data/faq.mjs');
  const said = (words) => faq.find(({ q }) => q === words).a;
  assert.match(said('What is My ID?'), /number alone does not sign you in, approve a device or grant access to a company/);
  assert.match(said('Does my data go to your servers?'), /keeps a registration record/);
  const access = (await import('../src/pages/access.mjs')).default(rel);
  assert.match(access, /href="\/privacy\/#meeting-server"/);
  assert.doesNotMatch(access, /server holds your data/);
});

test('direct-only connections: no hosted fallback or universal reachability in product or install copy', async () => {
  const { faq } = await import('../src/data/faq.mjs');
  const pages = [home(rel), download(rel), ...platformPages(rel).map(p => p.html), ...faq.map(entry => entry.a)];
  for (const page of ['access', 'how-it-works']) {
    const html = (await import(`../src/pages/${page}.mjs`)).default(rel);
    assert.match(html, /reserves IDs and introduces devices/);
    assert.match(html, /linked company PC|PC linked to the company/);
    pages.push(html);
  }
  for (const html of pages) assert.doesNotMatch(html, /in any network|from anywhere you are|can forward encrypted|forwards encrypted|whether direct or through|through the meeting server, only slower|traffic forwarded by the server/i);
});

const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

test('Search Console: every built page of the site carries the one verification tag in its <head>', () => {
  const tag = '<meta name="google-site-verification" content="auvL41drkjjbE08vbbMKI2zVhw4y4qy-F1MMePFU_MQ">';
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' }); // CI runs the tests before the build
  const all = readdirSync(join(root, 'dist'), { recursive: true }).map(String).filter((f) => f.endsWith('.html') && !/^get[\\/]/.test(f));
  const pages = all.filter((f) => !readFileSync(join(root, 'dist', f), 'utf8').includes('http-equiv="refresh"')); // moved-address stubs have no real page
  assert.ok(pages.length >= 19, `only ${pages.length} pages built`);
  for (const f of pages) {
    const html = readFileSync(join(root, 'dist', f), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    assert.equal(head.split(tag).length - 1, 1, `${f}: the tag must appear once in <head>`);
  }
});

test('the switch of the plugin store: while it is off nothing of the site leads to the plugin page, which stays ready', async () => {
  const { PLUGINS_OPEN } = await import('../src/config.mjs');
  checkStore(root, site.url, PLUGINS_OPEN);
  assert.ok((await import('../src/pages/plugins.mjs')).default(rel).includes('<h2 id="trust"'), 'the page itself can be built at any time');
});

function checkStore(folder, url, open) {
  const dist = join(folder, 'dist');
  const base = new URL(url + '/').pathname;
  const dir = join(dist, ...base.split('/').filter(Boolean));
  const read = (file) => readFileSync(join(dir, file), 'utf8');
  assert.equal(read('index.html').includes('href="' + base + 'plugins/"'), open, 'footer');
  for (const slug of ['plugins', 'plugins/build']) { // the store's page and the guide for authors
    assert.equal(existsSync(join(dir, slug, 'index.html')), open, slug);
    assert.equal(read('sitemap.xml').includes('<loc>' + url + '/' + slug + '/</loc>'), open, 'sitemap: ' + slug);
    assert.equal(read('llms.txt').includes('(' + url + '/' + slug + '/)'), open, 'llms.txt: ' + slug);
  }
  if (!open) for (const file of readdirSync(dist, { recursive: true }).map(String)) {
    if (/\.(html|xml|txt|json)$/.test(file)) assert.doesNotMatch(readFileSync(join(dist, file), 'utf8'), /\/plugins\/|teydra\/autark-plugins/, file);
  }
}

test('open the store and close it again under a path prefix: no page or link left behind', (t) => {
  // A sibling so the guest page can still read ../desktop. Never build over the site's own dist or edit its config.
  const copy = mkdtempSync(join(root, '..', '.site-store-'));
  t.after(() => rmSync(copy, { recursive: true, force: true, maxRetries: 3 }));
  for (const name of ['build.mjs', 'src', 'public', 'worker/release-map.mjs']) cpSync(join(root, name), join(copy, name), { recursive: true });
  const file = join(copy, 'src/config.mjs');
  const original = readFileSync(file, 'utf8');
  const url = 'https://host.example/autark';
  for (const open of [true, false]) {
    writeFileSync(file, original.replace(/export const PLUGINS_OPEN = (true|false);/, 'export const PLUGINS_OPEN = ' + open + ';'));
    execFileSync(process.execPath, ['build.mjs'], { cwd: copy, env: { ...process.env, SITE_URL: url, OFFLINE: '1' } });
    checkStore(copy, url, open);
  }
});

test('base path follows SITE_URL: / by default (openautark.com, B-084), a sub path for a shared host', () => {
  if (!process.env.SITE_URL) assert.equal(BASE, '/');
  const probe = `import('${pathToFileURL(join(root, 'src/layout.mjs')).href}').then((m) => process.stdout.write(m.BASE + ' ' + m.abs('download')))`;
  const run = (url) => execFileSync(process.execPath, ['--input-type=module', '-e', probe], { env: { ...process.env, SITE_URL: url } }).toString();
  assert.equal(run('https://autark.example.com/'), '/ https://autark.example.com/download/');
  assert.equal(run('https://host.example/sub/autark'), '/sub/autark/ https://host.example/sub/autark/download/');
});

test('platforms: PC first (Windows, macOS, Linux), then phone (Android, iPhone)', () => {
  assert.deepEqual(platforms.map((p) => p.id), ['windows', 'mac', 'linux', 'android', 'iphone']);
  assert.deepEqual(platformKinds.map((k) => k.id), ['pc', 'phone']);
  assert.equal(platforms.find((p) => p.id === 'iphone').file, null);
});

test('file links live on OpenAutark under /get/, the old checksums link keeps answering', () => {
  assert.equal(release.repo, 'teydra/OpenAutark');
  const byId = Object.fromEntries(downloads.map((d) => [d.id, d]));
  for (const id of ['windows', 'mac', 'mac-zip', 'linux', 'android', 'checksums']) assert.equal(byId[id].path, `get/${id}`);
  assert.equal(byId.android.file, 'autark-android.apk');
  assert.deepEqual(legacyFileLinks, [{ path: 'download/checksums', id: 'checksums' }]);
  assert.deepEqual(release.historyApis, ['https://api.github.com/repos/teydra/OpenAutark/releases'], 'the changelog reads only the public repo; the old one is private');
});

test('one page per platform with a canonical address, one h1, a big button and valid structured data', () => {
  const pages = platformPages(rel);
  assert.equal(pages.length, 5);
  for (const { slug, html } of pages) {
    const p = platforms.find((x) => `download/${x.id}` === slug);
    assert.ok(html.includes(`<link rel="canonical" href="${site.url}/${slug}/">`), slug);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, slug);
    if (p.file) assert.ok(html.includes(`href="${site.url}/get/${p.id}" data-dl="${p.id}"`), `${slug} button is the site's own /get/${p.id} address (it redirects to the reviewed file; no file name in the page)`);
    else assert.ok(!html.includes('.apk"') && html.includes('href="#steps"'), 'iPhone has no file, only the way to set it up');
    const graph = ldOf(html).flatMap((g) => g['@graph']);
    assert.ok(graph.some((n) => n['@type'] === 'HowTo' && n.step.length >= 2), `${slug} HowTo`);
    assert.ok(graph.some((n) => n['@type'] === 'WebPage' && n.breadcrumb.itemListElement.length === 3), `${slug} breadcrumb`);
  }
});

// The start page is short – the promise with one download button that
// finds the visitor's platform, the three steps, the footer. Choosing a platform happens on /download/ only.
test('home: hero with one auto download button, three steps, footer – no platform list, no status chips, no umbrella links', () => {
  const html = home(rel);
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  assert.equal((main.match(/<section[\s>]/g) || []).length, 3, 'hero, the steps and "open by design"; then the footer');
  assert.ok(main.indexOf('id="top"') < main.indexOf('id="how"') && main.indexOf('id="how"') < main.indexOf('id="open"'));
  assert.match(main, /docs\/OPEN_API\.md/, 'open by design links the open API guide');
  assert.equal((main.match(/data-dl-auto/g) || []).length, 1, 'exactly one download button');
  assert.match(main, new RegExp(`<a class="link" href="${BASE}download/">Other devices`), 'a small link to every device');
  for (const p of platforms.filter((x) => x.id !== 'windows')) assert.ok(!html.includes(`download/${p.id}/`), `no ${p.id} link on the home page (header, main or footer)`);
  assert.ok(!html.includes('data-plat=') && !html.includes('class="plats'), 'no platform tiles');
  assert.ok(!ldOf(html).flatMap((g) => g['@graph']).some((n) => n['@type'] === 'FAQPage'), 'the FAQ structured data lives on /faq/');
  assert.ok(!html.includes('pill--available') && !html.includes('id="status"') && !html.includes('· working'));
  assert.ok(!html.includes(`href="${maker.umbrellaUrl}"`) && !html.includes(`href="${maker.telecodingUrl}"`) && !html.includes(maker.umbrella));
});

test('/pair/ stays out of search, keeps the typed ID and offers the Android app with the Android page as fallback', async () => {
  const html = (await import('../src/pages/pair.mjs')).default(rel);
  assert.ok(html.includes('noindex') && html.includes('data-pair-id') && html.includes('data-pair-copy'));
  const js = readFileSync(join(root, 'src', 'assets', 'site.js'), 'utf8');
  assert.ok(js.includes("link.slice(link.lastIndexOf('#') + 1)"), 'the code shown stands behind the last # of the link');
  assert.ok(js.includes('${location.pathname}#${link') && !js.includes('?id='), 'the app gets the whole link');
  assert.ok(html.includes('data-package="com.teydralab.autark.android"') && html.includes(`data-fallback="${site.url}/download/android/"`));
});

test('/my-id/ is a browser help page, not a way to connect or pass a QR code to an app', async () => {
  const start = /SCAN_START = '([^']+)'/.exec(readFileSync(join(root, '..', 'desktop', 'src', 'shared', 'person', 'scan-code.ts'), 'utf8'))?.[1];
  assert.equal(new URL(start).pathname, '/my-id/', 'the address in the QR code is this page');
  const html = (await import('../src/pages/my-id.mjs')).default(rel);
  assert.match(html, /noindex/);
  assert.match(html, /<em>Who uses this device\?<\/em>.*<em>Connect with My ID<\/em>.*tap <em>\+<\/em>/);
  assert.match(html, /Tap <em>Scan<\/em>.*in-app camera at the original QR code/);
  assert.match(html, /<em>Use another My ID<\/em>.*<em>No, connect it to my other device<\/em>/);
  assert.match(html, /<em>On your other devices<\/em>.*<em>Add to this device<\/em>/);
  assert.match(html, /<h2>On iPhone<\/h2>\s*<p>.*<em>iPhone or older Autark app<\/em>.*<em>Scan QR code<\/em>.*<em>Enter a code instead<\/em>.*accept the request/);
  assert.match(html, /If the phone shows numbers, type them on the device that displayed the QR code/);
  assert.doesNotMatch(html, /data-pair|intent:/);
  const js = readFileSync(join(root, 'src', 'assets', 'site.js'), 'utf8');
  const from = js.indexOf("const pairId = $('[data-pair-id]');");
  assert.notEqual(from, -1);
  const block = js.slice(from, js.indexOf('/* ── hero: the company at work', from));
  new Function('$', 'location', block)(() => null, {
    get hash() { assert.fail('the My ID landing page must not read the QR fragment'); },
  });
  assert.match(readFileSync(join(root, 'src', 'config.mjs'), 'utf8'), /export const unlisted = \[[^\]]*'my-id'/);
});

test('/pair/ Copy: the nine digits, which every app\'s code field takes, also from a link with the company\'s key', async () => {
  const js = readFileSync(join(root, 'src', 'assets', 'site.js'), 'utf8');
  const from = js.indexOf("const pairId = $('[data-pair-id]');");
  const block = js.slice(from, js.indexOf('/* ── hero: the company at work', from));
  const digits = '811926419', key = 'A'.repeat(43);
  for (const os of ['iphone', 'android', 'mac', 'windows']) for (const hash of [`#${digits}`, `#${key}#${digits}`, `#${key}%23${digits}`]) {
    const part = () => ({ hidden: true, textContent: '', dataset: { package: 'p', fallback: 'f' }, classList: { add() {} }, addEventListener(_, press) { this.press = press; } });
    const parts = Object.fromEntries(['[data-pair-id]', '[data-pair-copy]', '[data-pair-ios]', '[data-pair-open]', 'span'].map((name) => [name, part()]));
    const copied = [];
    new Function('$', 'location', 'navigator', 'os', block)((name) => parts[name], { hash, host: 'openautark.com', origin: 'https://openautark.com', pathname: '/pair/' }, { clipboard: { writeText: async (text) => { copied.push(text); } } }, os);
    assert.equal(parts['[data-pair-id]'].textContent, digits);
    await parts['[data-pair-copy]'].press();
    assert.deepEqual(copied, [digits], `${os} ${hash}`);
    assert.equal(parts.span.textContent, 'Copied');
    if (os === 'android') assert.ok(parts['[data-pair-open]'].href.includes(`/pair/${decodeURIComponent(hash)}#Intent;`), 'opening hands the whole link on');
  }
});

test('/pair/ with a company\'s newer QR code: the whole link goes to the app, no ID to copy, and an iPhone is told to use the Company ID', async () => {
  const js = readFileSync(join(root, 'src', 'assets', 'site.js'), 'utf8');
  const from = js.indexOf("const pairId = $('[data-pair-id]');");
  const block = js.slice(from, js.indexOf('/* ── hero: the company at work', from));
  const start = /COMPANY_QR_START = '([^']+)'/.exec(readFileSync(join(root, '..', 'desktop', 'src', 'shared', 'link', 'find', 'links.ts'), 'utf8'))?.[1];
  assert.equal(new URL(start).pathname, '/pair/', 'the address in a company\'s QR code is this page');
  const { hash } = new URL(`${start}${'A'.repeat(91)}.id`);
  const html = (await import('../src/pages/pair.mjs')).default(rel);
  const names = ['[data-pair-id]', '[data-pair-label]', '[data-pair-steps]', '[data-pair-new]', '[data-pair-copy]', '[data-pair-ios]', '[data-pair-open]', 'span'];
  for (const name of names.slice(0, -1)) assert.ok(html.includes(name.slice(1, -1)), name);
  for (const os of ['iphone', 'android', 'windows']) {
    const parts = Object.fromEntries(names.map((name) => [name, { hidden: !['[data-pair-label]', '[data-pair-steps]'].includes(name), textContent: '', dataset: { package: 'p', fallback: 'f' }, classList: { add() {} }, addEventListener() {} }]));
    new Function('$', 'location', 'navigator', 'os', block)((name) => parts[name], { hash, host: 'openautark.com', origin: 'https://openautark.com', pathname: '/pair/' }, {}, os);
    assert.equal(parts['[data-pair-id]'].textContent, 'Company QR code');
    assert.deepEqual(names.filter((name) => !parts[name].hidden && name !== 'span' && name !== '[data-pair-id]'), ['[data-pair-new]', ...os === 'android' ? ['[data-pair-open]'] : []], os);
    if (os === 'android') assert.ok(parts['[data-pair-open]'].href.startsWith(`intent://openautark.com/pair/${hash}#Intent;`), 'the app gets the whole code');
  }
});

test('Android has one app and one button, Samsung’s Auto Blocker is named (the rest: android.test.mjs)', () => {
  const html = platformPages(rel).find((p) => p.slug === 'download/android').html;
  assert.ok(html.includes(`href="${site.url}/get/android" data-dl="android"`));
  assert.equal(html.match(/data-dl="android[^"]*"/g).length, 1);
  assert.ok(html.includes('Keep Google Play Protect on. If it blocks the app, stop.'));
  // Samsung Auto Blocker: where it is, in English and German. What the page says to do there: android.test.mjs.
  assert.match(html, /Unbekannte App gesperrt/);
  assert.match(html, /Settings › Security and privacy › Auto Blocker/);
  assert.match(html, /Einstellungen › Sicherheit und Datenschutz › Automatische Sperre/);
  const js = readFileSync(join(root, 'src', 'assets', 'site.js'), 'utf8');
  assert.ok(js.includes(`os === 'android' ? '?start' : ''`) && !js.includes('Get the Android app'));
  assert.ok(js.includes("a[data-dl=\"android\"]") && js.includes('history.replaceState'));
});

test('Windows, Mac and Linux pages: on a phone a hidden hint offers the link to open the page on the computer', () => {
  for (const id of ['windows', 'mac', 'linux']) {
    const html = platformPages(rel).find((p) => p.slug === `download/${id}`).html;
    assert.ok(/data-phone-hint hidden/.test(html) && html.includes(`data-copy="${site.url}/download/${id}/"`), id);
  }
  assert.ok(!platformPages(rel).find((p) => p.slug === 'download/android').html.includes('data-phone-hint'));
  const js = readFileSync(join(root, 'src', 'assets', 'site.js'), 'utf8');
  assert.ok(js.includes(`if (os === 'android' || os === 'iphone') $$('[data-phone-hint]')`));
});

test('Windows page: the direct download is the one main button, the Microsoft Store a quiet line below it', () => {
  const pages = platformPages(rel);
  const win = pages.find((p) => p.slug === 'download/windows').html;
  const at = win.indexOf(`<a href="${stores.microsoft}"`);
  assert.ok(at > win.indexOf('data-dl="windows"') && at < win.indexOf('id="next-h"'), 'right below the button');
  assert.equal((win.match(/btn--lg/g) || []).length, 1, 'the Store is a text link, not a second button');
  assert.ok(pages.every((p) => p.slug === 'download/windows' || !p.html.includes(stores.microsoft)));
});

test('iPhone page: the App Store is the main button, My ID is the way in, iOS 17, and the honest phone-use note', () => {
  const html = platformPages(rel).find((p) => p.slug === 'download/iphone').html;
  assert.ok(html.includes(`<a class="btn btn--ink btn--lg" href="${stores.apple}"`) && html.includes('My ID') && html.includes('iOS 17'));
  // The Company ID stands there only in the one sentence that says it does not work yet (IPHONE_COMPANY_ID in config.mjs).
  const body = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  if (!IPHONE_COMPANY_ID) {
    assert.equal(body.split(iphoneCodeNote).length, 2, 'the sentence, once');
    assert.ok(!body.replace(iphoneCodeNote, '').includes('Company ID'), 'nothing else names the Company ID');
  }
  assert.ok(!html.includes('Remote ID') && !/your PC’s|accept on the PC/.test(html), 'identity-sync P5: a code (Company ID or My ID), accepted on a device of the company');
  assert.ok(!/Home Screen|web app/.test(html), 'no Home Screen web app any more');
  assert.ok(html.includes('cannot use other iPhone apps'));
  assert.ok(!html.includes('Tailscale'));
});

test('FAQ: German has its own address, and the answer says what is English and what is not', async () => {
  const html = (await import('../src/pages/faq.mjs')).default(rel);
  const answer = html.match(/<div id="german"><p>([^<]+)<\/p>/)?.[1] ?? '';
  assert.match(answer, /The app itself, with its menus and buttons, is in English\./);
  assert.match(answer, /can work and answer in German/);
});

test('download page and FAQ: the iPhone app comes from the App Store, no web app, no Wi-Fi or Tailscale', async () => {
  const html = download(rel);
  assert.ok(html.includes(`href="${stores.apple}"`) && !/Home Screen|web app/.test(html), 'the short iPhone line');
  const { faq } = await import('../src/data/faq.mjs');
  const phone = faq.find((entry) => entry.q === 'Can I use it from my phone?').a;
  assert.ok(phone.includes('App Store') && phone.includes('meeting server') && !/Home Screen|web app/.test(phone));
  assert.ok(!/manager sets that up|Wi-Fi or Tailscale/.test(phone), phone);
});

test('while the App Store app is behind, the iPhone page and the download page each say so once', () => {
  if (!iphoneStoreNote) return;
  const iphone = platformPages(rel).find((p) => p.slug === 'download/iphone').html;
  for (const html of [iphone, download(rel)]) assert.equal(html.split(iphoneStoreNote).length, 2);
});

test('the FAQ answer about the phone carries the same iPhone note, and only while it holds', async () => {
  const { faq } = await import('../src/data/faq.mjs');
  const phone = faq.find((entry) => entry.q === 'Can I use it from my phone?').a;
  assert.equal(phone.split('The iPhone app in the App Store today').length, iphoneStoreNote ? 2 : 1);
  assert.match(phone, /from the App Store\. \S/);
});

test('a link that names GitHub or Discord leads there', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' });
  const pages = readdirSync(join(root, 'dist'), { recursive: true }).map(String).filter((f) => f.endsWith('.html') && !/changelog/.test(f));
  for (const f of pages) {
    for (const [, href, text] of readFileSync(join(root, 'dist', f), 'utf8').matchAll(/<a\b[^>]*?href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      if (/discord\.gg/.test(href)) assert.doesNotMatch(text, /GitHub/, f);
      if (/github\.com/.test(href)) assert.doesNotMatch(text, /Discord/, f);
    }
  }
});

test('no built page or text sends anyone to TestFlight; the changelog keeps its history', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' });
  const texts = readdirSync(join(root, 'dist'), { recursive: true }).map(String).filter((f) => /\.(html|txt|json)$/.test(f) && !/changelog/.test(f));
  assert.ok(texts.length > 20);
  for (const f of texts) assert.ok(!/TestFlight|not in the App Store/i.test(readFileSync(join(root, 'dist', f), 'utf8')), f);
});

test('/pair/ on an iPhone says to type the code in the Autark app', async () => {
  const html = (await import('../src/pages/pair.mjs')).default(rel);
  assert.ok(html.includes('data-pair-ios') && html.includes('open the ' + site.name + ' app') && !/Home Screen/.test(html));
});

test('build uses the reviewed website snapshot and never fetches GitHub latest', () => {
  const mock = "globalThis.fetch = () => { throw new Error('unexpected network request'); };";
  execFileSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, join(root, 'build.mjs')], { cwd: root, stdio: 'pipe' });
  const siteDir = join(root, 'dist', ...BASE.split('/').filter(Boolean));
  const facts = JSON.parse(readFileSync(join(siteDir, 'facts.json'), 'utf8'));
  assert.equal(facts.platforms.windows.version, release.fallback.windows.version);
  assert.equal(facts.platforms.windows.sizeMb, release.fallback.windows.sizeMb);
  assert.equal(facts.platforms.android.version, release.fallback.android.version);
  assert.match(readFileSync(join(siteDir, 'changelog/feed.xml'), 'utf8'), /<item>/);
});

test('the build keeps the site\'s hosting headers: no camera or microphone anywhere, and there is no /app/ page', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' });
  const vercel = JSON.parse(readFileSync(join(root, 'dist', 'vercel.json'), 'utf8'));
  const policy = (h) => h.headers.find((x) => x.key === 'Permissions-Policy')?.value;
  assert.ok(vercel.headers.some((h) => policy(h) === 'camera=(), microphone=(), geolocation=()'));
  // the one exception: the guest page of a meeting, for itself only
  const open = vercel.headers.filter((h) => /camera=\(self\)/.test(policy(h) ?? ''));
  assert.deepEqual(open.map((h) => [h.source, policy(h)]), [['/meet/(.*)', 'camera=(self), microphone=(self), display-capture=(self), geolocation=()']]);
  // and no other site can put that page, with its buttons, into a frame of its own (a meta tag cannot say this)
  assert.equal(open[0].headers.find((x) => x.key === 'Content-Security-Policy')?.value, "frame-ancestors 'none'");
  assert.ok(!existsSync(join(root, 'dist-app')) && !existsSync(join(root, 'dist', ...BASE.split('/').filter(Boolean), 'app', 'shell.js')));
  assert.ok(!readFileSync(join(root, 'dist', ...BASE.split('/').filter(Boolean), 'sitemap.xml'), 'utf8').includes('/app/'));
});

test('all guest pages are whole: every module, style and icon they name is there, and nothing comes from elsewhere', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' });
  const old = join(root, 'dist', ...BASE.split('/').filter(Boolean), 'meet');
  // start.js sends a marked link to 2/ or 3/ and opens the older hosts' page for every other
  const start = readFileSync(join(old, 'start.js'), 'utf8').replace('void import(', 'location.replace(');
  const opened = (hash) => { let to; new Function('location', start)({ hash, replace: (url) => { to = url; } }); return to; };
  assert.deepEqual(['#3-abc', '#2-abc', '#abc'].map(opened), ['./3/#3-abc', './2/#2-abc', './ui/meeting/guest-page.js']);
  for (const [meet, script] of [[old, './start.js'], [join(old, '2'), './ui/meeting/guest-page.js'], [join(old, '3'), './ui/meeting/guest-page.js']]) {
    const html = readFileSync(join(meet, 'index.html'), 'utf8');
    const named = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(named, ['./app.css', script]);
    const seen = new Set();
    const walk = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      const code = readFileSync(file, 'utf8');
      for (const [, spec] of code.matchAll(/^(?!\s*(?:\*|\/\/))(?:import\s*|.*\bfrom\s*)['"]([^'"]+)['"]/gm)) {
        assert.match(spec, /^\.{1,2}\/.+\.js$/, file + ' loads ' + spec);
        walk(join(file, '..', spec));
      }
    };
    walk(join(meet, 'ui/meeting/guest-page.js'));
    assert.ok(seen.size > 20, 'walked ' + seen.size);
    const code = readFileSync(join(meet, 'ui/meeting/guest-page.js'), 'utf8') + readFileSync(join(meet, 'ui/meeting/stage.js'), 'utf8');
    for (const icon of ['microphone', 'microphone-slash', 'speaker-high', 'speaker-slash', 'video-camera', 'video-camera-slash', 'monitor-arrow-up', 'chat-circle', 'phone-disconnect', 'info', 'x']) {
      assert.ok(code.includes("'" + icon + "'") && existsSync(join(meet, 'icons', icon + '.svg')), icon);
    }
    assert.doesNotMatch(readFileSync(join(meet, 'app.css'), 'utf8'), /@import|url\((?!["']?(?:data:|#))/, 'the style loads nothing');
  }
});

test('the guest page at /meet/3/ asks nothing but its own address and the public relays, and has their list and noble as the app has them', async () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' });
  const built = join(root, 'dist', ...BASE.split('/').filter(Boolean), 'meet/3');
  assert.match(readFileSync(join(built, 'index.html'), 'utf8'), /default-src 'none'; script-src 'self';[^"]* connect-src 'self' wss:; media-src blob:; base-uri 'none'; form-action 'none'"/);
  const load = (file) => import(pathToFileURL(join(built, file)).href);
  assert.deepEqual((await load('shared/link/find/relays-v1.js')).default, JSON.parse(readFileSync(join(root, '../desktop/src/shared/link/find/relays-v1.json'), 'utf8')));
  const { ownNumber } = await load('shared/link/find/event.js'); // goes through the vendored noble
  assert.match(ownNumber(new Uint8Array(32), 'aabbccdd'), /^aabbccdd[0-9a-f]{8}$/);
  // the npm files as they are: a new version in the app brings its files here too
  const npm = join(root, '../desktop/node_modules/@noble');
  if (!existsSync(npm)) return;
  const noble = join(root, 'src/vendor/noble');
  const same = (file) => assert.equal(readFileSync(join(noble, file), 'utf8').replaceAll('\r\n', '\n'), readFileSync(join(npm, file), 'utf8').replaceAll('\r\n', '\n'), file);
  for (const entry of readdirSync(noble, { recursive: true, withFileTypes: true })) if (entry.isFile()) same(join(entry.parentPath, entry.name).slice(noble.length + 1));
});

test('the pages for older hosts are byte for byte the ones that were online: that of 0.3.77-beta.5 beside start.js, the last with our server in 2/', () => {
  const meet = join(root, 'public', 'meet');
  const all = readdirSync(meet, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(meet.length + 1).replaceAll('\\', '/')).filter((file) => file !== 'start.js').sort();
  const frozen = (files) => {
    const sum = createHash('sha256');
    for (const file of files) {
      const text = readFileSync(join(meet, file), 'utf8').replaceAll('\r\n', '\n');
      sum.update(file + '\n' + (file === 'index.html' ? text.replace('./start.js', './ui/meeting/guest-page.js') : text));
    }
    return [files.length, sum.digest('hex')];
  };
  assert.deepEqual(frozen(all.filter((file) => !/^[23]\//.test(file))), [49, '49da7a895c5023cdea349da42c3667036328c0c13e4216bfc4f56537ddb91e84']);
  assert.deepEqual(frozen(all.filter((file) => file.startsWith('2/'))), [50, 'e534e557cb2de65632e9bbd9fcc0d02cb17e835567f337becbd1fa602c028916']);
});

// A version switch once left the version beside the home button and on /compare/ behind: every built text names the
// current version only; older ones live in the changelog and in the release list of llms-full.txt.
test('after a version switch the built site names the previous release only in its history, and links only the newest files', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, stdio: 'pipe' });
  const history = JSON.parse(readFileSync(join(root, 'src/data/release-history.json'), 'utf8'));
  const [current, previous] = history;
  // The notarized Mac DMG may stay on its own, older version until a notarized DMG of the newest release is checked.
  // Android may stay on its own, older version while a release leaves the APKs byte-identical (0.3.30: PC-only hotfix).
  // The Mac ZIP is the update path (latest-mac.yml) and stays on its own, older version until a new ZIP is published; the notarized DMG of the newest release is the Mac download (0.3.30: Konrad 05.12.2026).
  for (const os of ['windows', 'linux']) assert.equal(release.fallback[os].version, current.version, os);
  if (release.fallback.macZip.version !== current.version) assert.ok(previous && history.slice(1).some((r) => r.version === release.fallback.macZip.version), 'the Mac ZIP stays on a version that has its own changelog entry');
  if (release.fallback.android.version !== current.version) assert.ok(previous && history.slice(1).some((r) => r.version === release.fallback.android.version), 'Android stays on a version that has its own changelog entry');
  assert.ok(current.assets.every((a) => a.href?.startsWith('/get/')), 'the newest entry links the stable download addresses');
  assert.ok(history.slice(1).every((r) => (r.assets || []).every((a) => !a.href?.startsWith('/get/'))), 'older entries are plain labels');
  const siteDir = join(root, 'dist', ...BASE.split('/').filter(Boolean));
  const texts = readdirSync(join(root, 'dist'), { recursive: true }).map(String).filter((f) => /\.(html|txt|json|webmanifest)$/.test(f));
  assert.ok(texts.length > 20);
  for (const f of texts) {
    let t = readFileSync(join(root, 'dist', f), 'utf8');
    assert.ok(!/next[ _-]release/i.test(t), `${f}: nothing is announced as "next release"`);
    if (f.replaceAll('\\', '/').includes('changelog/')) continue;
    // The notarized DMG keeps its own version while it differs: the Mac pages, the download overview and the privacy text name it on purpose.
    const dmgOwn = release.fallback.mac.version !== current.version;
    const androidOwn = release.fallback.android.version !== current.version; // the same for the unchanged Android APKs
    const zipOwn = release.fallback.macZip.version !== current.version; // and for the Mac ZIP behind the update path
    if (dmgOwn && /^(download\/mac\/|download\/index|privacy\/)/.test(f.replaceAll('\\', '/'))) continue;
    if (androidOwn && /^(download\/android\/|download\/index)/.test(f.replaceAll('\\', '/'))) continue;
    if (androidOwn) t = t.replace(/"android(Full)?":\{"version":"[^"]+","date":"[^"]+","sizeMb":\d+\}/g, '').replace(/"android": \{\s*"version": "[^"]+"/, '').replace(/"full": \{\s*"version": "[^"]+"/, '').replace(/Android app [\d.]+ \(/, 'Android app (');
    if (zipOwn) t = t.replace(/"macZip":\{"version":"[^"]+","date":"[^"]+","sizeMb":\d+\}/g, '').replace(/"zip": \{\s*"version": "[^"]+"/, '').replace(/ZIP \(version [\d.]+/, '').replace(/ZIP button downloads version [\d.]+ \(/, 'ZIP button downloads (').replace(/"macZip": \{\s*"version": "[^"]+"/, '');
    if (dmgOwn) t = t.replaceAll('macOS stays at ' + release.fallback.mac.version, '').replaceAll('macOS ' + release.fallback.mac.version, '').replaceAll(release.files.macDmg, '').replace(/"mac":\{"version":"[^"]+","date":"[^"]+","sizeMb":\d+\}/g, '').replace(/"macos": \{\s*"version": "[^"]+"/, '').replace(/DMG \(version [\d.]+/, '').replace(/"macZip":\{"version":"[^"]+","date":"[^"]+","sizeMb":\d+\}/g, '').replace(/"zip": \{\s*"version": "[^"]+"/, '').replace(/ZIP \(version [\d.]+/, '');
    // The privacy notice names the previous desktop version on purpose: it still attaches a log excerpt until updated.
    t = t.replaceAll(`Desktop version ${previous.version} and earlier`, '');
    t = t.replaceAll(`Desktop version ${previous.version} and later`, ''); // the same notice: 0.3.29 is where the automatic log excerpt ends
    t = t.replaceAll(`- v${previous.version} (${previous.llms?.date}): ${previous.llms?.url}`, '');
    assert.ok(!t.includes(previous.version), `${f}: still names ${previous.version}`);
  }
  const page = (p) => readFileSync(join(siteDir, p, 'index.html'), 'utf8');
  assert.ok(page('').includes(`>v${current.version} · `), 'version beside the home button');
  assert.ok(page('compare').includes(`data-rel="windows-v">${current.version}<`), 'version on /compare/');
  const forum = 'https://gotcha.openautark.com/';
  assert.ok(page('').includes('href="' + forum + '"'), 'the home page links to the agent forum');
  for (const f of ['llms.txt', 'llms-full.txt']) {
    const guide = readFileSync(join(siteDir, f), 'utf8');
    assert.ok(guide.includes('[GOTCHA](' + forum + ')') && guide.includes('](' + forum + 'how)'), f);
  }
  const facts = JSON.parse(readFileSync(join(siteDir, 'facts.json'), 'utf8'));
  assert.ok(!('computerControl' in facts.platforms.macos), 'no macOS computer use claim until it has run on a real Mac');
  assert.deepEqual(Object.keys(facts.statusLabels), ['available', 'planned']);
  assert.ok(facts.capabilities.every((c) => facts.statusLabels[c.status]), 'every status in use is explained');
  // privacy facts: never an unqualified "no analytics" – the apps and the download buttons send anonymous counts
  assert.ok(!('analytics' in facts.privacy), 'no ambiguous analytics key');
  assert.equal(facts.privacy.individualTracking, false);
  assert.deepEqual(Object.keys(facts.privacy.anonymousUsageCounts).slice(0, 5), ['what', 'desktop', 'android', 'iphone', 'website']);
  assert.match(facts.privacy.anonymousUsageCounts.desktop, /no switch since 0\.3\.71/);
  assert.match(facts.privacy.anonymousUsageCounts.android, /Count my use anonymously/);
  assert.match(facts.privacy.anonymousUsageCounts.iphone, /sends no usage signal/);
  for (const f of ['llms.txt', 'llms-full.txt', 'facts.json']) assert.ok(!/no analytics/i.test(readFileSync(join(siteDir, f), 'utf8')), `${f}: no unqualified "no analytics"`);
});

test('download overview lists every platform page', () => {
  const html = download(rel);
  for (const p of platforms) assert.ok(html.includes(`download/${p.id}/`), p.id);
  assert.ok(!html.includes('pill--available'));
});

// 18.11.2026 (a mail gateway marked mails with a link to the site as suspicious – a direct link to an installer): no address
// 24.11.2026 (owner): the platform pages' big button downloads in one click. It points at /get/<id>, an address without a file name;
// dist/_redirects (src/file-links.mjs) sends it to the reviewed file on GitHub. The pages still name no file,
// and mails and posts keep linking to the platform page, not to /get/.
const FILE_LINK = /(?:https?:)?\/\/[^"'\s<>)]*\.(?:exe|apk|dmg|AppImage|zip|msi)|releases\/(?:latest\/)?download\/(?!SHA256SUMS\.txt)[^"'\s<>)]*/i;
test('no page links to an installer file; the buttons lead to a page here or to the release page', async () => {
  const pages = [home(rel), await download(rel), ...platformPages(rel).map((p) => p.html)];
  for (const [i, html] of pages.entries()) assert.doesNotMatch(html, FILE_LINK, `page ${i}`);
  assert.ok(home(rel).includes(`href="${site.url}/get/windows" data-dl="windows"`), 'the home button starts the Windows download in one click (/get/windows)');
  assert.ok(!home(rel).includes('/download/windows/" data-dl="windows"'), 'the home button no longer goes through the Windows page first');
  for (const d of downloads) {
    const target = d.id === 'checksums' ? `${site.url}/${SUMS_PATH}` : `${site.url}/download/${d.page || d.id}/`;
    assert.doesNotMatch(target, /\.(?:exe|apk|dmg|AppImage|zip|msi)$/i, d.id);
  }
});

test('every download page the built files and facts name was built, and so was the checksums file', () => {
  const siteDir = join(root, 'dist', ...BASE.split('/').filter(Boolean));
  const facts = JSON.parse(readFileSync(join(siteDir, 'facts.json'), 'utf8'));
  const ids = new Set();
  for (const d of Object.values(facts.downloads)) if (d.page.startsWith(`${site.url}/download/`)) ids.add(d.page.slice(site.url.length));
  for (const f of [join(siteDir, 'llms.txt'), join(siteDir, 'llms-full.txt'), join(siteDir, 'facts.json'), join(root, 'dist', 'vercel.json')]) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\/download\/([a-z0-9-]+)\//g)) ids.add(`/download/${m[1]}/`);
  }
  assert.ok(ids.size >= 3, 'found the download pages');
  for (const path of ids) assert.ok(existsSync(join(siteDir, path, path.endsWith('/') ? 'index.html' : '')), `${path} is built`);
  assert.ok(!/download\/linux-deb\/|download\/mac-zip\//.test(readFileSync(join(siteDir, 'llms-full.txt'), 'utf8')), 'no link to a page that does not exist');
});

test('Android never asks to disable Play Protect and Windows explains how to verify the signer', () => {
  const pages = platformPages(rel);
  const android = pages.find((p) => p.slug === 'download/android').html;
  assert.doesNotMatch(android, /(?:disable|turn off|switch off) (?:Google )?Play Protect|Play Protect off|switch it off/i);
  const win = pages.find((p) => p.slug === 'download/windows').html;
  assert.match(win, /Get-AuthenticodeSignature/);
  assert.match(win, /Status must be <strong>Valid<\/strong>/);
  assert.match(win, /Do not disable Windows protection/);
  const all = pages.map((p) => p.html).join('') + home(rel) + download(rel);
  assert.ok(!/not code-signed|no Windows certificate|build is not signed|builds are not signed/i.test(all));
});

// 02.12.2026 (Mika's Windows customer test): the install needs no admin rights, but Windows asks for one optional permission
// (the desktop helper for screen control) at the end of the install or at the first start. No page may promise "no admin
// rights" without naming that prompt.
test('Windows pages do not promise "no admin rights" without the optional screen-control prompt', async () => {
  const pages = [home(rel), await download(rel), ...platformPages(rel).map((p) => p.html)];
  for (const [i, html] of pages.entries()) {
    const text = html.replace(/<[^>]+>/g, ' ');
    for (const m of text.matchAll(/no admin rights|without admin rights/gi)) {
      const around = text.slice(Math.max(0, m.index - 80), m.index + 240);
      assert.match(around, /install(?:er| itself)? needs no admin rights|Installs? without admin rights/i, `page ${i}: "${around.trim()}"`);
      assert.match(text, /optional (?:Windows )?(?:permission|prompt)/i, `page ${i} names the optional prompt`);
    }
  }
  const win = platformPages(rel).find((p) => p.slug === 'download/windows').html.replace(/<[^>]+>/g, ' ');
  assert.match(win, /optional permission[^.]*lock screen/i);
  assert.match(win, /You can say\s+No/i);
});

test('the homepage download facts follow the website release snapshot', () => {
  assert.ok(home(rel).includes(`v${release.fallback.windows.version} · ${release.fallback.windows.sizeMb} MB`));
});

test('no text names "My day" or the old Work section, and Secure is described only as asking before every command', async () => {
  const { readdirSync } = await import('node:fs');
  const files = [join(root, 'build.mjs')];
  for (const d of ['src', 'src/data', 'src/pages']) for (const f of readdirSync(join(root, d))) if (f.endsWith('.mjs')) files.push(join(root, d, f));
  for (const f of files) {
    const t = readFileSync(f, 'utf8');
    assert.ok(!/My day|my-day/i.test(t), `${f}: My day is gone from the app`);
    assert.ok(!/own folders|outside its|files elsewhere|files outside/i.test(t), `${f}: Secure asks before every command; the folder claim is not proven for every engine`);
    assert.ok(!/counts as harmless|without a question/i.test(t), `${f}: in Secure every command asks, also read-only ones`);
    assert.ok(!/\(Work\)|tasks into Work|01 — Work|Work: one inbox/.test(t), `${f}: the Work section is gone from the app`);
  }
});

test('Mac page: the version reads "<version> (macOS preview)" with the notarization line below it; the label follows the version from the release, other platforms have none', async () => {
  for (const version of [rel.mac.version, '0.3.21']) {
    const macFile = platforms.find((p) => p.id === 'mac').file;
    const r = { ...rel, mac: { ...rel.mac, version }, sums: { ...rel.sums, [macFile]: 'a'.repeat(64) } }; // the overview table lists only files with a published SHA-256
    const pages = Object.fromEntries(platformPages(r).map((p) => [p.slug, p.html]));
    assert.ok(pages['download/mac'].includes(`<dd>${version} (macOS preview)</dd>`), `Mac version row for ${version}`);
    assert.match(pages['download/mac'], /<\/dl>\s*<p[^>]*><strong>Apple notarized the app in both the DMG and ZIP\.<\/strong><\/p>/);
    const dl = await download(r);
    assert.ok(dl.includes(`<td>${version} (macOS preview)</td>`), 'download overview table');
  }
  for (const id of ['windows', 'linux', 'android']) {
    const html = platformPages(rel).find((p) => p.slug === `download/${id}`).html;
    assert.ok(!html.includes('macOS preview') && !html.includes('Not notarized'), id);
  }
});

test('platform download buttons point to the /get/ address of the site, not a GitHub file', () => {
  const pages = Object.fromEntries(platformPages(rel).map((p) => [p.slug, p.html]));
  for (const id of ['windows', 'mac', 'linux', 'android']) {
    assert.ok(pages['download/' + id].includes(`href="${site.url}/get/${id}" data-dl="${id}"`), id);
  }
  const mac = pages['download/mac'];
  const { file, label } = release.macDownload;
  assert.ok(mac.includes(`The button downloads <code>${file}</code>`));
  assert.ok(mac.includes(`shasum -a 256 ${file}`) && installSteps.mac().includes(`the ${label} and open it`), 'hash command and steps name the file /get/mac serves');
  assert.equal(downloads.find((d) => d.id === 'mac').file, file);
  assert.equal(downloads.find((d) => d.id === 'mac-zip').file, release.files.macZip, '/get/mac-zip is always the ZIP');
  assert.equal(mac.includes('A DMG of the same app comes back later'), label === 'ZIP');
  assert.equal(installSteps.mac().includes('Eject the DMG'), label === 'DMG');
});

test('macOS: no computer use claim until it has run on a real Mac; /access keeps its warning', async () => {
  const { readdirSync } = await import('node:fs');
  const files = [join(root, 'build.mjs'), join(root, 'src/platform.mjs'), join(root, 'src/layout.mjs')];
  for (const d of ['src/data', 'src/pages']) for (const f of readdirSync(join(root, d))) if (f.endsWith('.mjs') && f !== 'access.mjs') files.push(join(root, d, f));
  const claim = /computer use on Windows, macOS|[Oo]n macOS agents|Agents can also use mouse and keyboard|cannot control the computer|not available on macOS/;
  for (const f of files) assert.ok(!claim.test(readFileSync(f, 'utf8')), `${f}: macOS computer use has not been seen on a real Mac`);
  const access = readFileSync(join(root, 'src/pages/access.mjs'), 'utf8');
  assert.ok(!claim.test(access) && !/on macOS after the Accessibility permission/.test(access));
  assert.match(access, /Mouse and keyboard control has not been seen running on a real Mac\..{0,300}Accessibility/);
});

test('macOS page names the local-network prompt and its Allow button; /access (install.mjs) does not', () => {
  const mac = platformPages(rel).find((p) => p.slug === 'download/mac').html;
  assert.ok(mac.includes('Allow “Autark” to find devices on local networks?'));
  assert.ok(mac.includes('<em>Allow</em>') && mac.includes('<em>Don’t Allow</em>'));
  assert.ok(!installSteps.mac().includes('local networks'));
});

// Task 3.1.102: Linux opens with the mouse; the terminal line is a closed extra and no page asks for chmod.
test('Linux: click steps under the download button, the terminal line closed under "Other ways to install", no chmod', () => {
  const linux = platformPages(rel).find((p) => p.slug === 'download/linux').html;
  const order = ['data-dl="linux-deb"', 'data-dl="linux"', 'without a terminal</h2>', 'the .deb</h3>', 'autark-linux-x64.deb', 'Paket installieren', 'still says', 'the AppImage</h3>', 'Zugriffsrechte', 'Der Datei erlauben sie als Programm auszuführen', 'Als Programm ausführbar', 'Nothing happens?', 'step 3', '<details class="more-ways">', 'install-linux.sh', '</details>', 'id="needs"'];
  const from = linux.indexOf(order[0]); // the labels also stand in the HowTo data in <head>
  const at = order.map((s) => linux.indexOf(s, from));
  assert.ok(at.every((n, i) => n > (i ? at[i - 1] : -1)), `in this order: ${at}`);
  assert.equal(linux.split('data-copy="wget').length, 2, 'one Copy button for the terminal line');
  // Task 25.1.56: what Ubuntu 24.04 needs for the browser sandbox, and no promise of a password-free install.
  assert.match(linux.slice(linux.indexOf('id="needs"')), /Browser sandbox on Ubuntu 24\.04 and newer.{0,400}run one command once\. Autark shows that command under Settings › General\./);
  assert.ok(!linux.includes('only if a system package is missing'));
  assert.equal(linux.split('id="steps"').length, 2, 'one place with the install steps');
  assert.ok(linux.includes(`href="${maker.contactUrl}">Get help with`));
  for (const html of [linux, download(rel), installSteps.linux()]) assert.ok(!html.includes('chmod'));
  // On-screen labels stay as they are under a browser's page translation.
  for (const [, tag] of installSteps.linux().matchAll(/<strong([^>]*)>[^<]* \/ /g)) assert.match(tag, /translate="no"/);
});
