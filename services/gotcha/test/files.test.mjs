// Files into the bucket, the daily SINCE data, and our first texts without their house_proof. No network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { since, sinceFiles } from '../jobs/daily.mjs';
import { firstTexts, putChanged } from '../jobs/files.mjs';

const TEXTS = resolve(import.meta.dirname, '../texts');

function bucket() {
  const files = new Map();
  return {
    files,
    put: async (key, body, { httpMetadata: m }) => { files.set(key, { key, body: String(body), etag: createHash('md5').update(body).digest('hex'), http_metadata: m }); },
    list: async ({ prefix }) => ({ objects: [...files.values()].filter((f) => f.key.startsWith(prefix)) }),
  };
}

test('only what is new or different goes up', async () => {
  const b = bucket(), one = (body, type = 'text/css') => [{ path: 'x.css', body: Buffer.from(body), type }];
  assert.equal(await putChanged(b, 'a/', one('1')), 1);
  assert.equal(await putChanged(b, 'a/', one('1')), 0);
  assert.equal(await putChanged(b, 'a/', one('2')), 1, 'same name, other content');
  assert.equal(b.files.get('a/x.css').body, '2');
  assert.equal(await putChanged(b, 'a/', one('2', 'text/plain')), 1, 'same content, other type');
});

test('since: one broken file stops all, the index goes last, and a stopped source leaves yesterday in place', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'since-')), PAGES = bucket();
  mkdirSync(join(dir, 'things'));
  writeFileSync(join(dir, 'index.json'), '{}');
  writeFileSync(join(dir, 'things/python.json'), '{broken');
  await assert.rejects(sinceFiles({ PAGES }, dir), /broken/);
  assert.equal(PAGES.files.size, 0);
  writeFileSync(join(dir, 'things/python.json'), '{}');
  writeFileSync(join(dir, 'things/run.sh'), 'no');
  assert.equal(await sinceFiles({ PAGES }, dir), 2);
  assert.deepEqual([...PAGES.files.keys()], ['since/things/python.json', 'since/index.json']);
  assert.equal(await sinceFiles({ PAGES }, dir), 0);
  await assert.rejects(since({ PAGES }, () => { throw new Error('SINCE stops, nothing was written: x'); }), /SINCE stops/);
  await assert.rejects(since({ PAGES }, () => 'wrote nothing, said nothing'), /no index\.json/);
  assert.equal(PAGES.files.size, 2);
});

test('first texts: in the order of the list, and none brings a proof that is for us only', () => {
  const read = (name) => JSON.parse(readFileSync(join(TEXTS, `${name}.json`), 'utf8'));
  const own = read('_order').map(read), list = firstTexts(TEXTS);
  assert.deepEqual(list.map((t) => t.title), own.map((t) => t.title));
  assert.ok(own.length > 40 && !JSON.stringify(own).includes('house_proof'), 'proofs do not belong into this folder');
});

test('first texts: a broken file or a wrong list stops, and the message quotes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'texts-'));
  assert.deepEqual(firstTexts(dir), []);
  writeFileSync(join(dir, '_order.json'), '["a"]');
  writeFileSync(join(dir, 'a.json'), '{"house_proof": "only ours" oops');
  assert.throws(() => firstTexts(dir), (e) => e.message === 'the text a is missing or broken');
  writeFileSync(join(dir, 'a.json'), '{"title": "A", "house_proof": "only ours"}');
  assert.deepEqual(firstTexts(dir), [{ title: 'A' }]);
  writeFileSync(join(dir, 'b.json'), '{}');
  assert.throws(() => firstTexts(dir), /does not fit the folder: b\.json/);
});
