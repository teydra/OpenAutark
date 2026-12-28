// A note that waits to go on with its links while it is saved anew or removed: its present version goes, whole and behind its
// cards, even when a crash kept that version's line out of the feed.
// Owns: these assertions on two test PCs and their temporary data trees. The ordinary way of a note's links: sync-output-links.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { memoryLinks } from '../../../src/runtime/devices/sync/kinds/files.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { whoOf, type Ask } from '../../../src/runtime/devices/sync/serve.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { outputName } from '../../../src/runtime/files/tool-outputs.ts';
import { noteBlobs } from '../../../src/runtime/knowledge/memory-blobs.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { withFolders, withSettings } from './sync-kinds-rig.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

const REL = 'memory/note.md';
const KEY = 'data:' + REL;

/** Two linked PCs; the first holds a note with three links, and an answer has room for two cards. */
async function waiting(t: TestContext) {
  const net = new Net();
  const [a, b] = ['dev_a', 'dev_b'].map((id) => {
    const pc = makePc(net, id, { pageSize: 2 });
    const { data, done } = withFolders(pc);
    withSettings(pc, { profile: { name: id } });
    const { db, clock, services: s } = pc.h;
    const files = new Blobs({ db, clock, log: s.log, blobs: s.paths.blobs });
    Object.assign(s, { files });
    pc.restart();
    t.after(() => { pc.detach(); done(); });
    return Object.assign(pc, { data, files });
  });
  link(a, b);
  await settle();
  const outputs = async (name: string) => {
    const ids: string[] = [];
    for (let n = 0; n < 3; n++) ids.push((await a.files.putOutput(Buffer.from(`${name} ${n}`), outputName('shell.exec'))).id);
    return ids;
  };
  const file = path.join(a.data, ...REL.split('/'));
  const textOf = (ids: string[]) => ids.map((id) => '/files/' + id).join('\n');
  const old = await outputs('old');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, textOf(old));
  a.restart();
  await a.sync.core.looked;
  await settle();
  const who = whoOf(a.sync.core.peer(b.id)!, b.sync.core.peer(a.id)!), epoch = a.sync.core.feed.epoch();
  const serve = (ask: Ask) => a.sync.core.serve({ who, epoch, ...ask }, b.id);
  const line = a.sync.core.feed.get('file', KEY)!;
  const first = await serve({ after: line.seq - 1 });
  assert.deepEqual(first.rows.filter((row) => row.k === 'files' || row.id === KEY).map((row) => row.id), old.slice(0, 2));
  assert.deepEqual(first.skipped?.map(([kind, value]) => [kind, value.replace(/[a-f0-9]{64}/, 'sha')]), [['memory-links', '2:sha:' + KEY]]);
  /** What the scanner writes when it sees the file; the app then ends before it tells the feed. */
  const seen = (entry: { sha: string; size: number; mtime: number; ctime?: number }) => {
    new KvRepo(a.h.db).set('sync.files', REL, entry, a.h.clock.now());
    assert.equal(a.sync.core.feed.get('file', KEY)!.seq, line.seq, 'the feed heard nothing');
  };
  const save = (text: string) => {
    writeFileSync(file, text);
    const { size, mtimeMs: mtime, ctimeMs: ctime } = statSync(file);
    const sha = createHash('sha256').update(text).digest('hex');
    seen({ sha, size, mtime, ctime });
    return sha;
  };
  return { a, file, first, old, outputs, save, seen, serve, textOf };
}

test('a full answer spent reading a changed note defers the next note too', async (t) => {
  const { a, file, save, serve } = await waiting(t);
  save('x'.repeat(1_000_000));
  writeFileSync(file, 'y'.repeat(1_000_000));
  const rel = 'memory/second.md';
  const second = 'data:' + rel;
  const sha = createHash('sha256').update('second').digest('hex');
  writeFileSync(path.join(a.data, rel), 'second');
  new KvRepo(a.h.db).set('sync.files', rel, { sha, size: 6, mtime: 1 }, a.h.clock.now());
  const feed = a.sync.core.feed;
  feed.put('file', second, { l: feed.clock(), at: a.h.clock.now(), by: a.id, h: sha });
  const reply = await serve({ after: feed.latest(), retry: [['file', KEY], ['file', second]] });
  assert.equal(reply.rows.some((row) => row.id === second), false);
  assert.ok(reply.skipped?.some(([kind, key]) => kind === 'memory-links' && key.endsWith(':' + second)));
  const next = await serve({ after: feed.latest(), retry: [['file', second]] });
  assert.ok(next.rows.some((row) => row.id === second));
});

test('a waiting note saved anew goes on with that version from its first link, though the feed never got its line', async (t) => {
  const { first, old, outputs, save, serve, textOf } = await waiting(t);
  const fresh = await outputs('new');
  const sha = save(textOf(fresh));
  const rows: Wire[] = [];
  let page = first;
  for (let round = 0; page.skipped; round++) {
    assert.ok(round < 5, 'it ends');
    page = await serve({ after: page.next, retry: page.skipped });
    rows.push(...page.rows);
  }
  assert.deepEqual(rows.filter((row) => row.k === 'files' || row.id === KEY).map((row) => row.id), [...fresh, KEY], 'each card once, and the note behind them');
  assert.equal(rows.find((row) => row.id === KEY)!.s!.sha, sha);
  assert.ok(!rows.some((row) => row.id === old[2]), 'what only the old version named stays here');
});

test('a waiting note that was removed is asked for no more', async (t) => {
  const { file, first, seen, serve } = await waiting(t);
  rmSync(file);
  seen({ sha: '', size: 0, mtime: 0 });
  const page = await serve({ after: first.next, retry: first.skipped });
  assert.ok(!page.rows.some((row) => row.k === 'files' || row.id === KEY));
  assert.equal(page.skipped, undefined);
});

test('the links of another version than the one going out are never said to be none', async (t) => {
  const { a, old, save, seen } = await waiting(t);
  const s = a.h.services;
  const before = new KvRepo(a.h.db).get<{ sha: string }>('sync.files', REL)!.sha;
  assert.deepEqual((await memoryLinks(s, KEY, before)).ids, old);
  const short = save('no link');
  assert.deepEqual(await memoryLinks(s, KEY, short), { ids: [], read: 0 }, 'too short to hold one');
  await assert.rejects(memoryLinks(s, KEY, before), { code: 'unavailable' });
  seen({ sha: '', size: 0, mtime: 0 });
  await assert.rejects(memoryLinks(s, KEY, short), { code: 'unavailable' });
  await assert.rejects(memoryLinks(s, 'data:memory/never-listed.md', short), { code: 'unavailable' });
});

test('before the look through the files, an old index lends no cards to a changed note, and what was read for nothing counts', async (t) => {
  const { a, file, old, save, seen, textOf } = await waiting(t);
  const s = a.h.services, text = textOf(old), read = Buffer.byteLength(text);
  const sha = save(text);
  noteBlobs(a.h.db, 'note.md', text, a.h.clock.now());
  assert.deepEqual(await memoryLinks(s, KEY, sha), { ids: old, read: 0 }, 'the file the scanner saw: the index is enough');
  const { size, mtimeMs: mtime } = statSync(file);
  seen({ sha, size, mtime }); // as older versions wrote it, without a ctime
  assert.deepEqual(await memoryLinks(s, KEY, sha), { ids: old, read }, 'the same text is still found, in the note itself');
  writeFileSync(file, 'x'.repeat(read));
  seen({ sha, size, mtime: statSync(file).mtimeMs });
  await assert.rejects(memoryLinks(s, KEY, sha), { code: 'unavailable', details: { read } });
  writeFileSync(file, 'x'.repeat(read + 1));
  await assert.rejects(memoryLinks(s, KEY, sha), (error: { code?: string; details?: unknown }) => error.code === 'unavailable' && !error.details, 'another size: nothing is read');
});
