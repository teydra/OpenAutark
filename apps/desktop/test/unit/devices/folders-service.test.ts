// Synced folders over the sync itself (devices/folders/service.ts, sync/kinds/folders.ts): several devices of the fake mesh,
// each with its own database, data folder and real folder on disk. Throwaway folders only.

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { foldersOf, type FolderSync } from '../../../src/runtime/devices/folders/service.ts';
import { OWN } from '../../../src/runtime/devices/folders/source.ts';
import { FOLDER_METHOD } from '../../../src/runtime/devices/sync/kinds/folders.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Net, link, makePc, relink, settle, type Pc } from './sync-net.ts';

let tick = Date.UTC(2026, 0, 2);
const PIECE = 1024 * 1024;

/** A device with a data folder of its own and a place for the synced folder. */
class Device {
  readonly pc: Pc;
  readonly dir: string;
  readonly root: string;
  constructor(net: Net, dir: string, id: string, options: { old?: boolean } = {}) {
    this.dir = path.join(dir, id);
    this.root = path.join(this.dir, 'notes');
    mkdirSync(this.dir);
    this.pc = makePc(net, id, { kinds: { folders: { everyMs: 60_000, settleMs: 40 } } });
    if (!options.old) this.update();
  }
  /** The app that knows synced folders starts here (the rig's harness has no folders of its own). */
  update(): void {
    const data = path.join(this.dir, 'data');
    this.pc.h.services.paths = { data, workspace: path.join(data, 'workspace'), accounts: path.join(data, 'accounts'), temp: path.join(data, 'tmp') } as RuntimeServices['paths'];
    for (const one of ['workspace', 'accounts', 'tmp']) mkdirSync(path.join(data, one), { recursive: true });
    this.pc.restart();
  }
  get id(): string { return this.pc.id; }
  get folders(): FolderSync { return foldersOf(this.pc.h.services); }
  get engines() { return [...this.folders['engines'].values()]; }
  file(rel: string): string { return path.join(this.root, rel); }
  /** Writes a file whose own time is long past, so it counts as finished. */
  write(rel: string, text: string | Buffer): this {
    mkdirSync(path.dirname(this.file(rel)), { recursive: true });
    writeFileSync(this.file(rel), text);
    tick += 60_000;
    utimesSync(this.file(rel), tick / 1000, tick / 1000);
    return this;
  }
  remove(rel: string): this { rmSync(this.file(rel)); return this; }
  read(rel: string): string | undefined { return existsSync(this.file(rel)) ? readFileSync(this.file(rel), 'utf8') : undefined; }
  tree(): Record<string, string> { return treeOf(this.root); }
  conflicts(): string[] { return this.folders.list().flatMap((folder) => folder.conflicts.map((one) => one.path)); }
}

/** Every file below a folder with its content's hash, without what the sync keeps for itself. */
function treeOf(root: string): Record<string, string> {
  if (!existsSync(root)) return {};
  return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((rel) => !rel.startsWith(OWN)).sort().map((rel) => [rel, createHash('sha256').update(readFileSync(path.join(root, rel))).digest('hex')]));
}

/** Until nothing moves any more: every folder was looked at anew four times and all of it stayed the same. */
async function calm(...devices: Device[]): Promise<void> {
  let last = '';
  for (let same = 0, rounds = 0; same < 4; rounds++) {
    assert.ok(rounds < 300, 'it never comes to rest');
    await settle();
    for (const device of devices) { await device.folders['turn']; for (const engine of device.engines) engine.look(); }
    await sleep(40);
    for (const device of devices) for (const engine of device.engines) await engine['queue'];
    await settle();
    const state = JSON.stringify(devices.map((device) => [device.tree(), device.folders.list(), device.pc.h.db.all('SELECT * FROM folder_files ORDER BY folder, member, rel')]));
    same = state === last ? same + 1 : 0;
    last = state;
  }
}

/** Devices of one person, all linked with each other. */
function mesh(t: TestContext, ...ids: string[]): { net: Net; dir: string; all: Device[]; add: (id: string, options?: { old?: boolean }) => Device } {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'folders-service-')));
  const net = new Net();
  const all: Device[] = [];
  const add = (id: string, options?: { old?: boolean }) => {
    const device = new Device(net, dir, id, options);
    for (const other of all) link(other.pc, device.pc);
    all.push(device);
    return device;
  };
  for (const id of ids) add(id);
  t.after(async () => {
    for (const device of all) { device.pc.detach(); if (device.pc.h.services.paths) await device.folders['turn']; }
    await settle();
    for (const device of all) device.pc.h.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { net, dir, all, add };
}
const places = (...devices: Device[]) => devices.map((device) => ({ device: device.id, path: device.root }));
const pieces = (net: Net) => net.calls.filter((call) => call.method === FOLDER_METHOD && (call.params as { op?: string }).op === 'piece');
const code = (wanted: string) => (error: unknown) => { assert.equal((error as { code?: string }).code, wanted, String(error)); return true; };
const down = (net: Net) => { net.up = false; for (const pc of net.pcs.values()) for (const id of net.pcs.keys()) if (id !== pc.id) pc.sync.core.offline(id); };
const up = (net: Net) => { net.up = true; relink(net); };

test('edits on both sides while apart: after the reconnect both hold the same, only what differs travelled, and nothing was overwritten', async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  const big = randomBytes(2 * PIECE + 10);
  a.write('big.bin', big).write('plan.md', 'one').write('deep/er/list.txt', 'a list').write('both.md', 'common');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  assert.deepEqual(b.tree(), a.tree());
  assert.equal(Object.keys(b.tree()).length, 4);
  assert.equal(pieces(net).length, 6, 'three pieces of the big file, one of each small one');

  down(net);
  net.calls.length = 0;
  a.write('plan.md', 'two').write('both.md', 'from a').write('new-a.txt', 'made on a');
  b.write('both.md', 'from b').write('new-b.txt', 'made on b').remove('deep/er/list.txt');
  await calm(a, b);
  assert.equal(a.read('both.md'), 'from a');
  assert.equal(b.read('both.md'), 'from b');
  up(net);
  await calm(a, b);
  assert.equal(a.read('both.md'), 'from a');
  assert.equal(b.read('both.md'), 'from b');
  const without = (tree: Record<string, string>) => { const { 'both.md': _, ...rest } = tree; return rest; };
  assert.deepEqual(without(a.tree()), without(b.tree()));
  assert.deepEqual(Object.keys(a.tree()), ['big.bin', 'both.md', 'new-a.txt', 'new-b.txt', 'plan.md']);
  assert.equal(b.read('plan.md'), 'two');
  assert.equal(pieces(net).length, 3, 'plan.md, new-a.txt and new-b.txt; the big file stayed where it was');

  for (const device of [a, b]) {
    const [folder] = device.folders.list();
    assert.equal(folder.id, id);
    assert.equal(folder.conflictCount, 1);
    assert.deepEqual(folder.conflicts[0].versions.map((one) => [one.devices, one.size]).sort(), [[['a'], 6], [['b'], 6]]);
    assert.deepEqual(folder.members.map((one) => [one.name, one.waiting, one.hold]).sort(), [['a', 0, undefined], ['b', 0, undefined]]);
  }
  // b decides for a's version: a does it, b's own goes to its trash.
  const [shown] = b.folders.list()[0].conflicts;
  await b.folders.settle({ folder: id, path: 'both.md', shown: shown.shown, keep: shown.versions.find((one) => one.devices[0] === 'a')!.keep });
  await calm(a, b);
  assert.deepEqual(a.tree(), b.tree());
  assert.equal(b.read('both.md'), 'from a');
  assert.ok(readdirSync(b.file(`${OWN}/trash`), { recursive: true, withFileTypes: true }).some((one) => one.isFile() && readFileSync(path.join(one.parentPath, one.name), 'utf8') === 'from b'));
});

test('three devices: two decide differently while apart, and it is a conflict again until one decision reaches all', async (t) => {
  const { net, all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('plan.md', 'common');
  const id = await b.folders.set({ name: 'Notes', places: places(a, b, c) });
  await calm(a, b, c);
  down(net);
  a.write('plan.md', 'from a');
  b.write('plan.md', 'from b');
  await calm(a, b, c);
  up(net);
  await calm(a, b, c);
  assert.deepEqual([a.conflicts(), b.conflicts(), c.conflicts()], [['plan.md'], ['plan.md'], ['plan.md']]);
  assert.equal(c.read('plan.md'), 'common', 'a third one keeps what it has until it is decided');

  const keep = (device: Device, whose: string) => { const [one] = device.folders.list()[0].conflicts; return { folder: id, path: one.path, shown: one.shown, keep: one.versions.find((version) => version.devices.includes(whose))!.keep }; };
  const [forA, forB] = [keep(a, 'a'), keep(b, 'b')];
  down(net);
  await a.folders.settle(forA);
  await b.folders.settle(forB);
  await calm(a, b, c);
  up(net);
  await calm(a, b, c);
  assert.deepEqual([a.read('plan.md'), b.read('plan.md')], ['from a', 'from b']);
  assert.deepEqual(a.conflicts(), ['plan.md']);
  // What was shown before counts no more, and says so.
  await assert.rejects(c.folders.settle({ ...forA }), code('conflict'));
  // c decides for both: the second gets a name of its own, everywhere.
  await c.folders.settle({ ...keep(c, 'a'), keep: 'both' });
  await calm(a, b, c);
  assert.deepEqual([b.tree(), c.tree()], [a.tree(), a.tree()]);
  assert.equal(Object.keys(a.tree()).length, 2);
  assert.deepEqual(Object.keys(a.tree()).map((rel) => a.read(rel)).sort(), ['from a', 'from b']);
  assert.deepEqual(a.conflicts(), []);
});

test('a place is refused where nothing may be synced, and then nothing is made anywhere', async (t) => {
  const { net, dir, all: [a, b] } = mesh(t, 'a', 'b');
  const set = (at: string, more: object = {}) => a.folders.set({ name: 'Notes', places: [{ device: 'a', path: a.root }, { device: 'b', path: at }], ...more });
  const data = b.pc.h.services.paths.data;
  for (const at of [data, path.join(data, 'accounts'), path.join(data, 'new'), b.dir, path.parse(dir).root, 'notes', '', path.join(b.dir, 'no', 'notes')]) await assert.rejects(set(at), code('bad_request'), at);
  writeFileSync(path.join(b.dir, 'file'), 'x');
  await assert.rejects(set(path.join(b.dir, 'file')), code('bad_request'));
  await assert.rejects(a.folders.set({ name: 'Notes', places: places(a) }), code('bad_request'));
  await assert.rejects(a.folders.set({ name: 'Notes', places: places(a, a) }), code('bad_request'));
  await assert.rejects(a.folders.set({ name: ' ', places: places(a, b) }), code('bad_request'));
  await assert.rejects(a.folders.set({ folder: '0'.repeat(16), places: places(a, b) }), code('not_found'));
  // An agent needs the right to write there, on the device itself.
  b.pc.h.services.security = { check: () => 'ask' } as unknown as RuntimeServices['security'];
  await assert.rejects(set(b.root, { agentId: 'agt_1' }), code('forbidden'));
  b.pc.h.services.security = { check: () => { throw new Error('a person is asked'); } } as unknown as RuntimeServices['security'];
  await assert.rejects(set(b.root, { agentId: 'agt_1' }), code('forbidden'));
  net.up = false;
  await assert.rejects(set(b.root), code('unavailable'));
  net.up = true;
  assert.ok(!existsSync(a.root) && !existsSync(b.root));
  assert.deepEqual(a.folders.list(), []);

  await set(b.root);
  await calm(a, b);
  // Over, in or around a folder that is synced already.
  mkdirSync(path.join(a.dir, 'other'));
  mkdirSync(b.file('in'));
  for (const at of [b.root, b.file('in')]) await assert.rejects(a.folders.set({ name: 'Other', places: [{ device: 'a', path: path.join(a.dir, 'other') }, { device: 'b', path: at }] }), code('bad_request'), at);
  assert.equal(a.folders.list().length, 1);
});

test('ending leaves every file: one device goes and the others go on, below two the folder ends; set up again, nothing is lost', async (t) => {
  const { all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('plan.md', 'one').write('old.md', 'old');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b, c) });
  await calm(a, b, c);
  await a.folders.end(id, 'c');
  await calm(a, b, c);
  for (const device of [a, b, c]) assert.deepEqual(device.folders.list()[0].members.map((one) => one.name).sort(), ['a', 'b'], 'c still shows the folder of the other two');
  assert.equal(c.engines.length, 0);
  a.write('plan.md', 'two').remove('old.md');
  c.write('plan.md', 'on its own');
  await calm(a, b, c);
  assert.deepEqual([b.read('plan.md'), b.read('old.md')], ['two', undefined]);
  assert.deepEqual([c.read('plan.md'), c.read('old.md')], ['on its own', 'old']);
  assert.deepEqual(b.conflicts(), []);
  await assert.rejects(a.folders.end(id, 'c'), code('not_found'));

  // c comes back with what it has: linked as for the first time, so nothing of it counts as deleted or newer.
  await b.folders.set({ folder: id, places: places(c) });
  await calm(a, b, c);
  assert.deepEqual([a.read('old.md'), b.read('old.md')], ['old', 'old']);
  assert.deepEqual([a.conflicts(), c.read('plan.md'), a.read('plan.md')], [['plan.md'], 'on its own', 'two']);

  await c.folders.end(id, 'b');
  await c.folders.end(id, 'a');
  await calm(a, b, c);
  for (const device of [a, b, c]) {
    assert.deepEqual(device.folders.list(), []);
    assert.equal(device.engines.length, 0);
    assert.equal(Object.keys(device.tree()).length, 2);
    assert.equal(device.pc.h.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM folder_files')!.n, 0);
  }
});

test('an app that learns synced folders later gets all of them, and one that was off takes up what happened meanwhile', async (t) => {
  const { net, all: [a, b], add } = mesh(t, 'a', 'b');
  const c = add('c', { old: true });
  a.write('plan.md', 'one');
  await assert.rejects(a.folders.set({ name: 'Notes', places: places(a, c) }), (error: Error) => /update it first/.test(error.message));
  const id = await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  c.update();
  relink(net);
  await calm(a, b, c);
  assert.deepEqual(c.folders.list().map((folder) => [folder.id, folder.members.map((one) => one.files)]), [[id, [1, 1]]]);
  await c.folders.set({ folder: id, places: places(c) });
  await calm(a, b, c);
  assert.equal(c.read('plan.md'), 'one');

  b.pc.detach();
  net.part(a.pc, b.pc);
  net.part(b.pc, c.pc);
  await b.folders['turn'];
  assert.equal(b.engines.length, 0, 'nothing runs while the app is off');
  a.write('plan.md', 'two').write('more.md', 'more');
  b.write('mine.md', 'mine');
  await calm(a, c);
  assert.equal(b.read('plan.md'), 'one');
  net.together(a.pc, b.pc);
  net.together(b.pc, c.pc);
  b.pc.restart();
  relink(net);
  await calm(a, b, c);
  assert.deepEqual([b.tree(), c.tree()], [a.tree(), a.tree()]);
  assert.deepEqual(Object.keys(a.tree()), ['mine.md', 'more.md', 'plan.md']);
  assert.equal(b.read('plan.md'), 'two');
  assert.deepEqual(a.conflicts(), []);
});

test('a device that leaves the company leaves its folders; its files stay, and the others go on', async (t) => {
  const { all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: places(a, b, c) });
  await calm(a, b, c);
  for (const device of [a, b]) {
    device.pc.repo.patch('c', { status: 'revoked', revokedAt: 1 });
    device.pc.numbers.put({ list: 'devices', entry: { ...c.pc.device, removedAt: 1 } });
  }
  a.write('plan.md', 'two').write('new.md', 'new');
  await calm(a, b);
  assert.deepEqual(a.folders.list()[0].members.map((one) => one.name).sort(), ['a', 'b']);
  assert.deepEqual([b.read('plan.md'), b.read('new.md')], ['two', 'new']);
  assert.deepEqual(a.conflicts(), []);
  assert.equal(c.read('plan.md'), 'one');
  assert.equal(c.read('new.md'), undefined);
});

test('what a folder holds goes only to a device with a part in it, and to nobody else\'s PC', async (t) => {
  const { net, dir, all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  const other = new Device(net, dir, 'other');
  link(a.pc, other.pc, 'per_2');
  t.after(async () => { other.pc.detach(); await other.folders['turn']; other.pc.h.db.close(); });
  a.write('plan.md', 'one');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  const member = a.folders.list()[0].members.find((one) => one.device === 'a')!.id;
  const ask = { op: 'piece', folder: id, member, sha: a.tree()['plan.md'], offset: 0 };
  assert.equal(Buffer.from((await b.pc.h.services.devices.call('a', FOLDER_METHOD, ask) as { data: string }).data, 'base64').toString(), 'one');
  for (const from of [c, other]) for (const op of [ask, { op: 'settle', folder: id, path: 'plan.md', shown: 'x', keep: 'both' }]) await assert.rejects(from.pc.h.services.devices.call('a', FOLDER_METHOD, op), code('forbidden'));
  await assert.rejects(other.pc.h.services.devices.call('a', FOLDER_METHOD, { op: 'root', folder: id, path: path.join(a.dir, 'x'), make: true }), code('forbidden'));
  await assert.rejects(b.pc.h.services.devices.call('a', FOLDER_METHOD, { ...ask, sha: '../../secret' }), code('bad_request'));
  await settle();
  assert.deepEqual(other.folders.list(), [], 'another person\'s PC hears nothing of it');
  assert.equal(c.folders.list().length, 1, 'the person\'s own PC shows it');
});

test('two set-ups at once that give one device two places: one of them stays, on every device the same', async (t) => {
  const { net, all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('plan.md', 'one');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b, c);
  // Both reach c, but not each other.
  net.part(a.pc, b.pc);
  await Promise.all([a.folders.set({ folder: id, places: places(c) }), b.folders.set({ folder: id, places: places(c) })]);
  net.together(a.pc, b.pc);
  relink(net);
  await calm(a, b, c);
  for (const device of [a, b, c]) assert.deepEqual(device.folders.list()[0].members.map((one) => one.name).sort(), ['a', 'b', 'c'], device.id);
  assert.equal(c.engines.length, 1);
  assert.equal(c.read('plan.md'), 'one');
  b.write('plan.md', 'two');
  await calm(a, b, c);
  assert.deepEqual([a.read('plan.md'), c.read('plan.md')], ['two', 'two']);
});
