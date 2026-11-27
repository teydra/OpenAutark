// Owns: fast checks of the site's sources: base path from SITE_URL, platform order, file links on OpenAutark, the
// per-platform pages, a home page without status chips or umbrella links, the iPhone page (its app is on its way) – and one
// offline build (OFFLINE=1 into dist/) for the hosting headers.
// Never: network or a browser (scripts/qa.mjs does the browser pass). Run: node --test apps/website/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { site, release, platforms, platformKinds, downloads, legacyFileLinks, maker } = await import('../src/config.mjs');
const { BASE } = await import('../src/layout.mjs');
const { platformPages } = await import('../src/platform.mjs');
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
const ldOf = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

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
  assert.equal(release.asset(byId.android.file), 'https://github.com/teydra/OpenAutark/releases/latest/download/autark-android-lite.apk');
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
    if (p.file) assert.ok(html.includes(`href="${site.url}/get/${p.id}" data-dl="${p.id}"`), `${slug} button is the site's own /get/${p.id} address (a worker answers it with the newest file; no file name in the page)`);
    else assert.ok(!html.includes('.apk"') && html.includes(`href="${site.url}/download/android/"`), 'iPhone has no file: the way to the Android page');
    const graph = ldOf(html).flatMap((g) => g['@graph']);
    assert.equal(graph.some((n) => n['@type'] === 'HowTo' && n.step.length >= 2), Boolean(p.file), `${slug} HowTo only with a file`);
    assert.ok(graph.some((n) => n['@type'] === 'WebPage' && n.breadcrumb.itemListElement.length === 3), `${slug} breadcrumb`);
  }
});

test('home: downloads right after the hero, no status chips or board, no umbrella links', () => {
  const html = home(rel);
  const hero = html.indexOf('id="top"'); const get = html.indexOf('id="get"'); const org = html.indexOf('aria-label="Your company at work"');
  assert.ok(hero < get && get < org, 'downloads block sits between hero and the first story section');
  for (const p of platforms) assert.ok(html.includes(`download/${p.id}/`), p.id);
  assert.ok(!html.includes('pill--available') && !html.includes('id="status"') && !html.includes('· working'));
  assert.ok(!html.includes(`href="${maker.umbrellaUrl}"`) && !html.includes(`href="${maker.telecodingUrl}"`) && !html.includes(maker.umbrella));
});

test('/pair/ stays out of search, keeps the typed ID and offers the Android app with the Android page as fallback', async () => {
  const html = (await import('../src/pages/pair.mjs')).default(rel);
  assert.ok(html.includes('noindex') && html.includes('data-pair-id') && html.includes('data-pair-copy'));
  assert.ok(html.includes('data-package="com.teydralab.autark.android"') && html.includes(`data-fallback="${site.url}/download/android/"`));
});

// Owner 27.11.2026: the browser app for iPhones is gone; the iPhone gets its own app, which is on its way. Every page that
// offered the web app says so now, and none links to it or tells anyone to add it to the Home Screen.
test('iPhone page, download page, FAQ and /pair/: the iPhone app is on its way; no web app, no Home Screen', async () => {
  const iphone = platformPages(rel).find((p) => p.slug === 'download/iphone').html;
  assert.ok(iphone.includes('on its way') && iphone.includes('cannot use other iPhone apps'));
  const { faq } = await import('../src/data/faq.mjs');
  const phone = faq.find((entry) => entry.q === 'Can I use it from my phone?').a;
  assert.ok(phone.includes('iPhone app is on its way'), phone);
  const pair = (await import('../src/pages/pair.mjs')).default(rel);
  assert.ok(pair.includes('data-pair-ios') && pair.includes('on its way'));
  const access = (await import('../src/pages/access.mjs')).default(rel);
  const all = [iphone, download(rel), home(rel), pair, access, phone].join('');
  assert.ok(!/web app|Add to Home Screen|autark-theta/i.test(all), 'nothing offers the browser app');
});

test('the PC version comes from GitHub\'s releases/latest, not a newer phone-only tag at the top of the list', () => {
  // A mocked fetch drives the real build: the list starts with android-v0.3.7 (binary only), releases/latest is v0.3.4.
  const asset = (name, size) => ({ name, size, browser_download_url: `https://example.invalid/${name}` });
  const android = { tag_name: 'android-v0.3.7', name: 'Android 0.3.7', published_at: '2026-11-08T18:00:00Z', html_url: 'https://example.invalid/android-v0.3.7', body: '', assets: [asset(release.files.android, 5e6)] };
  const desktop = { tag_name: 'v0.3.4', name: '0.3.4', published_at: '2026-11-08T10:00:00Z', html_url: 'https://example.invalid/v0.3.4', body: '', assets: [asset(release.files.windows, 140e6), asset(release.files.android, 4e6)] };
  const answers = {
    [`${release.api}?per_page=30`]: [android, desktop],
    [`${release.api}/latest`]: desktop,
    [release.asset('latest-android-lite.json')]: { versionName: '0.3.7' },
  };
  const mock = `const answers = ${JSON.stringify(answers)}; globalThis.fetch = async (url) => (String(url) in answers ? new Response(JSON.stringify(answers[String(url)])) : new Response('', { status: 404 }));`;
  const env = { ...process.env }; delete env.OFFLINE;
  execFileSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, join(root, 'build.mjs')], { cwd: root, env, stdio: 'pipe' });
  const siteDir = join(root, 'dist', ...BASE.split('/').filter(Boolean));
  const facts = JSON.parse(readFileSync(join(siteDir, 'facts.json'), 'utf8'));
  assert.equal(facts.platforms.windows.version, '0.3.4');
  assert.equal(facts.platforms.windows.sizeMb, 140);
  assert.equal(facts.platforms.android.version, '0.3.7', 'the phone app keeps its own version from latest-android-lite.json');
  assert.ok(readFileSync(join(siteDir, 'llms-full.txt'), 'utf8').includes('- android-v0.3.7 (2026-11-08)'), 'the changelog still lists the Android tag');
});

test('the build: no camera, microphone or location anywhere; the old Vercel project only forwards', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' });
  const vercel = JSON.parse(readFileSync(join(root, 'dist', 'vercel.json'), 'utf8'));
  const policy = (h) => h.headers.find((x) => x.key === 'Permissions-Policy')?.value;
  assert.deepEqual(vercel.headers.filter(policy).map((h) => [h.source, policy(h)]), [['/(.*)', 'camera=(), microphone=(), geolocation=()']]);
  assert.ok(!existsSync(join(root, 'dist', ...BASE.split('/').filter(Boolean), 'app')), 'no /app/ on the site');
  if (BASE === '/') {
    // B-084: the old Vercel project `autark` (dist-app/): /autark is gone, every other path goes to the site.
    const own = JSON.parse(readFileSync(join(root, 'dist-app', 'vercel.json'), 'utf8'));
    for (const path of ['/autark', '/autark/', '/autark/faq/']) assert.equal(own.routes.find((r) => new RegExp(`^${r.src}$`).test(path))?.status, 410, path);
    assert.equal(own.routes.find((r) => new RegExp(`^${r.src}$`).test('/app/'))?.headers.Location, `${site.url}/$1`, 'the old app address goes to the site');
    assert.ok(!existsSync(join(root, 'dist-app', 'app')), 'nothing of the browser app is deployed');
  }
});

test('download overview lists every platform page', () => {
  const html = download(rel);
  for (const p of platforms) assert.ok(html.includes(`download/${p.id}/`), p.id);
  assert.ok(!html.includes('pill--available'));
});

// 18.11.2026 (a mail gateway marked mails with a link to the site as suspicious – a direct link to an installer): no address
// 24.11.2026 (owner): the platform pages' big button downloads in one click. It points at /get/<id>, an address without a file name;
// the Cloudflare worker (worker/worker.mjs) answers it with a redirect to the newest release file. The pages still name no file,
// and mails and posts keep linking to the platform page, not to /get/.
const FILE_LINK = /(?:https?:)?\/\/[^"'\s<>)]*\.(?:exe|apk|dmg|AppImage|zip|msi)|releases\/(?:latest\/)?download\/(?!SHA256SUMS\.txt)[^"'\s<>)]*/i;
test('no page links to an installer file; the buttons lead to a page here or to the release page', async () => {
  const pages = [home(rel), await download(rel), ...platformPages(rel).map((p) => p.html)];
  for (const [i, html] of pages.entries()) assert.doesNotMatch(html, FILE_LINK, `page ${i}`);
  assert.ok(home(rel).includes(`href="/download/windows/" data-dl="windows"`) || home(rel).includes('/download/windows/" data-dl="windows"'), 'the home button opens the Windows page');
  for (const d of downloads) {
    const target = d.id === 'checksums' ? release.asset(d.file) : `${site.url}/download/${d.id === 'mac-zip' ? 'mac' : d.id}/`;
    assert.doesNotMatch(target, /\.(?:exe|apk|dmg|AppImage|zip|msi)$/i, d.id);
  }
});

test('Android page: big button is Lite, small link to the full version; no page tells anyone to switch Play Protect off; Windows is described as signed', async () => {
  const pages = platformPages(rel);
  const android = pages.find((p) => p.slug === 'download/android').html;
  assert.ok(android.includes(`href="${site.url}/get/android"`) && android.includes(`href="${site.url}/get/android-full"`));
  assert.ok(android.includes('Full version with phone control'));
  assert.ok(!/Play Protect/i.test(pages.map((p) => p.html).join('')), 'Lite installs with Play Protect on (25.11.2026): no page warns about it');
  const win = pages.find((p) => p.slug === 'download/windows').html;
  assert.ok(/code-signed \(publisher: Open Source Developer Meral Anna Hees\)/.test(win));
  const all = pages.map((p) => p.html).join('') + home(rel) + download(rel);
  assert.ok(!/not code-signed|no Windows certificate|build is not signed|builds are not signed/i.test(all));
  const worker = readFileSync(join(root, 'worker/worker.mjs'), 'utf8');
  assert.ok(worker.includes("'android-lite': 'autark-android-lite.apk'") && worker.includes("android: 'autark-android-lite.apk'") && worker.includes("'android-full': 'autark-android.apk'"));
});
