// The separate manual Mac download: only /get/mac moves; updater feed, other platforms and the ZIP stay. Dummy data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { handler } from '../worker/worker.mjs';
import liveMap from '../worker/release-map.mjs';

const site = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'macdmg-'));
  cpSync(site, join(dir, 'site'), { recursive: true, filter: (s) => !/node_modules|[\\/]dist/.test(s) });
  return dir;
};
const req = (path, method = 'HEAD') => new Request('https://openautark.com' + path, { method });

test('dummy DMG: only /get/mac, the checksums file and the Mac facts change; everything else is byte-identical', async () => {
  const dir = copy();
  try {
    const dmg = join(dir, 'dummy.dmg');
    const bytes = Buffer.alloc(1_200_000, 7);
    writeFileSync(dmg, bytes); // dummy bytes, lives only in this temp folder
    const sha = createHash('sha256').update(bytes).digest('hex');
    // wrong expected hash: refused, map untouched
    assert.throws(() => execFileSync(process.execPath, ['scripts/set_mac_dmg.mjs', '--dmg', dmg, '--version', '0.3.38', '--date', '2026-12-10', '--expect-sha256', '0'.repeat(64)], { cwd: join(dir, 'site'), stdio: 'pipe' }), /does not match/);
    assert.equal(readFileSync(join(dir, 'site/worker/release-map.mjs'), 'utf8'), readFileSync(join(site, 'worker/release-map.mjs'), 'utf8'));
    const out = execFileSync(process.execPath, ['scripts/set_mac_dmg.mjs', '--dmg', dmg, '--version', '0.3.38', '--date', '2026-12-10', '--expect-sha256', sha, '--out', join(dir, 'out')], { cwd: join(dir, 'site'), encoding: 'utf8' });
    const r = JSON.parse(out);
    assert.match(r.key, /^v0\.3\.38\/notarized-[a-f0-9]{16}\.dmg$/);
    // the checksum file's key follows the hash of its own text, not the DMG's: a later change to any line gives a new key
    const sumsText = Object.entries(JSON.parse(readFileSync(join(dir, 'site/src/data/release-sums.json'), 'utf8'))).map(([n, s]) => s + '  ' + n + '\n').join('');
    assert.equal(r.sumsKey, `v0.3.38/SHA256SUMS-${createHash('sha256').update(sumsText).digest('hex').slice(0, 16)}-filename-v3.txt`);
    assert.notEqual(r.sumsKey, 'v0.3.28/SHA256SUMS-notarized-9dc3606520f97380-filename-v2.txt');
    const next = (await import(new URL('file:///' + join(dir, 'site/worker/release-map.mjs').replaceAll('\\', '/')).href)).default;
    for (const id of Object.keys(liveMap)) {
      if (id === 'mac' || id === 'checksums') assert.notDeepEqual(next[id], liveMap[id], id);
      else assert.deepEqual(next[id], liveMap[id], id); // windows, linux, android*, mac-zip untouched
    }
    assert.deepEqual(Object.keys(next), Object.keys(liveMap));
    // the Worker serves the new object for /get/mac only
    const seen = [];
    const env = { ASSETS: { fetch: async () => new Response('asset') }, DOWNLOADS: { head: async (k) => { seen.push(k); const e = Object.values(next).find((o) => o.key === k); return e && { size: e.bytes, httpEtag: '"x"' }; }, get: () => assert.fail('no GET') } };
    const w = handler(next);
    for (const [id, o] of Object.entries(next)) { const res = await w.fetch(req('/get/' + id), env); assert.equal(res.status, 200, id); assert.equal(res.headers.get('content-length'), String(o.bytes)); }
    assert.equal(seen[seen.indexOf(next.mac.key)], r.key);
    assert.equal(next['mac-zip'].key, liveMap['mac-zip'].key);
    // the update feed and GitHub's Latest are not a Worker route: they never reach R2
    for (const p of ['/latest-mac.yml', '/releases/latest', '/get/latest-mac.yml', '/get/feed/']) { seen.length = 0; const res = await w.fetch(req(p), env); assert.equal(await res.text(), 'asset'); assert.deepEqual(seen, []); }
    // the checked copy validates and the upload list names exactly the two new objects
    execFileSync(process.execPath, ['--input-type=module', '-e', "import { validateRelease } from './src/release-check.mjs'; import { release } from './src/config.mjs'; import sums from './src/data/release-sums.json' with { type: 'json' }; validateRelease({ ...release.fallback, sums }); if (release.fallback.mac.version !== '0.3.38' || release.fallback.windows.version !== '0.3.37' || release.fallback.macZip.version !== '0.3.37') throw new Error('versions');"], { cwd: join(dir, 'site') });
    assert.equal(readFileSync(join(dir, 'out/UPLOAD-LIST.txt'), 'utf8').trim().split('\n').length, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the script refuses a placeholder-sized file and bad input', () => {
  const dir = copy();
  try {
    const tiny = join(dir, 'tiny.dmg'); writeFileSync(tiny, 'placeholder');
    assert.throws(() => execFileSync(process.execPath, ['scripts/set_mac_dmg.mjs', '--dmg', tiny, '--version', '0.3.38', '--date', '2026-12-10'], { cwd: join(dir, 'site'), stdio: 'pipe' }), /placeholder/);
    assert.throws(() => execFileSync(process.execPath, ['scripts/set_mac_dmg.mjs', '--dmg', tiny, '--version', 'x', '--date', '2026-12-05'], { cwd: join(dir, 'site'), stdio: 'pipe' }));
    assert.equal(readFileSync(join(dir, 'site/worker/release-map.mjs'), 'utf8'), readFileSync(join(site, 'worker/release-map.mjs'), 'utf8'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
