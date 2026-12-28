// A PC's own newer save of a data file stays (devices/sync/kinds/files.ts): against a removal that arrives before the
// next scan, against bytes changed under the same size and mtime (a copy that kept its timestamp: the change time tells),
// and a removed folder whose name holds an emoji reports its files gone.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { readPiece } from '../../../src/runtime/devices/files/index.ts';
import { applyLines } from '../../../src/runtime/devices/sync/apply.ts';
import { filesKind, type FileOptions, type WatcherTap } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { makePc, Net, OWNER, settle } from './sync-net.ts';
import { until, withFolders, withSettings } from './sync-kinds-rig.ts';

const AT = Date.UTC(2026, 11, 14);
const KEY = 'data:theme.css';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** One receiving PC with the data files' kind; `peer` is the other CEO PC whose lines it is handed. */
async function receiver(t: TestContext, files: FileOptions = {}) {
  const pc = makePc(new Net(), 'dev_a');
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: 'Owner' } });
  pc.restart({ files, logins: { homeDir: path.join(folders.root, 'user'), env: {} } });
  t.after(() => { pc.detach(); folders.done(); pc.h.db.close(); });
  await settle();
  const core = pc.sync.core;
  const kind = core.kinds.get('file')!;
  const file = path.join(folders.data, 'theme.css');
  const save = (text: string, mtime: number) => { writeFileSync(file, text); utimesSync(file, mtime / 1000, mtime / 1000); };
  const scan = async () => { const changed: string[] = []; await kind.refresh!((_, key) => changed.push(key)); return changed; };
  const peer = { id: 'dev_b', device: { ...pc.device, n: 2, key: 'key_b' }, user: OWNER };
  const arrive = (state: { sha: string; size: number } | null, l: number) => applyLines(core, [{ k: 'file', id: KEY, l, at: AT, by: peer.id, s: state }], peer, false);
  const text = () => (existsSync(file) ? readFileSync(file, 'utf8') : null);
  return { pc, peer, core, kind, data: folders.data, root: folders.root, file, save, scan, arrive, text };
}

/** Writes other bytes of the same size and puts the old mtime back; only the change time moves (a clock tick later). */
async function copyOver(file: string, text: string): Promise<void> {
  const before = statSync(file);
  do {
    await new Promise((resolve) => setTimeout(resolve, 20));
    writeFileSync(file, text);
    utimesSync(file, before.atime, before.mtime);
  } while (statSync(file).ctimeMs === before.ctimeMs);
  assert.deepEqual([statSync(file).size, statSync(file).mtimeMs], [before.size, before.mtimeMs], 'same size and mtime');
}

test('an arriving removal keeps a file saved here later, and takes an unchanged one', async (t) => {
  const { pc, core, save, scan, arrive, text } = await receiver(t);
  pc.h.clock.advance(AT + 1000 - pc.h.clock.now()); // the save below is not in the future
  save('blue', AT - 2000);
  await scan();
  save('red', AT + 1000); // saved here after the removal elsewhere, not looked at yet
  assert.deepEqual(await arrive(null, 100), []);
  assert.equal(text(), 'red', 'the later save stays');
  const line = core.feed.get('file', KEY)!;
  assert.equal(Boolean(line.gone), false, 'no tombstone');
  assert.ok(line.l > 100, 'it travels back as a newer change of this PC');

  assert.deepEqual(await arrive(null, line.l + 1), []);
  assert.equal(text(), null, 'an unchanged copy is removed');
  assert.equal(Boolean(core.feed.get('file', KEY)!.gone), true);
});

test('a copy put in place after a removal beats it even before the watcher scans', async (t) => {
  const { pc, core, save, scan, file, text, peer } = await receiver(t);
  save('before', AT);
  await scan();
  const removed = Date.now() - 60_000;
  save('copy', removed - 86_400_000);
  pc.h.clock.advance(Math.ceil(statSync(file).ctimeMs) - pc.h.clock.now());
  const line = { k: 'file', id: KEY, l: 100, at: removed, by: peer.id, s: null };
  assert.deepEqual(await applyLines(core, [line], peer, false), []);
  assert.equal(text(), 'copy');
  assert.equal(core.feed.get('file', KEY)?.gone, false);
});

test('a removed folder with an emoji in its name reports its files gone', async (t) => {
  const { pc, data, scan } = await receiver(t);
  let notify!: Parameters<WatcherTap>[0];
  const watching = filesKind(pc.h.services, { tap: (listener) => { notify = listener; return () => {}; } });
  const gone: string[] = [];
  const off = watching.listen!((_, key, removed) => { if (removed) gone.push(key); });
  t.after(off);
  const folders = ['🚀', 'abc'];
  for (const name of folders) { mkdirSync(path.join(data, 'memory', name), { recursive: true }); writeFileSync(path.join(data, 'memory', name, 'a.md'), 'draft'); }
  await scan();
  for (const name of folders) { rmSync(path.join(data, 'memory', name), { recursive: true }); notify('memory', [name]); }
  await until(() => gone.includes('data:memory/abc/a.md')); // the last one scanned
  assert.deepEqual(gone.sort(), ['data:memory/abc/a.md', 'data:memory/🚀/a.md']);
});

test('one folder notice dates every moved file, even below a subfolder, but not a separately reported edit', async (t) => {
  let notify!: Parameters<WatcherTap>[0];
  const { pc, data, kind, scan } = await receiver(t, { tap: (listener) => { notify = listener; return () => {}; } });
  const dir = path.join(data, 'memory', 'notes');
  const draft = path.join(data, 'draft');
  for (const root of [draft, dir]) {
    mkdirSync(path.join(root, 'more'), { recursive: true });
    for (const file of ['a.md', 'more/b.md', 'edit.md']) writeFileSync(path.join(root, file), root === draft ? 'old draft' : 'before');
  }
  await scan();
  const at = (file: string) => kind.savedAt!(`data:memory/notes/${file}`);
  const moved = Math.ceil(Date.now() / 1000) * 1000 + 60_000; // whole seconds even on filesystems that round utimes down
  pc.h.clock.advance(moved - pc.h.clock.now());
  renameSync(dir, path.join(data, 'away'));
  renameSync(draft, dir);
  notify('memory', [process.platform === 'win32' ? 'NOTES' : 'notes'], true);
  pc.h.clock.advance(60_000);
  notify('memory', ['notes'], false); // another batch: a sibling does not redetermine the time of the move
  notify('memory', [], true); // a broader notice does not take the nearer one's place
  const edited = moved + 10_000;
  const file = path.join(dir, 'edit.md');
  writeFileSync(file, 'changed');
  utimesSync(file, edited / 1000, edited / 1000);
  notify('memory', ['notes', 'edit.md']);
  await scan();
  assert.deepEqual([at('a.md'), at('more/b.md'), at('edit.md')], [moved, moved, edited]);

  renameSync(dir, path.join(data, 'bin'));
  const removed = pc.h.clock.now();
  notify('memory', ['notes']);
  pc.h.clock.advance(60_000);
  await scan();
  assert.deepEqual([at('a.md'), at('more/b.md'), at('edit.md')], [removed, removed, removed]);
});

test('a sibling written at startup cannot give an older offline edit a later time', async (t) => {
  let notify!: Parameters<WatcherTap>[0];
  const { pc, data, kind, scan } = await receiver(t, { tap: (listener) => { notify = listener; return () => {}; } });
  const dir = path.join(data, 'memory', 'notes');
  const file = path.join(dir, 'a.md');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, 'before');
  await scan();
  const edit = Math.ceil(Date.now() / 1000) + 60;
  writeFileSync(file, 'saved while closed');
  utimesSync(file, edit, edit);
  pc.h.clock.advance((edit + 120) * 1000 - pc.h.clock.now());
  writeFileSync(path.join(dir, 'b.md'), 'new sibling');
  notify('memory', ['notes'], false);
  notify('memory', [], false);
  assert.ok((await scan()).includes('data:memory/notes/a.md'));
  assert.equal(kind.savedAt!('data:memory/notes/a.md'), edit * 1000);
});

test('a folder moved out and replaced before the look still dates its removed files', async (t) => {
  let notify!: Parameters<WatcherTap>[0];
  const { pc, data, kind, scan } = await receiver(t, { tap: (listener) => { notify = listener; return () => {}; } });
  const dir = path.join(data, 'memory', 'notes');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'a.md'), 'before');
  await scan();
  renameSync(dir, path.join(data, 'away'));
  mkdirSync(dir);
  const at = pc.h.clock.now();
  notify('memory', ['notes'], true);
  pc.h.clock.advance(60_000);
  await scan();
  assert.equal(kind.savedAt!('data:memory/notes/a.md'), at);
});

test('a later notice of a folder still there does not date a missing file by a sibling change', async (t) => {
  let notify!: Parameters<WatcherTap>[0];
  const { data, kind, scan } = await receiver(t, { tap: (listener) => { notify = listener; return () => {}; } });
  const dir = path.join(data, 'memory', 'notes');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'a.md'), 'before');
  await scan();
  rmSync(path.join(dir, 'a.md')); // no notice, e.g. while shut down
  writeFileSync(path.join(dir, 'b.md'), 'new sibling');
  notify('memory', ['notes']);
  assert.ok((await scan()).includes('data:memory/notes/a.md'));
  assert.equal(kind.savedAt!('data:memory/notes/a.md'), undefined);
});

test('with no watcher, changed bytes older than the last entry can have come in with the folder', async (t) => {
  const { pc, data, kind, scan } = await receiver(t);
  const dir = path.join(data, 'memory', 'notes');
  const draft = path.join(data, 'draft');
  mkdirSync(draft);
  writeFileSync(path.join(draft, 'a.md'), 'draft');
  utimesSync(draft, 1000, 1000); // its contents predate the rename
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'a.md'), 'before');
  await scan();
  await new Promise((resolve) => setTimeout(resolve, 50));
  renameSync(dir, path.join(data, 'away'));
  renameSync(draft, dir);
  pc.h.clock.advance(Date.now() + 60_000 - pc.h.clock.now());
  await scan();
  const file = statSync(path.join(dir, 'a.md'));
  assert.equal(kind.savedAt!('data:memory/notes/a.md'), Math.floor(Math.max(statSync(dir).ctimeMs, file.ctimeMs, file.mtimeMs)));
});

test('without a watcher, a sibling created after a folder move is not a new date for the older file', async (t) => {
  const { pc, data, kind, scan } = await receiver(t);
  const dir = path.join(data, 'memory', 'notes');
  const draft = path.join(data, 'draft');
  mkdirSync(draft);
  writeFileSync(path.join(draft, 'a.md'), 'older');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'a.md'), 'before');
  await scan();
  renameSync(dir, path.join(data, 'away'));
  renameSync(draft, dir);
  await new Promise((resolve) => setTimeout(resolve, 50));
  writeFileSync(path.join(dir, 'b.md'), 'new sibling');
  const sibling = Math.ceil(Date.now() / 1000) + 1;
  utimesSync(dir, sibling, sibling);
  pc.h.clock.advance((sibling + 60) * 1000 - pc.h.clock.now());
  await scan();
  const file = statSync(path.join(dir, 'a.md'));
  assert.equal(kind.savedAt!('data:memory/notes/a.md'), Math.floor(Math.max(file.ctimeMs, file.mtimeMs)));
});

test('bytes changed under the same size and mtime are found; an entry from before is hashed once more', async (t) => {
  const { pc, kind, file, save, scan } = await receiver(t);
  save('blue', AT);
  await scan();
  await copyOver(file, 'teal');
  assert.deepEqual(await scan(), [KEY]);
  assert.equal((kind.read(KEY) as { sha: string }).sha, sha('teal'));
  assert.deepEqual(await scan(), [], 'looked at once');

  const kv = new KvRepo(pc.h.db);
  const { size, mtimeMs } = statSync(file);
  kv.set('sync.files', 'theme.css', { sha: sha('blue'), size, mtime: mtimeMs }, AT); // as an older app stored it
  assert.deepEqual(await scan(), [KEY]);
});

test('a file changed under the same size and mtime while its pull runs stays', async (t) => {
  const { pc, root, file, save, scan, arrive, text } = await receiver(t);
  save('blue', AT - 2000);
  await scan();
  const there = path.join(root, 'there.css');
  writeFileSync(there, 'gold');
  Object.assign(pc.h.services.devices, {
    online: () => true,
    call: async (_peer: string, _method: string, params: { offset: number }) => { await copyOver(file, 'teal'); return readPiece(there, params.offset); },
  });
  assert.deepEqual(await arrive({ sha: sha('gold'), size: 4 }, 100), []);
  assert.equal(text(), 'teal', 'the save during the pull stays');
});

/** Two runs write the same file here: every piece asked for is read on the other PC at once and arrives when its `fetches` entry is called. */
async function twoRuns(t: TestContext, before: string | null = 'blue', files: FileOptions = {}) {
  const rig = await receiver(t, files);
  if (before !== null) { rig.save(before, AT - 2000); await rig.scan(); }
  const there = path.join(rig.root, 'there.css');
  const fetches: Array<() => void> = [];
  Object.assign(rig.pc.h.services.devices, {
    online: () => true,
    call: async (_peer: string, _method: string, params: { offset: number }) => {
      const piece = await readPiece(there, params.offset);
      await new Promise<void>((arrives) => { fetches.push(arrives); });
      return piece;
    },
  });
  /** Until `n` fetches are under way; a write that waits its turn asks for none, so this gives up soon. */
  const fetching = async (n: number) => { for (let i = 0; i < 30 && fetches.length < n; i++) await new Promise((resolve) => setTimeout(resolve, 10)); };
  const version = () => { const line = rig.core.feed.get('file', KEY); return { l: line?.l, gone: Boolean(line?.gone) }; };
  const on = (value: string) => { writeFileSync(there, value); return { sha: sha(value), size: value.length }; };
  return { ...rig, fetches, fetching, version, on };
}

test('a run left behind puts the version before in place: the newest one still wins, and nothing older goes back', async (t) => {
  const { arrive, text, fetches, fetching, version, on } = await twoRuns(t);
  const left = arrive(on('gold'), 100); // read on the other PC before it saved the next version
  await fetching(1);
  const next = arrive(on('teal'), 101); // the run after the link moved
  await fetching(2);
  fetches[0]();
  assert.deepEqual(await left, []);
  await fetching(2);
  fetches[1]();
  assert.deepEqual(await next, []);
  assert.equal(text(), 'teal');
  assert.deepEqual(version(), { l: 101, gone: false }, 'the version it came with: no change of this PC');
});

test('an older version that waited for the newest one does not replace it', async (t) => {
  const { arrive, text, fetches, fetching, version, on } = await twoRuns(t);
  const newest = arrive(on('teal'), 101);
  await fetching(1);
  const older = arrive({ sha: sha('gold'), size: 4 }, 100); // its line was looked at before the newest one was noted
  await new Promise((resolve) => setTimeout(resolve, 50));
  on('gold'); // another PC that still has it
  fetches[0]();
  assert.deepEqual(await newest, []);
  await fetching(2);
  fetches[1]?.();
  await older;
  assert.equal(text(), 'teal');
  assert.deepEqual(version(), { l: 101, gone: false });
});

test('a removal and a version under way: the newer of the two stands', async (t) => {
  await t.test('an older removal takes nothing', async (sub) => {
    const { arrive, text, fetches, fetching, version, on } = await twoRuns(sub);
    const newest = arrive(on('teal'), 101);
    await fetching(1);
    const removal = arrive(null, 100);
    await new Promise((resolve) => setTimeout(resolve, 50));
    fetches[0]();
    assert.deepEqual([await newest, await removal], [[], []]);
    assert.equal(text(), 'teal');
    assert.deepEqual(version(), { l: 101, gone: false });
  });
  for (const before of ['blue', null]) await t.test(before ? 'a newer removal stands, of a file known here' : 'a newer removal stands, of a file new here', async (sub) => {
    const { arrive, text, fetches, fetching, version, on } = await twoRuns(sub, before);
    const older = arrive(on('gold'), 100);
    await fetching(1);
    const removal = arrive(null, 101);
    await new Promise((resolve) => setTimeout(resolve, 50));
    fetches[0]();
    assert.deepEqual([await older, await removal], [[], []]);
    assert.equal(text(), null);
    assert.deepEqual(version(), { l: 101, gone: true });
  });
});

test('an older version with the same bytes as the newest one does not set its version back', async (t) => {
  const { core, arrive, text, fetches, fetching, version, on } = await twoRuns(t);
  const newest = arrive(on('teal'), 102);
  await fetching(1);
  const older = arrive({ sha: sha('teal'), size: 4 }, 100); // another PC still has the save before the last two
  await new Promise((resolve) => setTimeout(resolve, 50));
  fetches[0]();
  assert.deepEqual([await newest, await older], [[], []]);
  assert.deepEqual([text(), version()], ['teal', { l: 102, gone: false }]);
  const between = arrive(on('gold'), 101); // the save between them, from a third PC
  await fetching(2);
  fetches[1]?.();
  assert.deepEqual(await between, []);
  assert.equal(text(), 'teal', 'an older save does not replace the newest');
  assert.equal(core.feed.get('file', KEY)!.l, 102);
});

test('a text saved here while the same one is on its way from another PC stays the latest', async (t) => {
  const { pc, core, peer, save, arrive, text, fetches, fetching, version, on } = await twoRuns(t);
  const later = applyLines(core, [{ k: 'file', id: 'data:memory/plan.md', l: 150, at: AT, by: peer.id, s: on('plan') }], peer, false);
  await fetching(1);
  fetches[0]();
  assert.deepEqual(await later, [], 'a later change of that PC is here already');
  const coming = arrive(on('gold'), 100);
  await fetching(2);
  save('gold', AT + 1000);
  pc.h.services.bus.emit('theme.updated', { css: 'gold' });
  await until(() => version().l === 151); // the save is noted, as the latest change
  fetches[1]();
  assert.deepEqual(await coming, []);
  const between = arrive(on('teal'), 120); // saved on a third PC, before the save here
  await fetching(3);
  fetches[2]?.();
  assert.deepEqual(await between, []);
  assert.equal(text(), 'gold', 'the save made here last stays');
  assert.equal(version().l, 151);
});

test('a write that hangs on a dead link holds back its own file only', async (t) => {
  const { core, peer, data, arrive, text, fetches, fetching, version, on } = await twoRuns(t, 'blue', { turnMs: 100 });
  const left = arrive(on('gold'), 100); // its link died: the piece comes only at the end
  await fetching(1);
  const teal = on('teal');
  const row = (id: string, l: number) => ({ k: 'file', id, l, at: AT, by: peer.id, s: teal });
  const next = applyLines(core, [row(KEY, 101), row('data:memory/behind.md', 102)], peer, false);
  await fetching(2);
  assert.equal(fetches.length, 2, 'the line behind it goes on');
  fetches[1]();
  assert.deepEqual(await next, [['file', KEY]], 'only the busy one is asked for again');
  assert.equal(readFileSync(path.join(data, 'memory', 'behind.md'), 'utf8'), 'teal');
  fetches[0]();
  assert.deepEqual(await left, []);
  const again = arrive(teal, 101);
  await fetching(3);
  assert.equal(fetches.length, 3, 'the turn it gave up was not written late');
  fetches[2]();
  assert.deepEqual(await again, []);
  assert.deepEqual([text(), version()], ['teal', { l: 101, gone: false }]);
});
