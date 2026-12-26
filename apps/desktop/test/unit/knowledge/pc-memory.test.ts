import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { forgetPersonNote, isPersonNote, keepPersonNote, pcMemoryDir, syncPersonMemory } from '../../../src/runtime/knowledge/pc-memory.ts';

function put(root: string, rel: string, text: string, at?: number): void {
  const file = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (at) utimesSync(file, at / 1000, at / 1000);
}
const read = (root: string, rel: string) => readFileSync(path.join(root, ...rel.split('/')), 'utf8');

test('pc-memory: only notes about people and the person\'s own words', () => {
  assert.equal(isPersonNote('people/mother.md'), true);
  assert.equal(isPersonNote('references/stanislaus/podcast.md'), true);
  assert.equal(isPersonNote('company/prices.md'), false);
  assert.equal(isPersonNote('people/.hidden.md'), false);
  assert.equal(isPersonNote('people/../company/x.md'), false);
  assert.equal(isPersonNote('people/photo.png'), false);
  assert.equal(pcMemoryDir({ dataDir: 'F', companies: undefined }), undefined);
  assert.equal(pcMemoryDir({ companies: { first: 'F', dir: path.join('X', 'Companies') } } as never), path.join('X', 'Companies', 'person-memory'));
});

test('pc-memory: a deleted company\'s person notes come into a new company once, newer wins, forget removes the copy', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'pc-memory-'));
  try {
    const pc = path.join(base, 'person-memory');
    const old = path.join(base, 'old', 'memory');
    put(old, 'people/mother.md', 'Her name is Anna.');
    put(old, 'company/old-prices.md', 'company only');
    assert.deepEqual(syncPersonMemory(old, pc), { brought: 0, kept: 1 });
    assert.equal(existsSync(path.join(pc, 'company')), false);
    rmSync(path.join(base, 'old'), { recursive: true, force: true }); // the company is deleted

    const fresh = path.join(base, 'new', 'memory');
    put(fresh, 'references/s/clip.md', 'Clip rights: ok.');
    assert.deepEqual(syncPersonMemory(fresh, pc), { brought: 1, kept: 1 });
    assert.equal(read(fresh, 'people/mother.md'), 'Her name is Anna.');

    forgetPersonNote(pc, 'people/mother.md'); // forgotten in the new company: no second bring-in
    rmSync(path.join(fresh, 'people', 'mother.md'));
    assert.deepEqual(syncPersonMemory(fresh, pc), { brought: 0, kept: 0 });
    assert.equal(existsSync(path.join(fresh, 'people', 'mother.md')), false);

    put(fresh, 'references/s/clip.md', 'Clip rights: only with credit.', Date.now() + 60_000);
    keepPersonNote(fresh, pc, 'references/s/clip.md');
    assert.equal(read(pc, 'references/s/clip.md'), 'Clip rights: only with credit.');
    keepPersonNote(fresh, pc, 'company/x.md');
    assert.equal(existsSync(path.join(pc, 'company')), false);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
