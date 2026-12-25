// Giving devices to another person of the company and back (runtime/company/give.ts), on a made-up company (numbers/rig.ts):
// Alex (the first person) with Tower – this device –, Notebook, Galaxy and Pixel; Anna with her PC; Gone, who left.
// - the move: devices, role, name, one audit line; each refusal, which changes nothing;
// - a step that fails half way leaves every table as it was, the sync's stamps too;
// - the reverse: devices, name, role, manager and rights as before;
// - both reach the company's other device by the sync.
// Owns: these assertions only. Never: a network or real data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { give, giveBack, givenWith, type GiveDeps } from '../../../src/runtime/company/give.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { device, quiet, rowsOf, World, type Device } from '../devices/switch-rig.ts';
import { company, first, second, SEED, T } from '../numbers/rig.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { lost } from './give-rig.ts';

const ANNA = 'per_anna0001';
type Pc = Device & { deps: GiveDeps };

function start(world: World, self: string): Pc {
  const pc = device(world, self, { db: company({ ...SEED, self }), owner: 'Alex', at: T + 2_000_000 });
  const settings = { get: () => ({ profile: { name: 'Alex' } }) } as unknown as RuntimeServices['settings'];
  pc.h.services.settings = settings;
  const people = new PeopleService({ db: pc.h.db, clock: pc.h.clock, bus: pc.h.bus, log: pc.h.services.log, settings, services: () => pc.h.services });
  pc.h.services.people = people;
  pc.h.services.org = { spaces: () => pc.h.db.all<{ id: string }>('SELECT id FROM spaces WHERE archived_at IS NULL') } as unknown as RuntimeServices['org'];
  return Object.assign(pc, { deps: { db: pc.h.db, clock: pc.h.clock, bus: pc.h.bus, numbers: pc.numbers, people } });
}

function one(t: { after(fn: () => void): void }): Pc {
  const pc = start(new World(), first);
  t.after(() => pc.stop());
  return pc;
}

const idOf = (pc: Pc, name: string) => pc.numbers.devices({ withRemoved: true }).find((entry) => entry.name === name)!.ref!;
/** Device name → the record id of its user. */
const whose = (pc: Pc) => Object.fromEntries(pc.numbers.devices().map((entry) => [entry.name, pc.numbers.user(entry.user)?.ref]));
const everything = (db: Db) => Object.fromEntries(db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
  .map(({ name }) => { try { return [name, [...rowsOf(db, name).values()]]; } catch { return [name, []]; } }));
const lines = (pc: Pc) => pc.h.db.all<{ person_id: string; action: string }>('SELECT person_id, action FROM people_audit ORDER BY id');

test('the move: the chosen devices, the CEO role, the name of who is left – and one audit line', (t) => {
  const pc = one(t);
  const before = lines(pc).length;
  give(pc.deps, { devices: [first, idOf(pc, 'Galaxy')], to: ANNA, ceo: true, name: 'Kim' });
  const now = whose(pc);
  assert.equal(now.Tower, ANNA);
  assert.equal(now.Galaxy, ANNA);
  assert.equal(now['Anna PC'], ANNA);
  assert.equal(now.Notebook, 'human');
  assert.equal(now.Pixel, 'human');
  assert.equal(pc.numbers.user(pc.numbers.self()!.user)?.ref, ANNA, 'this device is Anna\'s');
  assert.equal(pc.numbers.userOf(ANNA)?.role, 'ceo');
  assert.equal(pc.deps.people.get(ANNA)?.role, 'ceo');
  assert.equal(pc.numbers.userOf('human')?.name, 'Kim');
  assert.deepEqual(lines(pc).slice(before).map((line) => ({ ...line })), [{ person_id: ANNA, action: 'devices_given' }]);
});

test('without a role or a name only the devices change; the same device twice counts once', (t) => {
  const pc = one(t);
  const pixel = idOf(pc, 'Pixel');
  give(pc.deps, { devices: [pixel, pixel], to: ANNA });
  assert.equal(whose(pc).Pixel, ANNA);
  assert.equal(whose(pc).Tower, 'human');
  assert.notEqual(pc.numbers.userOf(ANNA)?.role, 'ceo');
  assert.equal(pc.numbers.userOf('human')?.name, 'Alex');
});

test('each refusal names its reason and changes nothing', (t) => {
  const pc = one(t);
  const [pixel, annas, dead] = [idOf(pc, 'Pixel'), idOf(pc, 'Anna PC'), idOf(pc, 'Galaxy')];
  pc.numbers.put({ list: 'devices', entry: { ...pc.numbers.deviceByRef(dead)!, removedAt: T + 1 } });
  const all = [first, second, pixel];
  const before = everything(pc.h.db);
  const refused = (input: Parameters<typeof give>[1], code: string, message: RegExp) => {
    assert.throws(() => give(pc.deps, input), (error: { code?: string; message?: string }) => error.code === code && message.test(error.message ?? ''), `${code} ${message}`);
    assert.deepEqual(everything(pc.h.db), before, `${message}: nothing changed`);
  };
  refused({ devices: [], to: ANNA }, 'bad_request', /Choose a device/);
  refused({ devices: ['dev_nowhere'], to: ANNA }, 'not_found', /not in the devices list/);
  refused({ devices: [dead], to: ANNA }, 'conflict', /was removed from the company/);
  refused({ devices: [pixel, annas], to: ANNA }, 'bad_request', /devices of one person/);
  refused({ devices: [pixel], to: 'per_nobody0001' }, 'not_found', /Person not found/);
  refused({ devices: [pixel], to: 'per_gone0001' }, 'conflict', /not active in this company/);
  refused({ devices: [annas], to: ANNA }, 'conflict', /belongs to Anna already/);
  refused({ devices: all, to: ANNA, ceo: true }, 'conflict', /would have no device left/);
  refused({ devices: [annas], to: 'human' }, 'conflict', /Anna would have no device left/);
  refused({ devices: [first], to: ANNA }, 'conflict', /no longer be a CEO's/);
  refused({ devices: [pixel], to: ANNA, name: 'Kim' }, 'bad_request', /the one in the profile/);
});

test('a device that is held here is none to be left with, and its line is told anew with the others', (t) => {
  const pc = one(t);
  const [pixel, galaxy] = [idOf(pc, 'Pixel'), idOf(pc, 'Galaxy')];
  const held = pc.numbers.deviceByRef(galaxy)!;
  setHolds(pc.numbers, new Map([[held.key, { ref: galaxy }]]));
  assert.equal(pc.numbers.held!(held), true);
  assert.throws(() => give(pc.deps, { devices: [first, second, pixel], to: ANNA, ceo: true }), { code: 'conflict', message: /would have no device left/ });
  assert.ok(give(pc.deps, { devices: [pixel], to: ANNA }).includes(galaxy));
});

test('a member\'s device changes nothing, gives nothing back and is told of nothing', (t) => {
  const pc = one(t);
  give(pc.deps, { devices: [idOf(pc, 'Pixel')], to: ANNA });
  pc.h.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [pc.numbers.userOf(ANNA)!.n, first]); // this device is a member's
  const before = everything(pc.h.db);
  assert.throws(() => give(pc.deps, { devices: [second], to: ANNA }), { code: 'forbidden' });
  assert.throws(() => giveBack(pc.deps, idOf(pc, 'Pixel')), { code: 'forbidden' });
  assert.deepEqual(givenWith(pc.deps, idOf(pc, 'Pixel')), {});
  assert.deepEqual(everything(pc.h.db), before);
});

/** `numbers` whose put fails at the n-th device. */
const failing = (numbers: Numbers, at: number): Numbers => {
  let puts = 0;
  return new Proxy(numbers, { get(target, key) {
    const value = Reflect.get(target, key, target);
    if (key === 'put') return (row: Parameters<Numbers['put']>[0]) => { if (row.list === 'devices' && ++puts === at) throw new Error('disk full'); return target.put(row); };
    return typeof value === 'function' ? value.bind(target) : value;
  } });
};

test('all or nothing: a failure at the second device leaves every table as it was, there and back; clients hear the person as they are', (t) => {
  const pc = one(t);
  const devices = [first, idOf(pc, 'Galaxy')];
  const told: Array<string | undefined> = [];
  t.after(pc.h.bus.on('person.upserted', (person) => { if (person.id === ANNA) told.push(person.role); }));
  let before = everything(pc.h.db);
  assert.throws(() => give({ ...pc.deps, numbers: failing(pc.numbers, 2) }, { devices, to: ANNA, ceo: true, name: 'Kim' }), /disk full/);
  assert.deepEqual(everything(pc.h.db), before);
  assert.notEqual(told.at(-1), 'ceo', 'the last word is the role that holds');
  give(pc.deps, { devices, to: ANNA, ceo: true, name: 'Kim' });
  lost(pc);
  before = everything(pc.h.db);
  assert.throws(() => giveBack({ ...pc.deps, numbers: failing(pc.numbers, 2) }, first), /disk full/);
  assert.deepEqual(everything(pc.h.db), before);
});

test('the reverse: devices, name, role, manager and rights as before, once', (t) => {
  const pc = one(t);
  const person = pc.deps.people.get(ANNA)!;
  const lists = () => ({ whose: whose(pc), name: pc.numbers.userOf('human')?.name, role: pc.numbers.userOf(ANNA)?.role ?? 'member' });
  const before = lists();
  const galaxy = idOf(pc, 'Galaxy');
  assert.deepEqual(givenWith(pc.deps, first), {});
  give(pc.deps, { devices: [first, galaxy], to: ANNA, ceo: true, name: 'Kim' });
  lost(pc);
  const { back } = givenWith(pc.deps, galaxy);
  assert.deepEqual({ to: back?.to, devices: back?.devices, member: back?.member }, { to: 'Kim', devices: ['Tower', 'Galaxy'], member: true });
  const there = Object.keys(whose(pc));
  giveBack(pc.deps, galaxy);
  assert.deepEqual(lists(), { ...before, whose: Object.fromEntries(Object.entries(before.whose).filter(([name]) => there.includes(name))) });
  const after = pc.deps.people.get(ANNA)!;
  assert.deepEqual({ role: after.role, managerId: after.managerId, scopes: after.scopes }, { role: person.role, managerId: person.managerId, scopes: person.scopes });
  assert.deepEqual(givenWith(pc.deps, first), {});
  assert.throws(() => giveBack(pc.deps, first), { code: 'not_found' });
});

test('the reverse keeps a name changed since and refuses once one of the devices went on', (t) => {
  const pc = one(t);
  const galaxy = idOf(pc, 'Galaxy');
  give(pc.deps, { devices: [second, galaxy], to: ANNA });
  give(pc.deps, { devices: [galaxy], to: 'human' });
  assert.throws(() => giveBack(pc.deps, second), { code: 'conflict' });
  give(pc.deps, { devices: [first, galaxy], to: ANNA, ceo: true, name: 'Kim' });
  pc.numbers.put({ list: 'users', entry: { ...pc.numbers.userOf('human')!, name: 'Kim Berg' } });
  lost(pc);
  giveBack(pc.deps, first);
  assert.equal(pc.h.db.all<{ name: string }>("SELECT json_extract(facts, '$.name') AS name FROM users WHERE ref = 'human'")[0]?.name, 'Kim Berg');
});

test('the reverse gives back the spaces from before; one archived since is left out, not a reason to refuse', (t) => {
  const pc = one(t);
  for (const id of ['spc_sales001', 'spc_old00001']) pc.h.db.run(`INSERT INTO spaces (id, name, kind, created_at) VALUES (?, ?, 'team', ?)`, [id, id, T]);
  pc.deps.people.save({ id: ANNA, scopes: { ...pc.deps.people.get(ANNA)!.scopes, spaces: ['spc_sales001', 'spc_old00001'] } });
  give(pc.deps, { devices: [second], to: ANNA, ceo: true });
  pc.h.db.run(`UPDATE spaces SET archived_at = ? WHERE id = 'spc_old00001'`, [T + 1]);
  giveBack(pc.deps, second);
  const after = pc.deps.people.get(ANNA)!;
  assert.notEqual(after.role, 'ceo');
  assert.deepEqual(after.scopes.spaces, ['spc_sales001']);
  assert.equal(whose(pc).Notebook, 'human');
});

test('the move reaches the company\'s other device; a PC that is another CEO\'s since goes back once they are no CEO, not on that PC', async (t) => {
  const world = new World();
  const tower = start(world, first);
  const notebook = start(world, second);
  t.after(() => { tower.stop(); notebook.stop(); });
  tower.core.online(second);
  notebook.core.online(first);
  await quiet(world);
  const before = whose(notebook);
  give(tower.deps, { devices: [first, idOf(tower, 'Galaxy')], to: ANNA, ceo: true, name: 'Kim' });
  await quiet(world);
  assert.deepEqual(whose(notebook), whose(tower));
  assert.equal(whose(notebook).Tower, ANNA);
  assert.equal(notebook.numbers.userOf(ANNA)?.role, 'ceo');
  assert.throws(() => giveBack(tower.deps, first), { code: 'conflict', message: /is a CEO and adds their own devices/ });
  const back = () => give(notebook.deps, { devices: [first, idOf(tower, 'Galaxy')], to: 'human' });
  assert.throws(back, { code: 'conflict', message: /^Tower belongs to .+, who is a CEO: remove it from the company on one of .+'s PCs; then it joins with .+'s My ID\.$/ });
  notebook.deps.people.save({ id: ANNA, role: 'member' }, 'human');
  back();
  await quiet(world);
  for (const pc of [tower, notebook]) assert.deepEqual(whose(pc), before);
});
