// The very first look through the data files (devices/sync/first-look.ts) when the app closes in the middle of it: the
// files it had not looked at yet are still from before the sync, so they begin at version 0 at the next start and another
// PC's newer copy wins at the first link-up. What a person changes during that look keeps its real version. A PC whose
// first look is over, before or after the update that brought the mark, notes a real version for a real change.
// Owns: these assertions. Never: the order of the passes (sync-scans.test.ts) or a real folder watcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { rmSync, utimesSync } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { readPiece } from '../../../src/runtime/devices/files/index.ts';
import { afterFiles, scanBatch } from '../../../src/runtime/devices/sync/after-files.ts';
import { POSITION_NS, type Position } from '../../../src/runtime/devices/sync/position.ts';
import type { Page } from '../../../src/runtime/devices/sync/serve.ts';
import type { WatcherTap } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { link, Net, OWNER } from './sync-net.ts';
import { settled, until } from './sync-kinds-rig.ts';
import { ALL, early, filesPc, FIRST, interrupt, LAST, MARK, MIDDLE } from './sync-first-look-rig.ts';

test('a removal held for the scan survives the restart, and finds the untouched file at zero', async (t) => {
  const b = filesPc(t, new Net(), 'dev_b', early(t));
  for (const rel of ALL) b.save(rel, 'old');
  const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
  const row = { k: 'file', id: 'data:' + LAST, s: null, by: peer.id, at: 1, l: 1 };
  const page: Page = { rows: [row], next: 2, more: false, epoch: 'one', who: ['p:ceo', 'p:ceo'] };
  const pos: Position = { after: 2, epoch: page.epoch, retry: [], first: false, partial: true };
  afterFiles(b.kv, peer.id, page, '', [], false).save(pos, 1, 10, [row], []);
  b.kv.set(POSITION_NS, peer.id, pos, 1);
  await interrupt(b, 'prompts/');
  await b.start();
  assert.equal(b.version(LAST), 0);
  const keys = scanBatch(b.kv, peer.id, b.kv.get<Position>(POSITION_NS, peer.id)!, 10)!;
  const replay = afterFiles(b.kv, peer.id, { ...page, rows: [] }, '', keys, true);
  assert.deepEqual(replay.rows, [row]);
  assert.deepEqual(await b.pc.sync.core.apply(replay.rows, peer, false), []);
  assert.equal(fs.existsSync(b.fileIn(LAST)), false);
});

for (const since of ['this version', 'the one before'] as const) {
  test(`the app closes in its first look (${since}): the files not looked at yet are no changes, and a newer copy elsewhere wins`, async (t) => {
    const net = new Net();
    const b = filesPc(t, net, 'dev_b', early(t));
    for (const rel of ALL) b.save(rel, 'old');
    b.save(FIRST, 'saved on b');
    await interrupt(b, 'prompts/');
    assert.ok(b.version(FIRST)! > 0, 'the saved file has its real version');
    assert.deepEqual(ALL.slice(1).map((rel) => b.version(rel)), [undefined, undefined, undefined], 'the others have none yet');
    if (since === 'the one before') b.kv.delete(MARK, 'file');

    await b.start();
    assert.ok(b.version(FIRST)! > 0, 'and keeps it');
    assert.deepEqual(ALL.slice(1).map((rel) => b.version(rel)), [0, 0, 0]);
    assert.equal(b.kv.get(MARK, 'file'), true, 'now the first look is over');

    const a = filesPc(t, net, 'dev_a');
    for (const rel of ALL) a.save(rel, 'old');
    await a.start();
    a.save(LAST, 'newer on a');
    await a.start();
    assert.ok(a.version(LAST)! > 0);
    link(a.pc, b.pc);
    await until(() => b.text(LAST) === 'newer on a' && a.text(FIRST) === 'saved on b');
    await settled();
    for (const pc of [a, b]) assert.deepEqual([pc.text(FIRST), pc.text(LAST)], ['saved on b', 'newer on a']);
  });

  test(`the first look is over (${since}): what was changed or added while the app was closed is a real change`, async (t) => {
    const { pc, save, start, version, kv } = filesPc(t, new Net(), 'dev_a');
    for (const rel of ALL) save(rel, 'old');
    await start();
    assert.deepEqual(ALL.map((rel) => version(rel)), [0, 0, 0, 0]);
    assert.equal(kv.get(MARK, 'file'), true);
    pc.detach();
    if (since === 'the one before') kv.delete(MARK, 'file');

    save(LAST, 'new');
    save('memory/new.md', 'new');
    await start();
    assert.ok(version(LAST)! > 0, 'changed');
    assert.ok(version('memory/new.md')! > 0, 'added');
    assert.deepEqual([version(FIRST), version(MIDDLE)], [0, 0], 'the others stay as they are');
    assert.equal(kv.get(MARK, 'file'), true);
  });
}

test('a file read before the interruption but not yet listed: offline edits and removals are real, only untouched copies start at zero', async (t) => {
  const net = new Net();
  const b = filesPc(t, net, 'dev_b', early(t));
  const removed = 'prompts/removed.md';
  const concurrent = 'prompts/both.md';
  for (const rel of [...ALL, removed, concurrent]) b.save(rel, 'old');
  await interrupt(b, 'skills/');
  assert.ok(b.version(FIRST)! > 0);
  for (const rel of [MIDDLE, removed, concurrent, 'prompts/y.md']) {
    assert.ok(b.kv.has('sync.files', rel));
    assert.equal(b.version(rel), undefined);
  }

  b.save(MIDDLE, 'edited while closed');
  rmSync(b.fileIn(removed));
  rmSync(b.fileIn(concurrent));
  b.pc.sync.core.feed.put('file', 'data:memory/other.md', { l: 100, at: b.pc.h.clock.now(), by: b.pc.id, gone: true });
  const a = filesPc(t, net, 'dev_a');
  for (const rel of [MIDDLE, removed, concurrent]) a.save(rel, 'older on a');
  await a.start();
  a.save(concurrent, 'saved later');
  await a.start();
  assert.ok(a.version(concurrent)! > 0);
  assert.equal(a.version(removed), 0);
  await b.start();
  assert.ok(b.version(MIDDLE)! > b.version(FIRST)!);
  assert.equal(b.version(removed), 1);
  assert.equal(b.version(concurrent), 1, 'a scan-only removal supersedes the missing baseline, not a later edit');
  assert.equal(b.pc.sync.core.feed.get('file', `data:${removed}`)?.gone, true);
  assert.deepEqual([b.version('prompts/y.md'), b.version(LAST)], [0, 0]);

  const line = a.pc.sync.core.feed.get('file', 'data:' + MIDDLE)!;
  a.pc.sync.core.feed.put('file', line.id, { ...line, l: 1, at: 1 });
  link(a.pc, b.pc);
  await until(() => a.text(MIDDLE) === 'edited while closed' && !fs.existsSync(a.fileIn(removed)) && fs.existsSync(b.fileIn(concurrent)));
  await settled();
  for (const side of [a, b]) {
    assert.equal(side.text(concurrent), 'saved later');
    assert.equal(side.text(MIDDLE), 'edited while closed');
    assert.equal(fs.existsSync(side.fileIn(removed)), false);
  }
});

for (const stop of [false, true]) {
  test(`the exact notice after a first hash still counts${stop ? ' across an immediate restart' : ' after listing'}`, async (t) => {
    const at = (Math.floor(Date.now() / 1000) + 60) * 1000;
    let say!: Parameters<WatcherTap>[0];
    const b = filesPc(t, new Net(), 'dev_b', (listener) => {
      if (!say) {
        b.pc.h.clock.advance(2000);
        b.save(MIDDLE, 'saved during the scan');
        utimesSync(b.fileIn(MIDDLE), at / 1000, at / 1000);
      }
      say = listener;
      return () => {};
    });
    b.pc.h.clock.advance(at - 1000 - b.pc.h.clock.now());
    b.save(FIRST, 'untouched');
    b.save(LAST, 'old');
    const delayed = () => {
      assert.ok(b.kv.has('sync.files', MIDDLE));
      b.pc.sync.core.feed.put('file', 'data:memory/other.md', { l: 100, at, by: b.pc.id, gone: true });
      say('prompts', ['x.md'], false);
      say('theme.css', [], false); // a notification alone cannot promote an older hash
    };
    if (stop) await interrupt(b, 'skills/', delayed);
    else { await b.start(); delayed(); }
    const before = b.pc.sync.core.feed.get('file', 'data:' + MIDDLE);
    assert.ok(before && before.l > 0 && before.l < 100, 'the save retains the clock of the scan');
    assert.equal(before.at, at);
    await b.start();
    assert.deepEqual([b.version(MIDDLE), b.version(FIRST), b.version(LAST)], [before.l, 0, 0]);
  });
}

test('a folder watch, a lost name and an exact save in one early pass: only the named file is a change', async (t) => {
  const b = filesPc(t, new Net(), 'dev_b', early(t, (say) => {
    say(FIRST); // RootWatcher.unknown, including a top-level file and its owner event
    b.pc.h.bus.emit('theme.updated', { css: 'old' });
    say('prompts');
    say('prompts', ['x.md']); // coalesced under prompts
    b.pc.h.bus.emit('modes.changed', { key: 'one' });
    b.pc.h.bus.emit('skills.changed', {});
  }));
  const old = [FIRST, 'prompts/y.md', 'modes/one.md', 'modes/two.md', LAST];
  for (const rel of old) b.save(rel, 'old');
  b.save(MIDDLE, 'saved');
  await b.start();
  assert.ok(b.version(MIDDLE)! > 0);
  for (const rel of old) assert.equal(b.version(rel), 0, rel);
});

test('a first look that failed half-way is not over, although it noted the files it had read', async (t) => {
  const { pc, save, start, version, kv } = filesPc(t, new Net(), 'dev_a');
  for (const rel of ALL) save(rel, 'old');
  const { db } = pc.h;
  const all = db.all;
  db.all = ((sql: string, params: unknown[] = []) => {
    if (params[0] === 'sync.files' && params[1] === 'skills') throw new Error('disk I/O error');
    return all.call(db, sql, params as never);
  }) as typeof all;
  await start();
  db.all = all;
  assert.deepEqual(ALL.map((rel) => version(rel)), [0, 0, 0, undefined]);
  assert.equal(kv.get(MARK, 'file'), false);
  await start();
  assert.equal(version(LAST), 0);
  assert.equal(kv.get(MARK, 'file'), true);
});

for (const failure of ['hash', 'root', 'directory', 'guard'] as const) {
  test(`an inaccessible ${failure} on the only path is not a successful empty look`, async (t) => {
    const b = filesPc(t, new Net(), 'dev_b');
    const rel = 'prompts/sub/x.md';
    b.save(rel, 'old');
    let refused = false;
    const block = (path: string, original: (...args: never[]) => unknown) => (...args: unknown[]) => {
      if (args[0] !== path) return Reflect.apply(original, undefined, args);
      refused = true;
      const error = Object.assign(new Error('busy'), { code: 'EACCES' });
      if (failure === 'hash') throw error;
      return Promise.reject(error);
    };
    const dir = b.fileIn('prompts/sub');
    const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
    const id = `data:${rel}`;
    const arrive = (s: { sha: string; size: number } | null) =>
      b.pc.sync.core.apply([{ k: 'file', id, s, l: 10, by: peer.id, at: 1 }], peer, false);
    const remote = { sha: createHash('sha256').update('new').digest('hex'), size: 3 };
    if (failure === 'hash') t.mock.method(fs, 'createReadStream', block(b.fileIn(rel), fs.createReadStream));
    else if (failure === 'root') t.mock.method(fsp, 'lstat', block(b.fileIn('prompts'), fsp.lstat));
    else if (failure === 'directory') t.mock.method(fsp, 'readdir', block(dir, fsp.readdir));
    else t.mock.method(fsp, 'realpath', block(dir, fsp.realpath));
    syncBuiltinESMExports();
    try {
      await b.start();
      assert.ok(refused);
      if (failure === 'hash' || failure === 'guard') {
        assert.deepEqual(await arrive(null), [['file', id]], 'a removal while the file cannot be checked must wait');
        assert.deepEqual(await arrive(remote), [['file', id]], 'so must an incoming write');
        assert.equal(b.text(rel), 'old');
      }
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
    assert.equal(b.version(rel), undefined);
    assert.equal(b.kv.get(MARK, 'file'), false);
    if (failure === 'hash') {
      assert.deepEqual(await arrive(null), [['file', id]], 'first discovery is not permission to unlink');
      assert.equal(b.text(rel), 'old');
      assert.equal(b.version(rel), 0);
      assert.deepEqual(await arrive(null), []);
      assert.equal(fs.existsSync(b.fileIn(rel)), false);
    } else if (failure === 'guard') {
      b.save('other.txt', 'new');
      Object.assign(b.pc.h.services.devices, {
        online: () => true,
        call: (_peer: string, _method: string, params: { offset: number }) => readPiece(b.fileIn('other.txt'), params.offset),
      });
      assert.deepEqual(await arrive(remote), []);
      assert.equal(b.text(rel), 'new', 'the first discovery does not win by mtime');
    }
    await b.start();
    assert.equal(b.version(rel), failure === 'hash' || failure === 'guard' ? 10 : 0);
    if (failure === 'hash') assert.equal(fs.existsSync(b.fileIn(rel)), false, 'no resurrection');
    assert.equal(b.kv.get(MARK, 'file'), true);
  });
}

test('a top that finished before another failed remembers new files, even when the watcher lost the name', async (t) => {
  let say!: Parameters<WatcherTap>[0];
  const b = filesPc(t, new Net(), 'dev_b', (listener) => { say = listener; return () => {}; });
  b.save(MIDDLE, 'old');
  b.save(LAST, 'old');
  const db = b.pc.h.db;
  const all = db.all;
  db.all = ((sql: string, params: unknown[] = []) => {
    if (params[0] === 'sync.files' && params[1] === 'skills') throw new Error('disk I/O error');
    return all.call(db, sql, params as never);
  }) as typeof all;
  try {
    await b.start();
    assert.equal(b.kv.get(MARK, 'file'), false);
    b.save('prompts/new.md', 'added');
    say('prompts');
    await until(() => (b.version('prompts/new.md') ?? 0) > 0);
    assert.ok(b.version('prompts/new.md')! > 0, 'noted before a restart or another link-up');
    b.pc.detach();
    b.save('prompts/offline.md', 'added offline');
    await b.start();
    assert.ok(b.version('prompts/offline.md')! > 0);
    assert.equal(b.version(MIDDLE), 0);
    assert.equal(b.version(LAST), undefined);
  } finally { db.all = all; }
  await b.start();
  assert.equal(b.version(LAST), 0);
});

for (const action of ['write', 'removal', 'removal with a save before retry'] as const) {
  test(`an arriving ${action} finds an older untracked copy: the guard gives it no higher version`, async (t) => {
    const b = filesPc(t, new Net(), 'dev_b');
    await b.start();
    const at = Date.now() + 60_000; // ahead of the actual ctime; date these saves by mtime
    b.pc.h.clock.advance(at + 3000 - b.pc.h.clock.now());
    const id = `data:${MIDDLE}`;
    const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
    b.pc.sync.core.feed.put('file', `data:${FIRST}`, { l: 4, at, by: b.pc.id, gone: true }); // unrelated
    const sha = (text: string) => createHash('sha256').update(text).digest('hex');
    const save = (text: string, time: number) => {
      b.save(MIDDLE, text);
      utimesSync(b.fileIn(MIDDLE), time / 1000, time / 1000);
    };
    save('old', at - 2000); // the watcher has not looked yet
    assert.equal(b.version(MIDDLE), undefined);
    const s = action === 'write' ? { sha: sha('new'), size: 3 } : null;
    const arrive = () => b.pc.sync.core.apply([{ k: 'file', id, s, l: 1, by: peer.id, at }], peer, false);
    if (s) {
      b.save('other.txt', 'new');
      Object.assign(b.pc.h.services.devices, {
        online: () => true,
        call: (_peer: string, _method: string, params: { offset: number }) => readPiece(b.fileIn('other.txt'), params.offset),
      });
    } else {
      assert.deepEqual(await arrive(), [['file', id]], 'the first look alone never unlinks a file');
      assert.equal(b.text(MIDDLE), 'old');
      assert.equal(b.version(MIDDLE), 0);
      await b.start();
      assert.equal(b.version(MIDDLE), 0, 'still a baseline when the removal comes again');
      if (action !== 'removal') save('later', at + 2000);
    }
    assert.deepEqual(await arrive(), []);
    const expected = action === 'write' ? 'new' : action === 'removal' ? null : 'later';
    const line = b.pc.sync.core.feed.get('file', id)!;
    if (expected === 'later') assert.ok(line.l > 1 && line.by === b.pc.id);
    else assert.deepEqual([line.l, line.by], [1, peer.id]);
    assert.equal(line.gone, expected === null);
    assert.equal(b.kv.get<{ sha: string }>('sync.files', MIDDLE)?.sha, expected === null ? '' : sha(expected));
    await b.start();
    assert.equal(b.version(MIDDLE), line.l);
    assert.equal(fs.existsSync(b.fileIn(MIDDLE)) ? b.text(MIDDLE) : null, expected);
  });
}

test('a removal encounters an untracked later save in a finished top: it stays and travels back', async (t) => {
  const b = filesPc(t, new Net(), 'dev_b');
  await b.start();
  b.save(MIDDLE, 'new');
  const id = `data:${MIDDLE}`;
  const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
  assert.deepEqual(await b.pc.sync.core.apply([{ k: 'file', id, s: null, l: 10, by: peer.id, at: 1 }], peer, false), []);
  assert.equal(b.text(MIDDLE), 'new');
  assert.ok(b.version(MIDDLE)! > 10);
  assert.equal(b.pc.sync.core.feed.get('file', id)?.gone, false);
});

test('a PC with only a peer’s lines before the update had synced: a new offline file beats the older version', async (t) => {
  const net = new Net();
  const a = filesPc(t, net, 'dev_a');
  const b = filesPc(t, net, 'dev_b');
  a.save(MIDDLE, 'older on a');
  await a.start();
  const older = a.pc.sync.core.feed.get('file', `data:${MIDDLE}`)!;
  a.pc.sync.core.feed.put('file', older.id, { ...older, l: 1, at: 1 });
  b.save(FIRST, 'from a');
  await b.start();
  const taken = b.pc.sync.core.feed.get('file', `data:${FIRST}`)!;
  b.pc.sync.core.feed.put('file', taken.id, { ...taken, by: 'dev_a', l: 4 });
  b.pc.detach();
  b.kv.delete(MARK, 'file');
  b.kv.delete(MARK, 'tops');
  b.save(MIDDLE, 'new on b');
  await b.start();
  assert.ok(b.version(MIDDLE)! > 4);
  link(a.pc, b.pc);
  await until(() => a.text(MIDDLE) === 'new on b');
  await settled();
  assert.equal(a.text(MIDDLE), 'new on b');
  assert.equal(b.text(MIDDLE), 'new on b');
});

test('if noting an offline edit fails, the new hash is not left behind to hide the edit next time', async (t) => {
  const b = filesPc(t, new Net(), 'dev_b', early(t));
  for (const rel of ALL) b.save(rel, 'old');
  await interrupt(b, 'skills/');
  const previous = b.kv.get('sync.files', MIDDLE);
  b.save(MIDDLE, 'changed while the app was closed');
  const db = b.pc.h.db;
  const run = db.run;
  db.run = (sql, params) => {
    if (Array.isArray(params) && params[0] === 'file' && params[1] === `data:${MIDDLE}`) throw new Error('disk full');
    return run.call(db, sql, params);
  };
  try { await b.start(); } finally { db.run = run; }
  assert.deepEqual(b.kv.get('sync.files', MIDDLE), previous);
  assert.equal(b.kv.get(MARK, 'file'), false);
  await b.start();
  assert.ok(b.version(MIDDLE)! > 0);
});

test('after an empty first look, a file added while the app was closed is new', async (t) => {
  const { pc, start, save, version } = filesPc(t, new Net(), 'dev_a');
  await start();
  assert.equal(pc.sync.core.feed.of('file').length, 0);
  pc.detach();
  save(FIRST, 'new');
  await start();
  assert.ok(version(FIRST)! > 0);
});

test('a first look that could not note its last file is not finished', async (t) => {
  const { pc, start, save, version, kv } = filesPc(t, new Net(), 'dev_a');
  for (const rel of ALL) save(rel, 'old');
  const { db } = pc.h;
  const run = db.run;
  db.run = (sql, params) => {
    if (Array.isArray(params) && params[0] === 'file' && params[1] === `data:${LAST}`) throw new Error('disk full');
    return run.call(db, sql, params);
  };
  await start();
  db.run = run;
  assert.equal(version(FIRST), 0);
  assert.equal(version(LAST), undefined);
  assert.equal(kv.get(MARK, 'file'), false);
  await start();
  assert.equal(version(LAST), 0);
  assert.equal(kv.get(MARK, 'file'), true);
});

test('an older PC with only real versions left: changes keep them, an unknown file begins at zero just once', async (t) => {
  const { pc, start, save, version, kv } = filesPc(t, new Net(), 'dev_a');
  save(FIRST, 'old');
  await start();
  pc.detach();
  save(FIRST, 'changed');
  await start();
  const before = version(FIRST)!;
  assert.ok(before > 0);
  pc.detach();
  kv.delete(MARK, 'file');
  save(FIRST, 'changed again');
  save(MIDDLE, 'unknown');
  await start();
  assert.ok(version(FIRST)! > before);
  assert.equal(version(MIDDLE), 0);
  pc.detach();
  save(LAST, 'new');
  await start();
  assert.ok(version(LAST)! > 0);
});

for (const action of ['write', 'removal'] as const) {
  test(`an unseen offline edit after two interrupted scans is recoverable after a peer ${action}, even with clock skew`, async (t) => {
    const b = filesPc(t, new Net(), 'dev_b', early(t));
    for (const rel of ALL) b.save(rel, 'old');
    await interrupt(b, 'prompts/');
    await interrupt(b, 'prompts/');
    b.save(LAST, 'edited while closed');
    await b.start();
    assert.equal(b.version(LAST), 0);
    const peer = { id: 'dev_a', device: { ...b.pc.device, n: 2, key: 'key_a' }, user: OWNER };
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    const id = 'data:' + LAST;
    const s = action === 'write' ? { sha: hash('peer'), size: 4 } : null;
    if (s) {
      b.save('other.txt', 'peer');
      Object.assign(b.pc.h.services.devices, {
        online: () => true,
        call: (_peer: string, _method: string, params: { offset: number }) => readPiece(b.fileIn('other.txt'), params.offset),
      });
    }
    const at = s ? Date.now() + 60_000 : 1;
    const apply = () => b.pc.sync.core.apply([{ k: 'file', id, s, by: peer.id, at, l: 1 }], peer, false);
    const backups = path.join(b.data, 'backups');
    fs.writeFileSync(backups, 'blocked');
    assert.deepEqual(await apply(), [['file', id]]);
    assert.equal(b.text(LAST), 'edited while closed');
    rmSync(backups);
    await b.start();
    assert.deepEqual(await apply(), []);
    const recovered = path.join(backups, 'sync-recovery', hash('edited while closed'), LAST);
    assert.equal(fs.readFileSync(recovered, 'utf8'), 'edited while closed');
    assert.equal(fs.existsSync(b.fileIn(LAST)) ? b.text(LAST) : null, s ? 'peer' : null);
  });
}
