// Synced folders over the sync itself (devices/folders/service.ts, sync/kinds/folders.ts): several devices of the fake mesh,
// each with its own database, data folder and real folder on disk (folders-rig.ts).

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SAID } from '../../../src/runtime/devices/folders/said.ts';
import { OWN } from '../../../src/runtime/devices/folders/source.ts';
import { MEMBERS } from '../../../src/runtime/devices/folders/store.ts';
import { FOLDER_METHOD } from '../../../src/runtime/devices/sync/kinds/folders.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { Device, PIECE, calm, code, down, mesh, pieces, places, until, up } from './folders-rig.ts';
import { link, relink, settle } from './sync-net.ts';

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
    const [folder] = await device.folders.list();
    assert.equal(folder.id, id);
    assert.equal(folder.conflictCount, 1);
    assert.deepEqual(folder.conflicts[0].versions.map((one) => [one.devices, one.size]).sort(), [[['a'], 6], [['b'], 6]]);
    assert.deepEqual(folder.members.map((one) => [one.name, one.waiting, one.hold]).sort(), [['a', 0, undefined], ['b', 0, undefined]]);
  }
  // b decides for a's version: a does it, b's own goes to its trash.
  const [shown] = (await b.folders.list())[0].conflicts;
  await b.folders.settle({ folder: id, path: 'both.md', shown: shown.shown, keep: shown.versions.find((one) => one.devices[0] === 'a')!.keep });
  await calm(a, b);
  assert.deepEqual(a.tree(), b.tree());
  assert.equal(b.read('both.md'), 'from a');
  assert.ok(readdirSync(b.file(`${OWN}/trash`), { recursive: true, withFileTypes: true }).some((one) => one.isFile() && readFileSync(path.join(one.parentPath, one.name), 'utf8') === 'from b'));
});

test('a conflict that changed since it was shown is refused once: the next look shows it anew, also in a folder whose count is kept', async (t) => {
  const { all: [a, b] } = mesh(t, 'a', 'b');
  a.write('plan.md', 'from a');
  b.write('plan.md', 'from b');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  const [old] = (await a.folders.one(id))!.conflicts;
  a.folders['counts']['kept'].get(id)!.until = Infinity; // as in a folder too big to be counted for every look
  b.write('plan.md', 'from b, later');
  await calm(a, b);
  assert.equal((await a.folders.one(id))!.conflicts[0].shown, old.shown);
  const keep = old.versions.find((one) => one.devices[0] === 'a')!.keep;
  await assert.rejects(a.folders.settle({ folder: id, path: 'plan.md', shown: old.shown, keep }), code('conflict'));
  const [anew] = (await a.folders.one(id))!.conflicts;
  assert.notEqual(anew.shown, old.shown);
  await a.folders.settle({ folder: id, path: 'plan.md', shown: anew.shown, keep });
  await calm(a, b);
  assert.equal(b.read('plan.md'), 'from a');
});
test('devices of one name are told apart by their number, wherever one picks between them', async (t) => {
  const { net, all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('both.md', 'common');
  await a.folders.set({ name: 'Notes', places: places(a, b, c) });
  await calm(a, b, c);
  for (const device of [a, b, c]) for (const [index, one] of [a, b].entries()) device.pc.h.services.db.run('UPDATE devices SET name = ?, n = ? WHERE id = ?', ['Laptop', index + 21, one.id]);
  down(net);
  a.write('both.md', 'from a'); b.write('both.md', 'from b, longer');
  await calm(a, b, c);
  up(net);
  await calm(a, b, c);
  for (const device of [a, b, c]) {
    const [folder] = await device.folders.list();
    assert.deepEqual(folder.members.map((one) => one.name).sort(), ['Laptop (21)', 'Laptop (22)', 'c'], device.id);
    const sizes = Object.fromEntries(folder.conflicts[0].versions.map((one) => [one.devices.join(), one.size]));
    assert.equal(sizes['Laptop (22)'], 14, JSON.stringify(sizes));
  }
});

test('a file saved just now reaches the others within seconds, at the set-up and later', async (t) => {
  const { all: [a, b] } = mesh(t, 'a', 'b');
  mkdirSync(a.root, { recursive: true });
  writeFileSync(a.file('plan.md'), 'one'); // with the time of now, as any program saves
  await a.folders.set({ name: 'Notes', places: places(a, b) });
  await until(() => b.read('plan.md') === 'one', 'b has what a held at the set-up');
  writeFileSync(a.file('plan.md'), 'two');
  for (const engine of a.engines) engine.look();
  await until(() => b.read('plan.md') === 'two', 'b has what a just saved');
});

test('a transfer cut by a lost link goes on as soon as the link is back, with the rest only', async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  net.calls.length = 0;
  const serve = a.pc.handlers.get(FOLDER_METHOD)!;
  let cut = false;
  a.pc.handlers.set(FOLDER_METHOD, (params, from) => {
    if (!cut && (params as { op?: string; offset?: number }).op === 'piece' && (params as { offset: number }).offset === PIECE) { cut = true; down(net); }
    return serve(params, from);
  });
  a.write('big.bin', randomBytes(3 * PIECE));
  for (const engine of a.engines) engine.look();
  await until(() => cut && b.engines.some((engine) => engine.problems().get('big.bin') === SAID.away), 'b says what is missing');
  assert.equal(b.read('big.bin'), undefined);
  up(net);
  await until(() => b.tree()['big.bin'] === a.tree()['big.bin'], 'b has the whole file');
  assert.deepEqual(pieces(net).map((call) => (call.params as { offset: number }).offset / PIECE), [0, 1, 1, 2], 'only the piece that was lost came again');
});

test('a device that can hand out nothing of a folder now says so for all of its files: it is asked once in a pass, and they come once it can', async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  const serve = a.pc.handlers.get(FOLDER_METHOD)!;
  a.pc.handlers.set(FOLDER_METHOD, async (params, from) => {
    if ((params as { op?: string }).op === 'piece') throw new WorkforceError('not_found', 'Not yet.');
    return serve(params, from);
  });
  for (let i = 0; i < 10; i++) a.write(`many/${i}`, `text ${i}`);
  await calm(a, b);
  const [engine] = b.engines;
  /** What b asks for in one pass after `change`; both in its queue, so no pass of its own comes in between. */
  const pass = (change: () => void) => engine['run'](async () => { change(); net.calls.length = 0; await engine['pass'](); return pieces(net); });
  const refused = async (what: string, change: () => void) => {
    const asks = await pass(change);
    assert.deepEqual([asks.length, [...engine.problems().values()].filter((why) => why === SAID.away).length], [1, 10], what);
    await assert.rejects(b.pc.h.services.devices.call('a', FOLDER_METHOD, asks[0].params), code('unavailable'), what);
  };

  await refused('the drive is out, its empty place is there', () => {
    a.pc.handlers.set(FOLDER_METHOD, serve);
    renameSync(a.root, `${a.root} out`);
    mkdirSync(a.root);
  });
  const running = a.folders['engines'], [[key, its]] = running;
  await refused('the folder does not run there', () => {
    rmSync(a.root, { recursive: true });
    renameSync(`${a.root} out`, a.root);
    running.delete(key);
  });
  assert.equal((await pass(() => { running.set(key, its); })).length, 10);
  assert.deepEqual([b.tree(), engine.problems().size], [a.tree(), 0]);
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

  const keep = async (device: Device, whose: string) => { const [one] = (await device.folders.list())[0].conflicts; return { folder: id, path: one.path, shown: one.shown, keep: one.versions.find((version) => version.devices.includes(whose))!.keep }; };
  const [forA, forB] = [await keep(a, 'a'), await keep(b, 'b')];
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
  await c.folders.settle({ ...await keep(c, 'a'), keep: 'both' });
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
  assert.deepEqual(await a.folders.list(), []);

  await set(b.root);
  await calm(a, b);
  // Over, in or around a folder that is synced already.
  mkdirSync(path.join(a.dir, 'other'));
  mkdirSync(b.file('in'));
  for (const at of [b.root, b.file('in')]) await assert.rejects(a.folders.set({ name: 'Other', places: [{ device: 'a', path: path.join(a.dir, 'other') }, { device: 'b', path: at }] }), code('bad_request'), at);
  assert.equal((await a.folders.list()).length, 1);
});

test('ending leaves every file: one device goes and the others go on, below two the folder ends; set up again, nothing is lost', async (t) => {
  const { all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  a.write('plan.md', 'one').write('old.md', 'old');
  const id = await a.folders.set({ name: 'Notes', places: places(a, b, c) });
  await calm(a, b, c);
  await a.folders.end(id, 'c');
  await calm(a, b, c);
  for (const device of [a, b, c]) assert.deepEqual((await device.folders.list())[0].members.map((one) => one.name).sort(), ['a', 'b'], 'c still shows the folder of the other two');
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
    assert.deepEqual(await device.folders.list(), []);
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
  assert.deepEqual((await c.folders.list()).map((folder) => [folder.id, folder.members.map((one) => one.files)]), [[id, [1, 1]]]);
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

/** A backup of a whole device: its records and its folder with the mark. Returns what puts both back, for the app to find at its next start. */
function backup({ pc, root }: Device): () => void {
  const { db } = pc.h;
  const tables = ['folder_files', 'kv', 'feed', 'sqlite_sequence'].map((name) => [name, db.all<Record<string, string>>(`SELECT * FROM ${name}`)] as const);
  const copy = (from: string, to: string) => cpSync(from, to, { recursive: true, preserveTimestamps: true });
  copy(root, `${root}-backup`);
  return () => {
    rmSync(root, { recursive: true });
    copy(`${root}-backup`, root);
    for (const [name, rows] of tables) {
      db.run(`DELETE FROM ${name}`);
      for (const row of rows) db.run(`INSERT INTO ${name} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
    }
  };
}

test('a device that came back whole from a backup: what is changed there before its first sync is never taken for a change it made before', async (t) => {
  const { net, all: [a, b] } = mesh(t, 'a', 'b');
  const changed = ['built.md', 'once.md', 'twice.md'];
  for (const rel of [...changed, 'same.md', 'gone.md']) a.write(rel, 'as in the backup');
  await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  const restore = backup(a);
  for (const rel of [...changed, 'same.md']) a.write(rel, 'after the backup');
  a.remove('gone.md');
  await calm(a, b);
  a.write('twice.md', 'after the backup, twice');
  b.write('built.md', 'b went on');
  await calm(a, b);

  a.pc.detach();
  net.part(a.pc, b.pc);
  await a.folders['turn'];
  restore();
  for (const { pc } of [a, b]) pc.h.clock.advance(60_000); // the records went back, the time did not
  for (const rel of changed) a.write(rel, 'new');
  a.pc.restart();
  await calm(a);
  net.together(a.pc, b.pc);
  relink(net);
  await calm(a, b);
  assert.deepEqual(changed.map((rel) => a.read(rel)), ['new', 'new', 'new'], 'no new change gives way unasked');
  assert.deepEqual(changed.map((rel) => b.read(rel)), ['b went on', 'after the backup', 'after the backup, twice']);
  for (const device of [a, b]) {
    assert.deepEqual(device.conflicts().sort(), changed);
    assert.deepEqual([device.read('same.md'), device.read('gone.md')], ['after the backup', undefined], 'what was not touched since follows without a question');
  }
});

test('a place that came over the sync is checked like one named here: a path that is not whole starts nothing', async (t) => {
  const { all: [a, b, c] } = mesh(t, 'a', 'b', 'c');
  b.write('plan.md', 'one');
  const id = await b.folders.set({ name: 'Notes', places: places(b, c) });
  await calm(a, b, c);
  const store = b.folders['store'];
  const member = '0'.repeat(16);
  for (const given of ['notes', 'C:notes']) {
    b.pc.h.db.tx(() => { store.setMember(id, member, { name: 'Notes', device: 'a', path: given }); store.changed(MEMBERS, `${id}/${member}`); });
    await calm(a, b, c);
    assert.equal(a.engines.length, 0);
    for (const device of [a, b]) {
      const holds = (await device.folders.list())[0].members.filter((one) => one.device === 'a').map((one) => one.hold);
      assert.deepEqual(holds, [`${given} is no whole path of a folder on a.`], device.id);
    }
  }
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
  assert.deepEqual((await a.folders.list())[0].members.map((one) => one.name).sort(), ['a', 'b']);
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
  const member = (await a.folders.list())[0].members.find((one) => one.device === 'a')!.id;
  const ask = { op: 'piece', folder: id, member, sha: a.tree()['plan.md'], offset: 0, size: 3 };
  assert.equal(Buffer.from((await b.pc.h.services.devices.call('a', FOLDER_METHOD, ask) as { data: string }).data, 'base64').toString(), 'one');
  for (const from of [c, other]) for (const op of [ask, { op: 'settle', folder: id, path: 'plan.md', shown: 'x', keep: 'both' }]) await assert.rejects(from.pc.h.services.devices.call('a', FOLDER_METHOD, op), code('forbidden'));
  await assert.rejects(other.pc.h.services.devices.call('a', FOLDER_METHOD, { op: 'root', folder: id, path: path.join(a.dir, 'x'), make: true }), code('forbidden'));
  await assert.rejects(b.pc.h.services.devices.call('a', FOLDER_METHOD, { ...ask, sha: '../../secret' }), code('bad_request'));
  await settle();
  assert.deepEqual(await other.folders.list(), [], 'another person\'s PC hears nothing of it');
  assert.equal((await c.folders.list()).length, 1, 'the person\'s own PC shows it');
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
  for (const device of [a, b, c]) assert.deepEqual((await device.folders.list())[0].members.map((one) => one.name).sort(), ['a', 'b', 'c'], device.id);
  assert.equal(c.engines.length, 1);
  assert.equal(c.read('plan.md'), 'one');
  b.write('plan.md', 'two');
  await calm(a, b, c);
  assert.deepEqual([a.read('plan.md'), c.read('plan.md')], ['two', 'two']);
});

test('two companies that sync the same folder: the one set up later has it, the other rests and deletes nothing', async (t) => {
  const { all: [a, b] } = mesh(t, 'a', 'b');
  const { all: [x, y] } = mesh(t, 'x', 'y');
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: places(a, b) });
  await calm(a, b);
  await x.folders.set({ name: 'Theirs', places: [{ device: 'x', path: a.root }, ...places(y)] });
  await calm(a, b, x, y);
  assert.equal((await a.folders.list())[0].members.find((one) => one.device === 'a')!.hold, SAID.other);
  assert.equal(y.read('plan.md'), 'one');
  y.remove('plan.md').write('new.md', 'from y');
  await calm(a, b, x, y);
  assert.deepEqual(Object.keys(a.tree()), ['new.md']);
  assert.deepEqual(b.tree(), { 'plan.md': b.tree()['plan.md'] }, 'what the other company does there is no change of this one');
});
