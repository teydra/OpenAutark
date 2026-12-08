import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { handler, FEED_KEY, FEED_PATH, feedText } from '../worker/worker.mjs';
import map, { MAC_DMG } from '../worker/release-map.mjs';
import { validateRelease } from '../src/release-check.mjs';
import { release } from '../src/config.mjs';
import sums from '../src/data/release-sums.json' with { type: 'json' };

const rel = { ...release.fallback, sums };
const req = (path, method, headers) => new Request('https://openautark.com' + path, { method, headers });

test('all live download IDs resolve to the expected public R2 metadata with HEAD, not GET', async () => {
  for (const [id, { key, name, bytes }] of Object.entries(map)) {
    const env = {
      DOWNLOADS: {
        head: async (chosen) => {
          assert.equal(chosen, key);
          return { size: bytes, httpEtag: '"example"' };
        },
        get: () => assert.fail('HEAD must not read the file'),
      },
    };
    for (const path of ['/get/' + id, '/get/' + id + '/']) {
      const r = await worker.fetch(req(path, 'HEAD'), env);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-length'), String(bytes));
      assert.equal(r.headers.get('content-disposition'), `attachment; filename="${name}"`);
      assert.equal(r.headers.get('etag'), '"example"');
      assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.equal(r.body, null);
    }
  }
});

test('missing or wrong-size data returns 503; other URLs go to the asset handler', async () => {
  for (const head of [null, { size: 2 }]) {
    const env = { DOWNLOADS: { head: async () => head, get: () => assert.fail('unexpected get') } };
    assert.equal((await worker.fetch(req('/get/windows', 'HEAD'), env)).status, 503);
  }
  const asset = new Response('asset');
  const env = { ASSETS: { fetch: async () => asset } };
  for (const path of ['/terms/', '/not-found/', '/download/checksums/', '/get/unknown/']) {
    assert.equal(await worker.fetch(req(path, 'HEAD'), env), asset);
  }
});

test('local mock: if-range validators do not splice two different releases', async () => {
  const w = handler({ linux: { key: 'rel/t.AppImage', name: 't.AppImage', bytes: 10 } });
  const calls = [];
  const env = { DOWNLOADS: {
    head: async () => ({ size: 10, httpEtag: '"new"' }),
    get: async (...args) => { calls.push(args); return { body: 'mock' }; },
  } };
  const ranged = await w.fetch(req('/get/linux/', 'GET', { Range: 'bytes=0-4', 'If-Range': '"new"' }), env);
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-range'), 'bytes 0-4/10');
  assert.equal((await w.fetch(req('/get/linux/', 'GET', { Range: 'bytes=0-4', 'If-Range': '"old"' }), env)).status, 200);
  assert.deepEqual(calls, [['rel/t.AppImage', { range: { offset: 0, length: 5 } }], ['rel/t.AppImage']]);
});

test('every object of the release sits under its own version prefix, and the checksum file has the mapped size', () => {
  const prefix = `v${release.fallback.windows.version}/`;
  const macPrefix = `v${release.fallback.mac.version}/`; // the manual Mac DMG may be newer or older than the other platforms
  const zipPrefix = `v${release.fallback.macZip.version}/`; // the Mac ZIP and DMG may be rolled forward separately
  const androidPrefix = `v${release.fallback.android.version}/`; // Android keeps its objects of an earlier version while its APKs are unchanged (0.3.30)
  for (const [id, { key, name }] of Object.entries(map)) assert.ok(key === prefix + name || (id.startsWith('android') && key === androidPrefix + name) || (id === 'mac-zip' && key === zipPrefix + name) || (id === 'mac' && key === macPrefix + 'notarized-' + sums[name].slice(0, 16) + '.dmg') || (id === 'checksums' && key === prefix + 'SHA256SUMS-' + createHash('sha256').update(Object.entries(sums).map(([n, s]) => s + '  ' + n + '\n').join('')).digest('hex').slice(0, 16) + '-filename-v3.txt') || (id === 'checksums' && key === macPrefix + 'SHA256SUMS-notarized-' + sums[release.files.macDmg].slice(0, 16) + '-filename-v2.txt'), id);
  if (MAC_DMG) assert.equal(MAC_DMG.key, map.mac.key);
  // The SHA256SUMS.txt in R2 is one "<sha>  <name>\n" line per stored installer, in the order of release-sums.json.
  const text = Object.entries(sums).map(([name, sha]) => `${sha}  ${name}\n`).join('');
  assert.equal(map.checksums.bytes, Buffer.byteLength(text));
});

test('the checked-in release has a SHA-256 for each served installer and valid aliases', () => {
  assert.doesNotThrow(() => validateRelease(rel));
  for (const id of ['windows', 'mac', 'mac-zip', 'linux', 'android', 'android-full']) {
    const invalid = { ...sums };
    delete invalid[map[id].name];
    assert.throws(() => validateRelease({ ...rel, sums: invalid }), /SHA-256/);
  }
  assert.throws(() => validateRelease(rel, { ...map, 'android-lite': { ...map.android, key: 'older/' + map.android.name } }), /aliases differ/);
  // /get/mac serves the file config.mjs names; /get/mac-zip always the ZIP. As one file they must be the same object.
  const { macDownload, files } = release;
  assert.equal(map.mac.name, macDownload.file);
  assert.equal(map['mac-zip'].name, files.macZip);
  const other = macDownload.file === files.macZip ? files.macDmg : files.macZip;
  assert.throws(() => validateRelease(rel, { ...map, mac: { ...map.mac, key: 'v/' + other, name: other } }), /release entry: mac /);
  assert.throws(() => validateRelease(rel, { ...map, 'mac-zip': { ...map['mac-zip'], key: 'v/' + files.macDmg, name: files.macDmg } }), /release entry: mac-zip /);
  if (macDownload.file === files.macZip) assert.throws(() => validateRelease(rel, { ...map, 'mac-zip': { ...map.mac, key: 'older/' + map.mac.name } }), /aliases differ/);
});

test('the Mac DMG is stored and listed together or not at all, whatever /get/mac serves', () => {
  const { macDownload, files } = release;
  const { [files.macDmg]: _, ...without } = sums;
  const both = { ...rel }; // same order as the site data, the checksum key follows the text
  const neither = { ...rel, sums: without };
  const key = map['mac-zip'].key.replace(files.macZip, files.macDmg);
  const dmg = MAC_DMG || { key, name: files.macDmg, bytes: 5 };
  assert.doesNotThrow(() => validateRelease(both, map, dmg));
  for (const wrong of [null, { ...dmg, key: 'older/' + dmg.name }, { ...dmg, name: files.macZip }, { ...dmg, bytes: 0 }]) {
    assert.throws(() => validateRelease(both, map, wrong), /MAC_DMG/);
  }
  if (macDownload.file === files.macZip) {
    assert.doesNotThrow(() => validateRelease(neither, map, null));
    assert.throws(() => validateRelease(neither, map, dmg), /MAC_DMG/);
  } else {
    assert.throws(() => validateRelease(both, map, { ...dmg, bytes: dmg.bytes + 1 }), /not the stored MAC_DMG/);
  }
});

test('/model-priors.json serves the daily feed object only when the app would take it; else the static site answers', async () => {
  const good = JSON.stringify({ version: '2026-12-08', categories: {}, models: [{ match: 'claude-opus-5-5*', smarts: 94 }] });
  const asset = new Response('not found', { status: 404 });
  const envWith = (text) => ({
    FEEDS: { get: async (key) => { assert.equal(key, FEED_KEY); return text === null ? null : { text: async () => text, httpEtag: '"f1"' }; } },
    DOWNLOADS: { head: () => assert.fail('no download'), get: () => assert.fail('no download') },
    ASSETS: { fetch: async () => asset },
  });
  const r = await worker.fetch(req(FEED_PATH, 'GET'), envWith(good));
  assert.equal(r.status, 200);
  assert.equal(await r.text(), good);
  assert.match(r.headers.get('content-type'), /application\/json/);
  assert.equal(r.headers.get('cache-control'), 'public, max-age=3600');
  assert.equal(r.headers.get('etag'), '"f1"');
  const head = await worker.fetch(req(FEED_PATH, 'HEAD'), envWith(good));
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  for (const bad of [null, '', '{', '{"version":"latest","models":[{"match":"x"}]}', '{"version":"2026-12-08","models":[]}', '{"version":"2026-12-08","models":[{"name":"no match"}]}']) {
    assert.equal(await worker.fetch(req(FEED_PATH, 'GET'), envWith(bad)), asset, String(bad));
  }
  assert.equal(await worker.fetch(req(FEED_PATH, 'GET'), { ASSETS: { fetch: async () => asset } }), asset, 'no FEEDS binding yet: the site answers');
  assert.equal(feedText('x'.repeat(2_000_001)), undefined, 'too large');
});
