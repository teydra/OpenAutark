// The download links: where /get/<id> leads, what the build writes for it, and the check before and after a deploy. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import map from '../worker/release-map.mjs';
import pinned from '../worker/pinned-map.mjs';
import { downloads } from '../src/config.mjs';
import { BASE } from '../src/layout.mjs';
import { fileRoutes, githubFile, redirectsFile, headersFile, releaseTag, SUMS_PATH, sumsText } from '../src/file-links.mjs';
import { checkLive, checkReleases } from '../scripts/check_downloads.mjs';
import sums from '../src/data/release-sums.json' with { type: 'json' };
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = Object.entries(map).filter(([id]) => id !== 'checksums');

test('every download id leads to its reviewed file in its own GitHub release, never to "latest"', () => {
  const to = Object.fromEntries(fileRoutes().map((route) => [route.from, route.to]));
  for (const [id, { key, name }] of files) {
    assert.equal(to[`/get/${id}`], `https://github.com/teydra/OpenAutark/releases/download/${key.split('/')[0]}/${name}`, id);
  }
  assert.equal(to['/get/checksums'], '/download/SHA256SUMS.txt');
  assert.equal(to['/download/checksums'], '/download/SHA256SUMS.txt');
  for (const { id, path } of downloads) assert.ok(to[`/${path}`], `${id} has a target`);
  assert.throws(() => releaseTag({ key: 'latest/autark.exe' }), /No release version/);
  const { windows, ...without } = map;
  assert.throws(() => fileRoutes(without), /download windows/);
});

test('the build writes the links with and without a slash as 302, the checksums as a file to save, and both only once', () => {
  execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' });
  const lines = readFileSync(join(root, 'dist/_redirects'), 'utf8').trim().split('\n').map((line) => line.split(' '));
  assert.equal(lines.length, fileRoutes().length * 2);
  assert.equal(new Set(lines.map(([from]) => from)).size, lines.length, 'no source twice');
  for (const [, , code] of lines) assert.equal(code, '302');
  assert.ok(lines.some(([from, to]) => from === `${BASE}get/windows/` && to === githubFile(map.windows)));
  assert.equal(readFileSync(join(root, 'dist', ...BASE.split('/').filter(Boolean), SUMS_PATH), 'utf8'), sumsText(sums));
  assert.equal(readFileSync(join(root, 'dist/_headers'), 'utf8'), headersFile(BASE));
  assert.match(headersFile('/'), /^\/download\/SHA256SUMS\.txt\n {2}Content-Disposition: attachment; filename="SHA256SUMS\.txt"\n/);
  assert.match(redirectsFile(undefined, '/autark/'), /^\/autark\/get\/windows https:\/\/github\.com\//);
});

test('the Worker is called for the pinned Store links and the rating feed, for no download link', () => {
  const text = readFileSync(join(root, 'worker/wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const first = JSON.parse(text).assets.run_worker_first.map((glob) => new RegExp('^' + glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*') + '$'));
  const called = (path) => first.some((glob) => glob.test(path));
  for (const { from } of fileRoutes()) for (const path of [from, `${from}/`]) assert.equal(called(path), false, path);
  for (const [id, versions] of Object.entries(pinned)) for (const version of Object.keys(versions)) assert.equal(called(`/get/${id}/v${version}`), true, `${id} ${version}`);
  assert.equal(called('/model-priors.json'), true);
});

// GitHub as the check sees it: every file of the map, public and as reviewed.
const releases = (change = (assets) => assets) => async (url) => {
  const tag = url.split('/tags/')[1];
  const own = files.filter(([, entry]) => releaseTag(entry) === tag).map(([, { name, bytes }]) => ({ name, size: bytes, state: 'uploaded', digest: `sha256:${sums[name]}` }));
  return Response.json({ draft: false, assets: change(own) });
};

test('the check before a deploy names a release that is not public and a file that is missing, short or another one', async () => {
  assert.deepEqual(await checkReleases({ sums, fetch: releases() }), []);
  const win = map.windows.name;
  const asked = async (change) => (await checkReleases({ sums, fetch: releases(change) })).filter((line) => line.startsWith('windows:'));
  assert.match((await asked((assets) => assets.filter((a) => a.name !== win)))[0], /is not in the release/);
  assert.match((await asked((assets) => assets.map((a) => (a.name === win ? { ...a, state: 'starter' } : a))))[0], /is not in the release/);
  assert.match((await asked((assets) => assets.map((a) => (a.name === win ? { ...a, size: 5 } : a))))[0], /has 5 bytes on GitHub/);
  assert.match((await asked((assets) => assets.map((a) => (a.name === win ? { ...a, digest: 'sha256:' + '0'.repeat(64) } : a))))[0], /another SHA-256/);
  assert.match((await asked((assets) => assets.map((a) => (a.name === win ? { ...a, digest: null } : a))))[0], /none given/);
  const draft = await checkReleases({ sums, fetch: async () => new Response('', { status: 404 }) });
  assert.ok(draft.length > 0 && draft.every((line) => /shows no public release \(HTTP 404\)/.test(line)));
});

const FOREVER = 'public, max-age=31536000, immutable';
const github = ({ bytes, name }) => new Response(null, { headers: { 'content-length': String(bytes), 'content-disposition': `attachment; filename=${name}` } });
// The site and GitHub as a visitor's HEAD sees them; `answer` replaces single addresses.
const live = (answer = {}) => async (url, { method = 'GET' } = {}) => {
  if (answer[url]) return answer[url]();
  const path = url.replace('https://site.test', '');
  const route = fileRoutes().find(({ from }) => path === from || path === `${from}/`);
  if (route) return new Response(null, { status: 302, headers: { location: route.to } });
  if (path === `/${SUMS_PATH}`) return new Response(sumsText(sums));
  assert.equal(method, 'HEAD', `${url}: an installer is never read`);
  const file = files.find(([, entry]) => githubFile(entry) === url)?.[1];
  if (file) return github(file);
  const [, id, version] = /^\/get\/([a-z-]+)\/v(.+)$/.exec(path) || [];
  if (id) return new Response(null, { headers: { 'content-length': String(pinned[id][version].bytes), 'cache-control': FOREVER } });
  return new Response(null, { status: path === '/model-priors.json' ? 200 : 404 });
};

test('the check after a deploy names a link that still serves the file, leads elsewhere or lost its slash form, and a Store link that redirects', async () => {
  const check = (answer) => checkLive({ base: 'https://site.test', sums, fetch: live(answer) });
  assert.deepEqual(await check(), []);
  const [version] = Object.keys(pinned.windows);
  const store = ({ status = 200, bytes = pinned.windows[version].bytes, cache = FOREVER }) => new Response(null, { status, headers: { 'content-length': String(bytes), 'cache-control': cache } });
  for (const [url, response, said] of [
    ['https://site.test/get/windows', () => new Response(null, { status: 200 }), /^\/get\/windows: HTTP 200/],
    ['https://site.test/get/linux', () => new Response(null, { status: 301, headers: { location: githubFile(map.linux) } }), /^\/get\/linux: HTTP 301 to .*, not 302/],
    ['https://site.test/get/mac/', () => new Response(null, { status: 302, headers: { location: 'https://site.test/download/mac/' } }), /^\/get\/mac\/: HTTP 302 to https:\/\/site\.test\/download\/mac\//],
    [githubFile(map['mac-zip']), () => new Response(null, { status: 404 }), /^mac-zip: GitHub answers HTTP 404/],
    [githubFile(map['mac-zip']), () => github({ ...map['mac-zip'], bytes: 5 }), /^mac-zip: GitHub answers HTTP 200, 5 bytes/],
    [githubFile(map['mac-zip']), () => github({ ...map['mac-zip'], name: 'other.zip' }), /^mac-zip: .* file name other\.zip/],
    [`https://site.test/${SUMS_PATH}`, () => new Response('old'), /not the text of release-sums\.json/],
    [`https://site.test/get/windows/v${version}`, () => new Response(null, { status: 302, headers: { location: 'https://github.com/' } }), /^\/get\/windows\/v[\d.]+: HTTP 302/],
    [`https://site.test/get/windows/v${version}`, () => store({ status: 206 }), /^\/get\/windows\/v[\d.]+: HTTP 206/],
    [`https://site.test/get/windows/v${version}`, () => store({ bytes: 5 }), /^\/get\/windows\/v[\d.]+: HTTP 200, 5 bytes/],
    [`https://site.test/get/windows/v${version}`, () => store({ cache: 'no-store' }), /^\/get\/windows\/v[\d.]+: HTTP 200/],
    ['https://site.test/model-priors.json', () => new Response(null, { status: 404 }), /^\/model-priors\.json: HTTP 404/],
  ]) {
    const wrong = await check({ [url]: response });
    assert.equal(wrong.length, 1, url);
    assert.match(wrong[0], said);
  }
});
