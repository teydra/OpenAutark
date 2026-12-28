// Real data files on two PCs whose lines arrive before the look through the files is over (devices/sync/looks.ts, pull.ts):
// which copy stands in the end when both had the file before they met, when it was saved here while Autark was closed, and
// when it was deleted here meanwhile and changed on the other PC. And which kinds are looked through that late at all.
// Owns: these assertions. Never: how a pull waits for a look (sync-looks.test.ts) or the operating system's file watcher.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { afterFiles } from '../../../src/runtime/devices/sync/after-files.ts';
import { filesKind } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { KEEP_GONE_MS, pruneGone } from '../../../src/runtime/devices/sync/prune.ts';
import { HAS_NS, POSITION_NS, type Has, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import { gate, link, makePc, Net, slow, type Pc } from './sync-net.ts';
import { settled, until, withAccounts, withFolders, withSettings } from './sync-kinds-rig.ts';

/** Wait for the ordinary position to advance past a file, with its key saved separately for after the scan. */
async function waiting(a: Pc, b: Pc) {
  const kv = new KvRepo(b.h.db);
  const queued = () => kv.get<{ scan?: number[] }>(POSITION_NS, a.id)?.scan !== undefined;
  await until(queued);
  assert.ok(queued());
}

/** A pull can already have exchanged sign-ins while a file is still waiting. */
async function ordinary(a: Pc, b: Pc) {
  const end = gate();
  const off = b.sync.core.onPulled((id) => { if (id === a.id) end.open(); }, 'logins');
  void b.sync.core.pull(a.id);
  await end.passed;
  off();
}

const REL = 'memory/notes/a.md';

/** A PC with a data folder; `start` starts its sync (again), its look through the files standing until `wait` ends. */
function withFile(t: TestContext, net: Net, id: string) {
  const pc: Pc = makePc(net, id);
  const folders = withFolders(pc);
  const store = withSettings(pc, { profile: { name: id } });
  pc.detach();
  t.after(() => { pc.detach(); folders.done(); });
  const file = path.join(folders.data, ...REL.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  let tell: (() => void) | undefined;
  return {
    pc, store,
    saved: () => tell!(),
    start: (wait: Promise<void> = Promise.resolve()) => {
      const files = filesKind(pc.h.services, { tap: (change) => {
        tell = () => change('memory', ['notes', 'a.md']);
        return () => { tell = undefined; };
      } });
      pc.restart(undefined, [{ ...files, refresh: async (changed) => { await wait; await files.refresh!(changed); } }]);
    },
    /** Saved `minutes` from the rig's now. */
    save: (text: string, minutes: number) => { writeFileSync(file, text); const at = pc.h.clock.now() / 1000 + minutes * 60; utimesSync(file, at, at); },
    replace: () => {
      const draft = path.join(path.dirname(file), 'draft.md');
      writeFileSync(draft, 'draft');
      const then = pc.h.clock.now() / 1000 - 86_400;
      utimesSync(draft, then, then);
      renameSync(draft, file);
    },
    remove: () => rmSync(file),
    text: () => (existsSync(file) ? readFileSync(file, 'utf8') : undefined),
    line: () => pc.sync.core.feed.get('file', `data:${REL}`),
  };
}

/** Two PCs with the same file, their sync over; `b` is off then. */
async function sharedOnce(t: TestContext) {
  const net = new Net();
  const [a, b] = [withFile(t, net, 'dev_a'), withFile(t, net, 'dev_b')];
  a.save('as it was', -60);
  a.start(); b.start();
  link(a.pc, b.pc);
  await until(() => b.text() === 'as it was');
  await settled();
  assert.equal(b.text(), 'as it was');
  net.part(a.pc, b.pc);
  b.pc.detach();
  for (const one of [a, b]) one.pc.h.clock.advance(3_600_000);
  return { net, a, b };
}

/** The link comes up again on both sides. */
const meet = (net: Net, a: Pc, b: Pc) => { net.together(a, b); a.sync.core.online(b.id); b.sync.core.online(a.id); };

test('the same file on both PCs before they met: the older device\'s copy stands, also where the newer one saved its own later', async (t) => {
  const net = new Net();
  const [a, b] = [withFile(t, net, 'dev_a'), withFile(t, net, 'dev_b')];
  const end = gate();
  a.save('the company\'s', -60);
  b.save('a default', -1);
  a.start(); b.start(end.passed);
  link(a.pc, b.pc);
  await waiting(a.pc, b.pc);
  assert.equal(b.text(), 'a default', 'nothing came before the files here had their lines');
  end.open();
  await until(() => b.text() === 'the company\'s');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['the company\'s', 'the company\'s']);
});

/** Stop after the scan has passed a.md; the watcher now discovers its next save. */
function pastFile(t: TestContext, pc: Pc) {
  const end = gate(), passed = gate();
  t.after(end.open);
  const files = pc.sync.core.kinds.get('file')!;
  const refresh = files.refresh!;
  files.refresh = async (changed) => { await refresh(changed); passed.open(); await end.passed; };
  return { end, passed, rescan: refresh };
}

test('while both scans wait, seeing a setting does not advance just the receiving PC’s file clock', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  b.start();
  await b.pc.sync.core.looked;
  const x = pastFile(t, a.pc), y = pastFile(t, b.pc);
  meet(net, a.pc, b.pc);
  await Promise.all([x.passed.passed, y.passed.passed]);
  a.pc.h.services.settings.update({ profile: { name: 'Before both edits' } } as never);
  await until(() => b.store.current.profile.name === 'Before both edits');
  assert.equal(b.store.current.profile.name, 'Before both edits');
  // In the other direction a file goes, but is not yet applied. That is not a shared clock.
  const feed = b.pc.sync.core.feed;
  feed.put('file', 'data:memory/notes/other.md', { l: feed.clock(), at: b.pc.h.clock.now(), by: b.pc.id, gone: true });
  await ordinary(b.pc, a.pc);
  await waiting(b.pc, a.pc);
  for (const one of [b, a]) {
    for (const pc of [a.pc, b.pc]) pc.h.clock.advance(60_000);
    one.save(one === b ? 'earlier on B' : 'later on A', 0);
    one.saved();
  }
  await until(() => a.line()?.by === a.pc.id && b.line()?.by === b.pc.id && a.line()!.at > b.line()!.at);
  assert.ok(a.line()!.at > b.line()!.at);
  x.end.open(); y.end.open();
  await Promise.all([a.pc.sync.core.pull(b.pc.id), b.pc.sync.core.pull(a.pc.id)]);
  await settled();
  assert.deepEqual([a.text(), b.text()], ['later on A', 'later on A']);
});

for (const settings of [false, true]) test('a watcher reports the earlier save after the later one arrived' + (settings ? ' with newer settings' : ''), async (t) => {
  const { net, a, b } = await sharedOnce(t);
  b.start();
  await b.pc.sync.core.looked;
  const { end, passed } = pastFile(t, b.pc);
  meet(net, a.pc, b.pc);
  await passed.passed; // The scan is past this file. The watcher will be first to notice the save.
  await a.pc.sync.core.looked;
  // Set both test clocks beyond the real ctime so the mtime marks the actual save, not the late notification.
  const at = Date.now() + 60_000;
  for (const one of [a, b]) one.pc.h.clock.advance(at - one.pc.h.clock.now());
  b.save('earlier on B', 0);
  for (const one of [a, b]) one.pc.h.clock.advance(5 * 60_000);
  a.save('later on A', 0);
  await a.pc.sync.core.kinds.get('file')!.refresh!((...args) => { void a.pc.sync.core.touch(...args); });
  await waiting(a.pc, b.pc);
  if (settings) {
    a.pc.h.services.settings.update({ profile: { name: 'After edit' } } as never);
    await until(() => b.store.current.profile.name === 'After edit');
    assert.equal(b.store.current.profile.name, 'After edit');
  }
  b.saved(); // a late notification: the clock has already seen A's other changes
  b.pc.h.clock.advance(5 * 60_000);
  await until(() => b.line()?.by === b.pc.id);
  const earlier = b.line()!;
  end.open();
  await b.pc.sync.core.looked;
  await settled();
  assert.equal(earlier.at, b.pc.h.clock.now() - 10 * 60_000);
  assert.deepEqual([a.text(), b.text()], ['later on A', 'later on A']);
});

for (const how of ['copy', 'rename', 'offline copy']) test(`a later ${how} with an old modification time survives the earlier save`, async (t) => {
  const { net, a, b } = await sharedOnce(t);
  const offline = how === 'offline copy';
  if (!offline) { b.start(); await b.pc.sync.core.looked; }
  // With the rig's clock five minutes behind the disk, A's version cannot be dated in the future.
  const earlier = Date.now() - 300_000;
  for (const one of [a, b]) one.pc.h.clock.advance(earlier - one.pc.h.clock.now());
  a.save('earlier on A', 0);
  await a.pc.sync.core.kinds.get('file')!.refresh!((...args) => { void a.pc.sync.core.touch(...args); });
  await until(() => a.line()?.at === earlier);
  assert.equal(a.line()?.at, earlier);
  for (const one of [a, b]) one.pc.h.clock.advance(300_000);
  if (how === 'rename') b.replace();
  else b.save('draft', -1440);
  if (offline) { b.start(); await b.pc.sync.core.looked; }
  else b.saved();
  await until(() => b.line()?.by === b.pc.id);
  assert.ok(b.line()!.at > earlier && b.line()!.at <= b.pc.h.clock.now());
  meet(net, a.pc, b.pc);
  await until(() => a.text() === 'draft');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['draft', 'draft']);
});

for (const heard of [true, false]) test(`a deletion ${heard ? 'heard during' : 'found only at the end of'} a scan does not erase another PC’s later save`, async (t) => {
  const { net, a, b } = await sharedOnce(t);
  b.start();
  await b.pc.sync.core.looked;
  const { end, passed, rescan } = pastFile(t, b.pc);
  meet(net, a.pc, b.pc);
  await passed.passed;
  await a.pc.sync.core.looked;
  b.remove();
  const removed = b.pc.h.clock.now();
  if (heard) b.saved();
  for (const one of [a, b]) one.pc.h.clock.advance(300_000);
  a.save('later on A', 0);
  await a.pc.sync.core.kinds.get('file')!.refresh!((...args) => { void a.pc.sync.core.touch(...args); });
  await waiting(a.pc, b.pc);
  b.pc.h.clock.advance(300_000);
  if (!heard) await rescan((...args) => { void b.pc.sync.core.touch(...args); });
  await until(() => !!b.line()?.gone);
  assert.ok(b.line()?.gone);
  if (heard) assert.equal(b.line()?.at, removed);
  end.open();
  await b.pc.sync.core.looked;
  await until(() => b.text() === 'later on A');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['later on A', 'later on A']);
});

test('a live save after seeing the other PC’s settings keeps that clock, even during a slow scan', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  b.start();
  await b.pc.sync.core.looked;
  const { end, passed } = pastFile(t, b.pc);
  for (const name of ['One', 'Two', 'Three']) a.pc.h.services.settings.update({ profile: { name } } as never);
  meet(net, a.pc, b.pc);
  await passed.passed;
  await a.pc.sync.core.looked;
  await until(() => b.store.current.profile.name === 'Three');
  assert.equal(b.store.current.profile.name, 'Three');
  for (const one of [a, b]) one.pc.h.clock.advance(60_000);
  a.save('earlier on A', 0);
  await a.pc.sync.core.kinds.get('file')!.refresh!((...args) => { void a.pc.sync.core.touch(...args); });
  await waiting(a.pc, b.pc);
  for (const one of [a, b]) one.pc.h.clock.advance(5 * 60_000);
  b.save('later on B', 0);
  b.saved();
  await until(() => b.line()?.by === b.pc.id);
  assert.equal(b.line()?.by, b.pc.id, 'the watcher already indexed the save');
  end.open();
  await b.pc.sync.core.looked;
  await until(() => a.text() === 'later on B');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['later on B', 'later on B']);
});

test('a file saved here while Autark was closed stays against an older change that arrives before it was looked at', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  a.save('changed there', 0);
  a.start();
  await a.pc.sync.core.looked; // noted as it was saved, like on a PC that runs
  for (const one of [a, b]) one.pc.h.clock.advance(3_600_000);
  b.save('saved here later', -10);
  const end = gate();
  b.start(end.passed);
  meet(net, a.pc, b.pc);
  await waiting(a.pc, b.pc);
  assert.equal(b.text(), 'saved here later');
  end.open();
  await until(() => a.text() === 'saved here later');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['saved here later', 'saved here later']);
});

test('two offline edits: the higher local logical time still wins even with an older filesystem timestamp', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  a.save('changed there', 0);
  a.start();
  await a.pc.sync.core.looked;
  b.save('local version', -10);
  const end = gate();
  b.pc.sync.core.feed.put('file', 'data:memory/notes/removed.md', { l: 100, at: b.pc.h.clock.now(), by: b.pc.id, gone: true });
  b.start(end.passed);
  meet(net, a.pc, b.pc);
  await waiting(a.pc, b.pc);
  assert.equal(b.text(), 'local version');
  end.open();
  await until(() => a.text() === 'local version');
  assert.deepEqual([a.text(), b.text()], ['local version', 'local version']);
});

test('an offline deletion does not overwrite a newer change from the other PC', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  a.pc.h.clock.advance(3_600_000);
  a.save('changed there', 0);
  a.start();
  await a.pc.sync.core.looked;
  a.pc.h.services.settings.update({ profile: { name: 'After edit' } } as never);
  b.remove();
  // An unrelated local change says nothing about when this file disappeared.
  b.pc.sync.core.feed.put('file', 'data:memory/notes/other.md', { l: 100, at: b.pc.h.clock.now(), by: b.pc.id, gone: true });
  const end = gate();
  b.start(end.passed);
  meet(net, a.pc, b.pc);
  await waiting(a.pc, b.pc);
  await until(() => b.store.current.profile.name === 'After edit');
  assert.equal(b.store.current.profile.name, 'After edit');
  assert.equal(b.text(), undefined);
  end.open();
  await until(() => b.text() === 'changed there');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['changed there', 'changed there']);
});

test('a later link does not give a queued scan the time of a setting that already came from A', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  a.pc.h.clock.advance(3_600_000);
  a.save('changed there', 0);
  a.start();
  await a.pc.sync.core.looked;
  a.pc.h.services.settings.update({ profile: { name: 'After edit' } } as never);

  const scanned = gate(), end = gate();
  const c = makePc(net, 'dev_c');
  t.after(() => { end.open(); c.detach(); });
  net.part(a.pc, c);
  b.pc.restart(undefined, [
    filesKind(b.pc.h.services, { tap: () => () => {} }),
    slow('home', { late: true, keys: () => [], refresh: () => { scanned.open(); return end.passed; } }),
  ]);
  await scanned.passed; // The startup scan already passed the unchanged file. A's scan will find its removal.
  b.remove();
  meet(net, a.pc, b.pc);
  await waiting(a.pc, b.pc);
  await until(() => b.store.current.profile.name === 'After edit');
  assert.equal(b.store.current.profile.name, 'After edit');
  link(b.pc, c);
  await b.pc.sync.core.ready;
  end.open();
  await b.pc.sync.core.looked;
  await until(() => b.text() === 'changed there');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['changed there', 'changed there']);
});

test('a file deleted here while Autark was closed goes on the other PC too when nothing changed it there', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  b.remove();
  const end = gate();
  b.start(end.passed);
  net.calls.length = 0;
  meet(net, a.pc, b.pc);
  await ordinary(a.pc, b.pc);
  assert.deepEqual([a.text(), b.text()], ['as it was', undefined], 'it does not come back while nobody looked');
  end.open();
  await until(() => a.text() === undefined);
  await settled();
  assert.deepEqual([a.text(), b.text()], [undefined, undefined]);
});

test('ordinary settings overtake more files than fit in retries; all files arrive even after restarting mid-scan', async (t) => {
  const net = new Net();
  const end = gate();
  const a = makePc(net, 'dev_a', { pageSize: 2 });
  const b = makePc(net, 'dev_b', { pageSize: 2 });
  t.after(() => { a.detach(); b.detach(); end.open(); });
  withSettings(a, { profile: { name: 'Owner' } });
  const store = withSettings(b, { profile: { name: 'Owner' } });
  const keys = Array.from({ length: 49 }, (_, n) => `data:prompts/${n}.md`);
  const written = new Set<string>();
  const take = slow('file', {
    late: true, keys: () => [...written], has: (key) => written.has(key),
    write: async (key) => { written.add(key); return true; },
  });
  a.restart(undefined, [slow('file', { late: true, keys: () => keys })]);
  b.restart(undefined, [{ ...take, refresh: () => end.passed }]);
  await a.sync.core.looked;
  link(a, b);
  await ordinary(a, b);
  await waiting(a, b);
  a.h.services.settings.update({ profile: { name: 'After files' } } as never);
  await until(() => store.current.profile.name === 'After files');
  assert.equal(store.current.profile.name, 'After files');
  assert.equal(written.size, 0);
  assert.equal(new KvRepo(b.h.db).get<{ partial?: true }>(POSITION_NS, a.id)?.partial, true);
  net.part(a, b);
  b.restart(undefined, [take]);
  meet(net, a, b);
  await until(() => written.size === keys.length);
  assert.deepEqual(written, new Set(keys));
  assert.equal(new KvRepo(b.h.db).list(POSITION_NS, 'scan/').length, 0);
});

test('only what is read through many files is looked through late: logins, secrets and browser sign-ins are not', async (t) => {
  const pc = makePc(new Net(), 'dev_a');
  const folders = withFolders(pc);
  const store = withSettings(pc, { profile: { name: 'Owner' } });
  t.after(() => { pc.detach(); folders.done(); });
  withAccounts(pc);
  Object.assign(pc.h.services, { secrets: {} });
  Object.assign(pc.h.services.host, { decrypt: () => { throw new Error('no sealed data in this test'); } });
  const { kinds } = pc.restart().core;
  for (const name of ['file', 'home', 'logins', 'secrets', 'browser']) assert.ok(kinds.has(name), name);
  for (const kind of kinds.values()) assert.equal(kind.late === true, ['file', 'home'].includes(kind.name), kind.name);
});

for (const locked of [false, true]) test('a removal acknowledged during the scan survives pruning' + (locked ? ', a locked file and a restart' : ''), async (t) => {
  const { net, a, b } = await sharedOnce(t);
  a.remove();
  a.start();
  await a.pc.sync.core.looked;
  const removed = a.line();
  assert.ok(removed?.gone);
  assert.ok(removed.at > 0 && removed.at < 1, 'above a missing file even on an older receiver, below a save');

  const end = gate();
  const files = filesKind(b.pc.h.services, { tap: () => () => {} });
  let attempts = 0;
  b.pc.restart(undefined, [{
    ...files, refresh: async (changed) => { await end.passed; await files.refresh!(changed); },
    drop: (key, ctx) => {
      if (locked) { attempts++; throw new Error('in use'); }
      return files.drop(key, ctx);
    },
  }]);
  meet(net, a.pc, b.pc);
  await ordinary(a.pc, b.pc);
  assert.ok(net.calls.some(({ from, to, method, params }) => from === a.pc.id && to === b.pc.id && method === 'rows'
    && (params as Page).rows.some((row) => row.k === 'file' && row.id === removed.id && row.s === null)), 'B received the removal');
  const ack = new KvRepo(a.pc.h.db).get<Has>(HAS_NS, String(b.pc.device.n));
  assert.ok(ack && ack.after >= removed.seq, 'A saw B acknowledge the removal');
  assert.equal(ack.holding, true, 'the acknowledgement did not say the file was applied');
  assert.equal(b.text(), 'as it was', 'the file scan still holds the removal back');

  // The newest line never leaves. Put another one behind the removal before running retention.
  a.pc.h.services.settings.update({ profile: { name: 'After removal' } } as never);
  assert.ok(a.pc.sync.core.feed.latest() > removed.seq);
  const detected = a.pc.h.clock.now();
  pruneGone(a.pc.h.db, a.pc.numbers, detected + KEEP_GONE_MS);
  assert.ok(a.line()?.gone, 'the undated removal stays a full month from detection');
  pruneGone(a.pc.h.db, a.pc.numbers, detected + KEEP_GONE_MS + 1);
  assert.equal(a.line(), undefined);
  end.open();
  await b.pc.sync.core.looked;
  assert.ok(await b.pc.sync.core.pull(a.pc.id));
  assert.equal(new KvRepo(a.pc.h.db).get<Has>(HAS_NS, String(b.pc.device.n))?.holding, undefined);
  if (locked) {
    assert.ok(attempts > 0);
    assert.equal(b.text(), 'as it was');
    net.part(a.pc, b.pc);
    b.start();
    meet(net, a.pc, b.pc);
    await b.pc.sync.core.looked;
    assert.ok(await b.pc.sync.core.pull(a.pc.id));
  }
  await settled();
  assert.deepEqual([a.text(), b.text()], [undefined, undefined]);
  assert.equal(b.line()?.at, removed.at, 'same version after forwarding, storage and replay');
});

test('a pending removal only fills an absent answer for the same two people, lists and file', (t) => {
  const pc = makePc(new Net(), 'dev_b');
  t.after(() => pc.detach());
  const kv = new KvRepo(pc.h.db);
  const id = 'data:' + REL;
  const row = { k: 'file', id, s: null, by: 'dev_a', at: 1, l: 1 };
  const page: Page = { rows: [], next: 2, more: false, epoch: 'one', who: ['p:ceo', 'p:ceo'] };
  const ask = (change: Partial<Page>, moved = 'old') => afterFiles(kv, 'dev_a', { ...page, ...change }, moved, [['file', id]], false);
  const position = { after: 2, epoch: page.epoch, retry: [], first: false };
  ask({ rows: [row] }).save(position, 1, 10, [], [['file', id]]);
  assert.deepEqual(ask({}).rows, [row]);
  assert.deepEqual(ask({ epoch: 'two' }).rows, []);
  assert.deepEqual(ask({ who: ['q:ceo', 'p:ceo'] }).rows, []);
  assert.deepEqual(ask({}, 'new').rows, []);
  assert.deepEqual(ask({ skipped: [['file', id]] }).rows, []);
  assert.deepEqual(ask({ skipped: [['memory-links', '2:sha:' + id]] }).rows, []);
  assert.deepEqual(ask({ skipped: [['memory-links', '2f:' + 'a'.repeat(64) + ':' + id]] }).rows, []);
  const fresh = { ...row, s: { sha: 'saved again', size: 2 }, l: 2 };
  const answer = ask({ rows: [fresh] });
  assert.deepEqual(answer.rows, [fresh]);
  answer.save(position, 2, 10, [], []);
  assert.deepEqual(ask({}).rows, []);
});

test('a later link to C does not keep files from A waiting after B finished the scan for A', async (t) => {
  const net = new Net();
  const first = gate(), next = gate();
  const key = 'data:prompts/a.md';
  const written = new Set<string>();
  let scans = 0;
  const a = makePc(net, 'dev_a', { more: [slow('file', { late: true, keys: () => [key] })] });
  const b = makePc(net, 'dev_b', { more: [slow('file', {
    late: true, keys: () => [...written], has: (id) => written.has(id),
    refresh: () => {
      if (++scans === 1) return Promise.resolve(); // startup
      return scans === 2 ? first.passed : next.passed;
    },
    write: async (id) => { written.add(id); return true; },
  })] });
  const c = makePc(net, 'dev_c');
  t.after(() => { first.open(); next.open(); a.detach(); b.detach(); c.detach(); });
  net.part(a, c); // C cannot bring the file from A.
  await Promise.all([a.sync.core.looked, b.sync.core.looked, c.sync.core.looked]);
  link(a, b);
  await ordinary(a, b);
  await waiting(a, b);
  let finished = false;
  const pulled = b.sync.core.pull(a.id).then((ok) => { finished = true; return ok; });
  const seen: boolean[] = [];
  b.sync.core.onPulled((id) => { if (id === a.id) seen.push(written.has(key)); });
  await ordinary(a, b);
  assert.equal(finished, false);
  assert.deepEqual(seen, []);
  assert.equal(scans, 2);
  link(b, c);
  await b.sync.core.ready; // The scan for C is queued behind the scan for A.
  assert.equal(scans, 2);
  assert.equal(written.size, 0);
  first.open();
  await until(() => scans === 3 && written.has(key), 3000);
  assert.equal(scans, 3);
  assert.ok(written.has(key), 'the file from A arrives while the scan for C is still blocked');
  assert.ok(await pulled);
  assert.ok(seen.length && seen.every(Boolean), 'every completion saw the file');
});

test('a permanently unwritable file does not take every turn from a later file', async (t) => {
  const net = new Net();
  const end = gate();
  const keys = ['data:prompts/first.md', 'data:prompts/second.md'];
  const written = new Set<string>();
  const a = makePc(net, 'dev_a', { pageSize: 1, more: [slow('file', { late: true, keys: () => keys })] });
  const b = makePc(net, 'dev_b', { pageSize: 1, more: [slow('file', {
    late: true, keys: () => [...written], has: (id) => written.has(id), refresh: () => end.passed,
    write: async (id) => {
      if (id === keys[0]) throw new Error('not writable');
      written.add(id);
      return true;
    },
  })] });
  t.after(() => { end.open(); a.detach(); b.detach(); });
  await a.sync.core.looked;
  link(a, b);
  await ordinary(a, b);
  await waiting(a, b);
  end.open();
  await b.sync.core.looked;
  for (let i = 0; i < 3; i++) assert.ok(await b.sync.core.pull(a.id));
  assert.deepEqual([...written], [keys[1]]);
});
