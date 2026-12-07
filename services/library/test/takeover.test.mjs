// takeover.mjs's writing part on a temp checkout (DESIGN-2 04.12.2026 section 4): rows as the old D1 answers them become
// shared entries (owner d1:<16 hex>) with their ratings (raters d1:<16 hex>); an id the index holds, a text with a key, an
// odd file name are left out; a second run changes nothing. (Reading D1 through wrangler is the owner's one run.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { takeOver } from '../takeover.mjs';
import { readShared, readSignals } from '../index-store.mjs';

const roots = [];
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

test('D1 rows become shared entries with their ratings; held ids, keys and odd files stay out; a second run changes nothing', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'takeover-test-'));
  roots.push(dir);
  mkdirSync(path.join(dir, 'state'));
  writeFileSync(path.join(dir, 'state/repos.json'), JSON.stringify({ repos: { 'acme/skills': { tier: 'curated', state: 'ok', entries: [{ id: 'pdf', path: 'pdf', hash: 'f'.repeat(64) }] } } }));
  const owner = 'a1'.repeat(32);
  const entries = [
    { id: 'my-skill', kind: 'skill', name: 'my-skill', description: 'Does a thing​ well.', body: 'I do the thing, then I say what I did.', files: JSON.stringify({ 'scripts/run.py': 'print(1)', '../escape.md': 'x', 'notes.md': 'n' }), owner, updated: 1_700_000_000_000 },
    { id: 'pdf', kind: 'skill', name: 'pdf', description: 'Held by a crawled entry.', body: 'A body that is long enough.', files: '{}', owner, updated: 1 },
    { id: 'leaky', kind: 'note', name: 'leaky', description: 'Holds a key.', body: `token xoxb-${'1'.repeat(20)} in here`, files: '{}', owner, updated: 1 },
  ];
  const ratings = [
    { entry: 'my-skill', voter: 'b2'.repeat(32), stars: 4, note: 'Good.', at: 1_700_000_100_000 },
    { entry: 'my-skill', voter: 'c3'.repeat(32), stars: 7, note: '', at: 1 },
    { entry: 'pdf', voter: 'b2'.repeat(32), stars: 5, note: '', at: 1 },
  ];
  const report = takeOver(dir, entries, ratings);
  assert.deepEqual([report.written, report.known, report.ratings, report.skipped.length], [1, 0, 1, 2]);
  assert.match(report.skipped.join('\n'), /pdf: the index holds that id already/);
  assert.match(report.skipped.join('\n'), /leaky: holds something like a Slack token/);
  const [entry] = readShared(dir);
  assert.deepEqual([entry.id, entry.owner, entry.description, entry.files, entry.flags, entry.updated], ['my-skill', `d1:${'a1'.repeat(8)}`, 'Does a thing well.', ['notes.md', 'scripts/run.py'], 'invisible scripts', 1_700_000_000_000]);
  assert.equal(existsSync(path.join(dir, 'shared/escape.md')), false);
  assert.deepEqual(readSignals(dir).ratings, { 'my-skill': { [`d1:${'b2'.repeat(8)}`]: { stars: 4, note: 'Good.', ts: 1_700_000_100_000 } } });
  const again = takeOver(dir, entries, ratings);
  assert.deepEqual([again.written, again.known, again.ratings], [0, 1, 0]);
});
