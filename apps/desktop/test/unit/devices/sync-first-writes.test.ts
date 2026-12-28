// A file first read during the watcher's debounce. The notice can land during a hash, after it,
// or even after the whole scan and another PC's deferred changes.
// Owns: first writes and their clocks. Never: real watchers or connections.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { rmSync, utimesSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { readPiece } from '../../../src/runtime/devices/files/index.ts';
import type { WatcherTap } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { Net, OWNER } from './sync-net.ts';
import { early, filesPc, FIRST, interrupt, LAST, MIDDLE } from './sync-first-look-rig.ts';

const id = 'data:' + MIDDLE;
test('a save named before the first hash survives closing before the watcher pass', async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  b.save(MIDDLE, 'old');
  b.save(LAST, 'untouched');
  await interrupt(b, 'prompts/', () => {
    b.save(MIDDLE, 'new');
    say('prompts', ['x.md'], false);
  });
  assert.equal(b.version(MIDDLE), undefined);
  b.pc.sync.core.feed.put('file', 'data:memory/other.md', { l: 100, at: b.pc.h.clock.now(), by: b.pc.id, gone: true });
  await b.start();
  const version = b.version(MIDDLE)!;
  assert.ok(version > 0 && version < 100, 'the save retains its own clock');
  assert.equal(b.version(LAST), 0);
  await b.start();
  assert.equal(b.version(MIDDLE), version);
});

test('a folder rename still dates its files after a restart, even after a later folder change', async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  b.save(MIDDLE, 'untouched');
  b.save('outside/nested/x.md', 'moved');
  const at = Date.now() + 60_000;
  b.pc.h.clock.advance(at - b.pc.h.clock.now());
  await interrupt(b, 'prompts/', () => {
    fs.renameSync(b.fileIn('outside'), b.fileIn('prompts/in'));
    say('prompts', ['in'], true);
    b.pc.h.clock.advance(500);
    say('prompts', ['in'], false);
  });
  await b.start();
  const line = b.pc.sync.core.feed.get('file', 'data:prompts/in/nested/x.md')!;
  assert.ok(line.l > 0);
  assert.equal(line.at, at);
  assert.equal(b.version(MIDDLE), 0);
});

for (const restart of [true, false]) test('a late rename of a folder protects the files it moved' + (restart ? ' across restart' : ''), async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  b.save(MIDDLE, 'untouched');
  b.save('outside/nested/x.md', 'moved');
  const moved = 'prompts/in/nested/x.md';
  const at = Date.now() + 60_000;
  b.pc.h.clock.advance(at - b.pc.h.clock.now());
  b.restart();
  await b.pc.sync.core.ready;
  fs.renameSync(b.fileIn('outside'), b.fileIn('prompts/in'));
  await b.pc.sync.core.looked;
  assert.equal(b.version(moved), 0);
  say('prompts', ['in'], true);
  if (restart) await b.start();
  const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
  const key = 'data:' + moved;
  const s = { size: 5, sha: createHash('sha256').update('moved').digest('hex') };
  assert.deepEqual(await b.pc.sync.core.apply([{ k: 'file', id: key, s, l: 1, by: peer.id, at: at - 20 }], peer, false), []);
  assert.deepEqual(await b.pc.sync.core.apply([{ k: 'file', id: key, s: null, l: 1, by: peer.id, at: at - 10 }], peer, false), []);
  assert.equal(b.text(moved), 'moved');
  const line = b.pc.sync.core.feed.get('file', key)!;
  assert.ok(line.l > 0 && !line.gone);
  assert.equal(line.at, at);
  assert.equal(b.version(MIDDLE), 0);
});

test('a restart uses the exchanges before the save, not those before its later notice', async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  const at = (Math.floor(Date.now() / 1000) + 60) * 1000;
  b.pc.h.clock.advance(at - 1000 - b.pc.h.clock.now());
  b.save(MIDDLE, 'old');
  await interrupt(b, 'prompts/', () => {
    b.save(MIDDLE, 'new');
    utimesSync(b.fileIn(MIDDLE), at / 1000, at / 1000);
    b.pc.h.clock.advance(1200);
    const files = b.pc.sync.core['looks'].fileClock!;
    files.saw(at - 100, 101);
    files.saw(at + 100, 201);
    say('prompts', ['x.md'], false);
  });
  await b.start();
  const line = b.pc.sync.core.feed.get('file', id)!;
  assert.deepEqual([line.l, line.at], [101, at]);
});

test('a first named write is not lost when the watcher pass fails once before the full scan', async (t) => {
  const b = filesPc(t, new Net(), 'dev_b', early(t));
  b.save(FIRST, 'new');
  const db = b.pc.h.db;
  const run = db.run;
  let failed = false;
  db.run = (sql, params) => {
    if (!failed && Array.isArray(params) && params[0] === 'file' && params[1] === `data:${FIRST}`) {
      failed = true;
      throw new Error('disk full');
    }
    return run.call(db, sql, params);
  };
  try { await b.start(); } finally { db.run = run; }
  assert.ok(failed);
  assert.ok(b.version(FIRST)! > 0);
});

test('a save between the stat and stream open gets its own date and can still be confirmed', async (t) => {
  const at = (Math.floor(Date.now() / 1000) + 60) * 1000;
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  b.pc.h.clock.advance(at - 1000 - b.pc.h.clock.now());
  b.save(MIDDLE, 'old');
  const read = fs.createReadStream;
  let saved = false;
  t.mock.method(fs, 'createReadStream', (...args: Parameters<typeof read>) => {
    if (args[0] === b.fileIn(MIDDLE) && !saved) {
      saved = true;
      b.pc.h.clock.advance(2000);
      b.save(MIDDLE, 'new');
      utimesSync(b.fileIn(MIDDLE), at / 1000, at / 1000);
    }
    return read(...args);
  });
  syncBuiltinESMExports();
  try { await b.start(); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  assert.ok(saved);
  say('prompts', ['x.md'], false);
  const line = b.pc.sync.core.feed.get('file', id)!;
  assert.ok(line.l > 0);
  assert.equal(line.at, at);
  assert.equal(b.kv.get<{ sha: string }>('sync.files', MIDDLE)?.sha, createHash('sha256').update('new').digest('hex'));
});

for (const restart of [true, false]) test('a named deletion after hashing beats a deferred older write ' +
  (restart ? 'on restart before listing' : 'before the watcher scan'), async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  b.save(MIDDLE, 'old');
  const remove = () => {
    rmSync(b.fileIn(MIDDLE));
    say('prompts', ['x.md'], true);
  };
  if (restart) {
    b.save(LAST, 'untouched');
    await interrupt(b, 'skills/', remove);
    await b.start();
  } else {
    await b.start();
    remove();
  }
  const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
  const s = { size: 3, sha: createHash('sha256').update('new').digest('hex') };
  b.save('other.txt', 'new');
  Object.assign(b.pc.h.services.devices, {
    online: () => true,
    call: (_peer: string, _method: string, params: { offset: number }) => readPiece(b.fileIn('other.txt'), params.offset),
  });
  const arrive = (l: number, at: number) => b.pc.sync.core.apply([{ k: 'file', id, s, l, by: peer.id, at }], peer, false);
  assert.deepEqual(await arrive(1, b.pc.h.clock.now() - 10), []);
  assert.equal(fs.existsSync(b.fileIn(MIDDLE)), false);
  const line = b.pc.sync.core.feed.get('file', id)!;
  assert.ok(line.gone && line.by === b.pc.id);
  assert.deepEqual(await arrive(line.l + 1, line.at + 10), []);
  assert.equal(b.text(MIDDLE), 'new');
});

test('an earlier removal meeting a named save cannot advance it past a later removal', async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  await b.start();
  const at = (Math.floor(Date.now() / 1000) + 60) * 1000;
  b.pc.h.clock.advance(at - b.pc.h.clock.now());
  const core = b.pc.sync.core;
  const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
  const remove = (l: number, when: number) => core.apply([{ k: 'file', id, s: null, l, by: peer.id, at: when }], peer, false);
  b.save(MIDDLE, 'my save');
  utimesSync(b.fileIn(MIDDLE), at / 1000, at / 1000);
  const next = core.feed.clock();
  say('prompts', ['x.md'], false);
  core.feed.put('file', 'data:memory/other.md', { l: 100, at, by: peer.id, gone: true });
  assert.deepEqual(await remove(1, at - 10), []);
  assert.equal(b.text(MIDDLE), 'my save');
  assert.equal(b.version(MIDDLE), next);
  assert.deepEqual(await remove(50, at + 10), []);
  assert.equal(fs.existsSync(b.fileIn(MIDDLE)), false);
});

for (const when of ['while closed', 'during the next scan']) test(`a fresh save ${when} does not inherit a pending notice’s old clock`, async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  const clock = b.pc.h.clock;
  clock.advance(Date.now() - 60_000 - clock.now());
  b.save(MIDDLE, 'original');
  b.save(LAST, 'untouched');
  await interrupt(b, 'skills/', () => {
    b.save(MIDDLE, 'first edit');
    say('prompts', ['x.md'], false);
    b.pc.sync.core.feed.put('file', 'data:memory/other.md', { l: 100, at: clock.now(), by: b.pc.id, gone: true });
  });
  const offline = when === 'while closed';
  if (offline) b.save(MIDDLE, 'second edit');
  clock.advance(Date.now() + (offline ? 60_000 : -1000) - clock.now());
  b.restart();
  const core = b.pc.sync.core;
  await core.ready;
  if (!offline) {
    b.save(MIDDLE, 'second edit');
    clock.advance(Date.now() + 1000 - clock.now());
  }
  await core.looked;
  if (!offline) say('prompts', ['x.md'], false);
  assert.ok(b.version(MIDDLE)! > 100);
  assert.equal(b.version(LAST), 0);
  const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
  assert.deepEqual(await core.apply([{ k: 'file', id, s: null, l: 50, by: peer.id, at: clock.now() - 90_000 }], peer, false), []);
  assert.equal(b.text(MIDDLE), 'second edit');
});

async function beforeNotice(t: TestContext) {
  const at = (Math.floor(Date.now() / 1000) + 60) * 1000;
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  b.pc.h.clock.advance(at - 1000 - b.pc.h.clock.now());
  b.save(MIDDLE, 'before');
  b.restart();
  const core = b.pc.sync.core;
  await core.ready; // the files are still to come
  const files = core['looks'].fileClock!;
  assert.ok(files);
  files.saw(at - 500, 101);
  b.pc.h.clock.advance(1000);
  b.save(MIDDLE, 'my save');
  utimesSync(b.fileIn(MIDDLE), at / 1000, at / 1000);
  b.pc.h.clock.advance(1000);
  files.saw(at + 500, 201);
  await core.looked;
  assert.equal(b.version(MIDDLE), 0);
  const name = () => say('prompts', ['x.md'], false);
  return { b, name, at, core, say };
}

for (const renamed of [false, true]) test('an interrupted ' + (renamed ? 'replacement' : 'edit') + ' cannot date a later offline removal', async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  const clock = b.pc.h.clock;
  clock.advance(Date.now() + 60_000 - clock.now());
  b.save(MIDDLE, 'old');
  await b.start();
  assert.equal(b.version(MIDDLE), 0);
  b.pc.sync.core.feed.put('file', 'data:memory/other.md', { l: 100, at: clock.now(), by: b.pc.id, gone: true });
  b.save(MIDDLE, 'edit');
  say('prompts', ['x.md'], renamed);
  b.pc.detach();
  rmSync(b.fileIn(MIDDLE));
  await b.start();
  const line = b.pc.sync.core.feed.get('file', id)!;
  assert.ok(line.gone);
  assert.equal(line.l, 1);
  assert.ok(line.at > 0 && line.at < 1);
});

for (const gone of [false, true]) test('a resumed folder rename dates a missing child only if the folder was gone: ' + gone, async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
  const at = Date.now() + 60_000;
  b.pc.h.clock.advance(at - b.pc.h.clock.now());
  const child = 'prompts/dir/x.md';
  b.save(child, 'old');
  await b.start();
  assert.equal(b.version(child), 0);
  b.pc.sync.core.feed.put('file', 'data:memory/other.md', { l: 100, at, by: b.pc.id, gone: true });
  const dir = b.fileIn('prompts/dir');
  const away = b.fileIn('outside');
  fs.renameSync(dir, away);
  if (!gone) fs.renameSync(away, dir);
  say('prompts', ['dir'], true);
  b.pc.detach();
  if (!gone) rmSync(b.fileIn(child));
  await b.start();
  const line = b.pc.sync.core.feed.get('file', 'data:' + child)!;
  assert.ok(line.gone);
  assert.equal(line.l, gone ? 101 : 1);
  if (gone) assert.equal(line.at, at);
  else assert.ok(line.at > 0 && line.at < 1);
});

test('a late named removal does not confirm the prior first hash when closed before the watcher pass', async (t) => {
  const { b, core, say } = await beforeNotice(t);
  const at = b.pc.h.clock.now();
  core.feed.put('file', 'data:memory/other.md', { l: 200, at, by: b.pc.id, gone: true });
  rmSync(b.fileIn(MIDDLE));
  say('prompts', ['x.md'], true);
  b.pc.detach();
  await b.start();
  const line = b.pc.sync.core.feed.get('file', id)!;
  assert.ok(line.gone);
  assert.deepEqual([line.l, line.at], [201, at]);
});

test('a late confirmation interrupted after the baseline is retried on restart with the original clock', async (t) => {
  const { b, name, at } = await beforeNotice(t);
  const db = b.pc.h.db;
  const run = db.run;
  let failed = false;
  db.run = (sql, params) => {
    if (!failed && Array.isArray(params) && params[0] === 'file' && params[1] === id) {
      failed = true;
      throw new Error('disk full');
    }
    return run.call(db, sql, params);
  };
  try { name(); } finally { db.run = run; }
  assert.ok(failed);
  assert.equal(b.version(MIDDLE), 0);
  await b.start();
  const line = b.pc.sync.core.feed.get('file', id)!;
  assert.deepEqual([line.l, line.at], [101, at]);
});

test('a late exact notice uses the exchanges before the save, not the scan start or later exchanges', async (t) => {
  const { core, name, at } = await beforeNotice(t);
  name();
  const line = core.feed.get('file', id)!;
  assert.deepEqual([line.l, line.at], [101, at]);
});

for (const change of ['removal', 'write', 'write of the same bytes']) {
  test(`an earlier ${change} arriving just before the named notice waits for the save`, async (t) => {
    const { b, name, core, at } = await beforeNotice(t);
    const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
    const bytes = change === 'write of the same bytes' ? 'my save' : 'old';
    const s = change === 'removal' ? null : { size: bytes.length, sha: createHash('sha256').update(bytes).digest('hex') };
    b.save('other.txt', bytes);
    Object.assign(b.pc.h.services.devices, {
      online: () => true,
      call: (_peer: string, _method: string, params: { offset: number }) => readPiece(b.fileIn('other.txt'), params.offset),
    });
    const arrive = () => core.apply([{ k: 'file', id, s, l: 80, by: peer.id, at: at - 600 }], peer, false);
    assert.deepEqual(await arrive(), [['file', id]]);
    assert.equal(b.text(MIDDLE), 'my save');
    name();
    assert.deepEqual(await arrive(), []);
    assert.equal(b.text(MIDDLE), 'my save');
    assert.equal(b.version(MIDDLE), 101);
  });
}

for (const action of ['remove', 'replace', 'remove before notice']) {
  const remove = action !== 'replace';
  test(`${action} during a hash is not a save of the old bytes`, async (t) => {
    let say!: Parameters<WatcherTap>[0];
    const b = filesPc(t, new Net(), 'dev_b', (tap) => { say = tap; return () => {}; });
    b.save(MIDDLE, 'old');
    const read = fs.createReadStream;
    let changed = false;
    t.mock.method(fs, 'createReadStream', (...args: Parameters<typeof read>) => {
      const stream = read(...args);
      if (args[0] === b.fileIn(MIDDLE) && !changed) stream.once('end', () => {
        changed = true;
        if (remove) rmSync(b.fileIn(MIDDLE));
        else b.save(MIDDLE, 'replacement');
        if (action !== 'remove before notice') say('prompts', ['x.md'], true);
      });
      return stream;
    });
    syncBuiltinESMExports();
    try { await b.start(); } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.ok(changed);
    if (action === 'remove before notice') say('prompts', ['x.md'], true);
    const line = b.pc.sync.core.feed.get('file', id)!;
    assert.ok(line && line.l > 0);
    assert.equal(line.gone, remove);
    if (remove) assert.equal(line.at, b.pc.h.clock.now(), 'observed during the read, not an undated offline removal');
    assert.equal(b.kv.get<{ sha: string }>('sync.files', MIDDLE)?.sha, remove ? '' : createHash('sha256').update('replacement').digest('hex'));
    await b.start();
    assert.equal(b.version(MIDDLE), line.l, 'one change, not two');
  });
}
