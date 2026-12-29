// Owns: the phone page /download/android/ in both states of stores.play (empty: the direct download is the main button;
// set: Google Play is), the dialog words from one place, and which browser gets the "Open in Chrome" button.
// Never: a network, a real browser or a click on a download. Run: node --test apps/website/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { site, release, stores, maker } = await import('../src/config.mjs');
const { platformPages } = await import('../src/platform.mjs');
const { androidDialogs } = await import('../src/data/install.mjs');
const download = (await import('../src/pages/download.mjs')).default;
const worker = (await import('../worker/release-map.mjs')).default;
const rel = { ...structuredClone(release.fallback), history: [] };
const PLAY = 'https://play.google.com/store/apps/details?id=com.teydralab.autark.android';
const js = readFileSync(join(root, 'src/assets/site.js'), 'utf8');

function pages(play) {
  const before = stores.play;
  stores.play = play;
  try { return { android: platformPages(rel).find((p) => p.slug === 'download/android').html, all: [...platformPages(rel).map((p) => p.html), download(rel)].join('\n') }; } finally { stores.play = before; }
}
const mainOf = (html) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const inOrder = (html, parts) => parts.reduce((from, part) => {
  const at = html.indexOf(part, from);
  assert.ok(at >= 0, `"${part}" is missing or stands too early`);
  return at + part.length;
}, 0);
const mainButtons = (html) => [...html.matchAll(/<a class="btn btn--ink [^"]*\bbtn--lg\b[^"]*"[^>]*>/g)].map((m) => m[0]);

test('not in Google Play: no Play address or badge anywhere, the direct download is the one main button', () => {
  const { android, all } = pages('');
  assert.doesNotMatch(all, /play\.google\.com|Get it on Google Play|data-play/);
  assert.equal(mainButtons(mainOf(android)).length, 1);
  assert.ok(mainButtons(mainOf(android))[0].includes(`href="${site.url}/get/android" data-dl="android"`));
  inOrder(mainOf(android), ['data-open-chrome hidden', '/get/android"', 'class="small android-id"', 'What happens next', '<ol>', 'My ID', 'id="full"', '/get/android-full"']);
});

test('in Google Play: its button comes first and is the main one, the direct download the second', () => {
  const { android } = pages(PLAY);
  const main = mainOf(android);
  assert.equal(mainButtons(main).length, 1);
  assert.ok(mainButtons(main)[0].includes(`href="${PLAY}"`));
  assert.ok(main.includes('You need Autark on a computer.') && main.includes('If you downloaded Lite from this website'));
  assert.ok(main.includes('Use the Google Play button above instead.'));
  assert.doesNotMatch(main, /switch it off|from inside the app/i);
  inOrder(main, [`href="${PLAY}"`, '/get/android"', 'class="small android-id"', 'What happens next', 'In Google Play', 'My ID', '<details', androidDialogs.keep[0], 'id="full"', '/get/android-full"']);
});

test('a Samsung phone that blocks the app: whose choice it is, off, install, on again; with Google Play that way comes first', () => {
  const steps = ['The choice is yours.', 'Switch Auto Blocker off.', 'Settings › Security and privacy › Auto Blocker', `Install ${release.app.name}.`, 'Switch Auto Blocker on again.', 'Only an update'];
  const today = mainOf(pages('').android);
  inOrder(today, ['Unbekannte App gesperrt', 'That is Samsung’s', ...steps, '</details>', 'id="full"', 'the Samsung steps above']);
  inOrder(mainOf(pages(PLAY).android), ['<details', 'Use the Google Play button above instead.', 'If you still want the direct download', ...steps, '</details>', 'id="full"', 'the Samsung steps above']);
  // The page's HowTo data for search engines keeps the main steps only.
  const howTo = JSON.parse(pages('').android.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.doesNotMatch(JSON.stringify(howTo), /Auto Blocker/);
});

test('today the app is not in Google Play, and no page of the site says it is', () => {
  if (stores.play) { assert.equal(stores.play, PLAY); return; }
  assert.doesNotMatch(platformPages(rel).map((p) => p.html).join('') + download(rel), /play\.google\.com/);
});

test('both files name version, size and developer from the release facts', () => {
  const { android } = pages('');
  for (const [id, v] of [['android', rel.android], ['android-full', rel.androidFull]]) {
    assert.ok(v.version && worker[id].key.startsWith(`v${v.version}/`), `${id}: the version on the page is the one the button serves`);
    assert.equal(v.sizeMb, Math.round(worker[id].bytes / 1e6), `${id}: the size on the page is the size of the file`);
  }
  const other = { ...rel, android: { ...rel.android, version: '9.8.7', sizeMb: 41 }, androidFull: { ...rel.androidFull, version: '9.8.6', sizeMb: 42 } };
  const html = platformPages(other).find((p) => p.slug === 'download/android').html;
  inOrder(mainOf(html), [`version 9.8.7 · about 41 MB · made by ${maker.company}`, 'id="full"', `version 9.8.6 · about 42 MB · made by ${maker.company}`]);
  assert.ok(android.includes(`version ${rel.android.version}`));
});

test('the words of the phone’s dialogs come from androidDialogs, in the order a person meets them', () => {
  const main = mainOf(pages('').android);
  const steps = main.slice(main.indexOf('id="steps"'));
  inOrder(steps, ['keep', 'open', 'settings', 'allow', 'install', 'scan'].map((w) => `>${androidDialogs[w][0]}`));
  assert.ok(steps.includes('If Chrome asks') && !steps.includes('Chrome warns about every app'));
  inOrder(steps, ['Connect with My ID', 'On the computer, enter the two digits shown on the phone', 'On your other devices', 'Add to this device', 'Enter ID', 'My ID', 'Connect', 'Company ID']);
  assert.doesNotMatch(steps, /Connect to my other device/);
  const was = androidDialogs.keep;
  androidDialogs.keep = ['Keep this file', 'Behalten'];
  try { assert.ok(!pages('').android.includes(was[0]) && pages('').android.includes('Keep this file')); } finally { androidDialogs.keep = was; }
});

test('Open in Chrome: hidden without script, only on Android, never in Chrome itself', () => {
  const source = /const androidBrowser = (\(agent\) => \{[\s\S]*?\n {2}\});/.exec(js)?.[1];
  assert.ok(source, 'site.js decides in androidBrowser');
  const androidBrowser = new Function(`return ${source}`)();
  const phone = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
  const cases = {
    [`${phone} Chrome/142.0.0.0 Mobile Safari/537.36`]: 'chrome',
    [`${phone} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`]: 'browser',
    'Mozilla/5.0 (Android 15; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0': 'browser',
    [`${phone} Chrome/142.0.0.0 Mobile Safari/537.36 EdgA/142.0.0.0`]: 'browser',
    [`${phone} Chrome/141.0.0.0 Mobile Safari/537.36 OPR/92.0.0.0`]: 'browser',
    'Mozilla/5.0 (Linux; Android 15; SM-S918B Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36': 'app',
    'Mozilla/5.0 (Linux; Android 15; SM-S918B Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36 Instagram 400.0.0.0 Android': 'app',
    'Mozilla/5.0 (Linux; Android 15; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36 [LinkedInApp]/4.1': 'app',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36': '',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1': '',
  };
  for (const [ua, want] of Object.entries(cases)) assert.equal(androidBrowser(ua), want, ua);
  assert.match(pages('').android, /data-open-chrome hidden/);
  assert.ok(js.includes('#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url='));
});

test('a download never starts by itself inside another app or beside Google Play; a computer shows the way to the phone', () => {
  assert.ok(js.includes(`inBrowser !== 'app' && !$('[data-play]') && $('a[data-dl="android"]')`));
  assert.match(pages('').android, /data-pc-hint hidden/);
  assert.ok(js.includes(`if (os !== 'android' && os !== 'iphone') $$('[data-pc-hint]')`));
});
