// Real data files on two PCs whose lines arrive before the look through the files is over (devices/sync/looks.ts, pull.ts):
// which copy stands in the end when both had the file before they met, when it was saved here while Autark was closed, and
// when it was deleted here meanwhile and changed on the other PC. And which kinds are looked through that late at all.
// Owns: these assertions. Never: how a pull waits for a look (sync-looks.test.ts) or a real folder watcher.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { filesKind } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { gate, link, makePc, Net, type Pc } from './sync-net.ts';
import { settled, until, withFolders, withSettings } from './sync-kinds-rig.ts';

const REL = 'memory/notes/a.md';

/** A PC with a data folder; `start` starts its sync (again), its look through the files standing until `wait` ends. */
function withFile(t: TestContext, net: Net, id: string) {
  const pc: Pc = makePc(net, id);
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: id } });
  pc.detach();
  t.after(() => { pc.detach(); folders.done(); });
  const file = path.join(folders.data, ...REL.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  return {
    pc,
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
  await b.pc.sync.core.ready;
  await new Promise((go) => { setTimeout(go, 50); });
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
  await until(() => (b.line()?.l ?? 0) > 0);
  assert.equal(b.text(), 'saved here later');
  end.open();
  await until(() => a.text() === 'saved here later');
  await settled();
  assert.deepEqual([a.text(), b.text()], ['saved here later', 'saved here later']);
});

test('a file deleted here while Autark was closed and changed on the other PC comes back with that change; nothing is lost', async (t) => {
  const { net, a, b } = await sharedOnce(t);
  a.save('changed there', -30);
  b.remove();
  const end = gate();
  b.start(end.passed);
  meet(net, a.pc, b.pc);
  await until(() => b.text() !== undefined);
  end.open();
  await b.pc.sync.core.looked;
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
  await until(() => net.calls.some((call) => call.from === b.pc.id && call.method === PULL_METHOD));
  await new Promise((go) => { setTimeout(go, 50); });
  assert.deepEqual([a.text(), b.text()], ['as it was', undefined], 'it does not come back while nobody looked');
  end.open();
  await until(() => a.text() === undefined);
  await settled();
  assert.deepEqual([a.text(), b.text()], [undefined, undefined]);
});

test('only what is read through many files is looked through late: logins, secrets and browser sign-ins are not', async (t) => {
  const pc = makePc(new Net(), 'dev_a');
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: 'Owner' } });
  t.after(() => { pc.detach(); folders.done(); });
  const { kinds } = pc.restart().core;
  assert.ok(kinds.has('file') && kinds.has('logins'), [...kinds.keys()].join(' '));
  for (const kind of kinds.values()) assert.equal(kind.late === true, ['file', 'home'].includes(kind.name), kind.name);
});
