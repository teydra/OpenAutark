// Giving devices while one of the company's PCs is off (runtime/company/give.ts with devices/sync/switch.ts): when it comes
// back it still says the old owner, which must never be taken for a PC from before the one company (numbers.join would move
// every device and stamp of its user). Only what was given changes its owner, whichever side asks first; a reverse made
// off-line holds too, and a third PC that missed it converges.
// Owns: these assertions only. Never: a network or real data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { give, giveBack } from '../../../src/runtime/company/give.ts';
import { names } from '../../../src/runtime/company/leave.ts';
import { takeLists } from '../../../src/runtime/devices/sync/lists.ts';
import { quiet, World } from '../devices/switch-rig.ts';
import { first, pcId, second, T } from '../numbers/rig.ts';
import { ANNA, idOf, off, on, OWN, start, whose, type Pc } from './give-rig.ts';

const third = pcId(T - 2_000_000);
const THREE = { ...OWN, pcs: [...OWN.pcs, { id: third, name: 'Laptop' }] };

/** Counts the joins a PC carries out. */
function joins(pc: Pc): () => number {
  let count = 0;
  const join = pc.numbers.join.bind(pc.numbers);
  pc.numbers.join = (...args: Parameters<typeof join>) => { count++; return join(...args); };
  return () => count;
}

/** Number, owner and name of every device, and number, name and role of the people. */
const lists = (pc: Pc) => ({
  devices: pc.numbers.devices({ withRemoved: true }).map((entry) => [entry.n, entry.name, pc.numbers.user(entry.user)?.ref]),
  users: pc.numbers.users().map((user) => [user.n, user.ref, user.role]),
});

/** A space made on `pc`, whose id is a stamp of its user and device. */
function stamped(pc: Pc): string {
  const id = pc.numbers.next();
  pc.h.db.run(`INSERT INTO spaces (id, name, kind, created_at) VALUES (?, ?, 'team', ?)`, [id, `Made on ${pc.id}`, T + 5]);
  pc.h.bus.emit('space.upserted', { id } as never); // as the space service says it: the other PCs fetch it now
  return id;
}
const hasSpace = (pc: Pc, id: string) => Boolean(pc.h.db.get('SELECT 1 FROM spaces WHERE id = ?', [id]));

async function linked(t: { after(fn: () => void): void }, ids: string[], seed = OWN) {
  const world = new World();
  const pcs = ids.map((id) => start(world, id, seed));
  t.after(() => { for (const pc of pcs) pc.stop(); });
  for (const pc of pcs) for (const other of pcs) if (other !== pc) pc.core.online(other.id);
  await quiet(world);
  return { world, pcs };
}

test('a leave of the old owner no longer names a PC given away while it was off, once that PC took a CEO\'s lists (leaving.ts asks for them)', async (t) => {
  const { world, pcs: [tower, notebook] } = await linked(t, [first, second]) as { world: World; pcs: [Pc, Pc] };
  off(world, notebook);
  give(tower.deps, { devices: [second], to: ANNA });
  const key = (pc: Pc, id: string) => pc.numbers.deviceByRef(id)!.key!;
  const leave = { user: tower.numbers.user(tower.numbers.self()!.user)!.ref, keys: [key(tower, first)], at: T + 3_000_000, by: key(tower, first), sig: '' };
  assert.equal(names(tower.numbers, leave, key(tower, second)), false);
  assert.equal(names(notebook.numbers, leave, key(notebook, second)), true, 'its own list is from before');
  world.devices.set(notebook.id, notebook); // the link is up, the sync has not begun
  await takeLists(notebook.core, first);
  assert.equal(whose(notebook).Notebook, ANNA);
  assert.equal(names(notebook.numbers, leave, key(notebook, second)), false, 'the company is Anna\'s here and stays');
});

for (const asked of [false, true]) {
  const who = asked ? 'the other PC asks first' : 'it asks first';

  test(`a PC given away while it was off: only it changes its owner (${who})`, async (t) => {
    const { world, pcs: [tower, notebook] } = await linked(t, [first, second]) as { world: World; pcs: [Pc, Pc] };
    const made = stamped(notebook);
    await quiet(world);
    const before = lists(tower);
    const counted = [joins(tower), joins(notebook)];
    off(world, notebook);
    give(tower.deps, { devices: [second], to: ANNA });
    on(world, notebook, asked);
    await quiet(world);
    const expected = { ...before, devices: before.devices.map(([n, name, ref]) => [n, name, name === 'Notebook' ? ANNA : ref]) };
    assert.deepEqual(counted.map((count) => count()), [0, 0], 'no join');
    assert.deepEqual(lists(tower), expected);
    assert.deepEqual(lists(notebook).devices, expected.devices);
    assert.ok(hasSpace(tower, made) && hasSpace(notebook, made), 'what it made keeps its id');
  });

  test(`a reverse made while the other PC was off: everything as before the gift (${who})`, async (t) => {
    const { world, pcs: [tower, notebook] } = await linked(t, [first, second]) as { world: World; pcs: [Pc, Pc] };
    const made = stamped(tower);
    await quiet(world);
    const before = [lists(tower), lists(notebook)];
    give(tower.deps, { devices: [second, idOf(tower, 'Galaxy')], to: ANNA, ceo: true });
    await quiet(world);
    assert.equal(whose(notebook).Notebook, ANNA);
    const counted = [joins(tower), joins(notebook)];
    off(world, notebook);
    giveBack(tower.deps, second);
    on(world, notebook, asked);
    await quiet(world);
    assert.deepEqual(counted.map((count) => count()), [0, 0], 'no join');
    assert.deepEqual([lists(tower), lists(notebook)], before);
    assert.ok(hasSpace(tower, made) && hasSpace(notebook, made), 'what it made keeps its id');
  });

  test(`a third PC that missed the reverse brings nothing back (${who})`, async (t) => {
    const { world, pcs: [tower, notebook, laptop] } = await linked(t, [first, second, third], THREE) as { world: World; pcs: [Pc, Pc, Pc] };
    const before = [tower, notebook, laptop].map(lists);
    give(tower.deps, { devices: [second], to: ANNA, ceo: true });
    await quiet(world);
    assert.equal(whose(laptop).Notebook, ANNA);
    const counted = [tower, notebook, laptop].map(joins);
    off(world, laptop);
    off(world, notebook);
    giveBack(tower.deps, second);
    on(world, laptop, asked); // the stale one first
    await quiet(world);
    on(world, notebook, asked);
    await quiet(world);
    assert.deepEqual(counted.map((count) => count()), [0, 0, 0], 'no join');
    assert.deepEqual([tower, notebook, laptop].map(lists), before);
  });
}
