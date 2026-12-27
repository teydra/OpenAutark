// Real data files on two PCs whose lines arrive before the look through the files is over (devices/sync/looks.ts, pull.ts):
// which copy stands in the end when both had the file before they met, when it was saved here while Autark was closed, and
// when it was deleted here meanwhile and changed on the other PC. And which kinds are looked through that late at all.
// Owns: these assertions. Never: how a pull waits for a look (sync-looks.test.ts) or a real folder watcher.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
  return {
    pc, store,
    start: (wait: Promise<void> = Promise.resolve()) => {
      const files = filesKind(pc.h.services, { tap: () => () => {} });
      pc.restart(undefined, [{ ...files, refresh: async (changed) => { await wait; await files.refresh!(changed); } }]);
    },
    /** Saved `minutes` from the rig's now. */
    save: (text: string, minutes: number) => { writeFileSync(file, text); const at = pc.h.clock.now() / 1000 + minutes * 60; utimesSync(file, at, at); },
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
  assert.ok(await b.pc.sync.core.pull(a.pc.id));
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
  assert.ok(await b.sync.core.pull(a.id));
  await waiting(a, b);
  a.h.services.settings.update({ profile: { name: 'After files' } } as never);
  await until(() => store.current.profile.name === 'After files');
  assert.equal(store.current.profile.name, 'After files');
  assert.equal(written.size, 0);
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
  assert.ok(await b.pc.sync.core.pull(a.pc.id));
  assert.ok(net.calls.some(({ from, to, method, params }) => from === a.pc.id && to === b.pc.id && method === 'rows'
    && (params as Page).rows.some((row) => row.k === 'file' && row.id === removed.id && row.s === null)), 'B received the removal');
  const ack = new KvRepo(a.pc.h.db).get<Has>(HAS_NS, String(b.pc.device.n));
  assert.ok(ack && ack.after >= removed.seq, 'A saw B acknowledge the removal');
  assert.equal(b.text(), 'as it was', 'the file scan still holds the removal back');

  // The newest line never leaves. Put another one behind the removal before running retention.
  a.pc.h.services.settings.update({ profile: { name: 'After removal' } } as never);
  assert.ok(a.pc.sync.core.feed.latest() > removed.seq);
  pruneGone(a.pc.h.db, a.pc.numbers, removed.at + KEEP_GONE_MS + 1);
  assert.equal(a.line(), undefined);
  end.open();
  await b.pc.sync.core.looked;
  assert.ok(await b.pc.sync.core.pull(a.pc.id));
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
  assert.ok(await b.sync.core.pull(a.id));
  await waiting(a, b);
  assert.equal(scans, 2);
  link(b, c);
  await b.sync.core.ready; // The scan for C is queued behind the scan for A.
  assert.equal(scans, 2);
  assert.equal(written.size, 0);
  first.open();
  await until(() => scans === 3 && written.has(key), 3000);
  assert.equal(scans, 3);
  assert.ok(written.has(key), 'the file from A arrives while the scan for C is still blocked');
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
  assert.ok(await b.sync.core.pull(a.id));
  await waiting(a, b);
  end.open();
  await b.sync.core.looked;
  for (let i = 0; i < 3; i++) assert.ok(await b.sync.core.pull(a.id));
  assert.deepEqual([...written], [keys[1]]);
});
