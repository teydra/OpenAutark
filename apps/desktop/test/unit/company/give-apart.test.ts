// What two PCs decide while they do not reach each other (second review of 18.12.2026): nothing private goes to a PC that is
// another CEO's by now, a role or an owner decided once is not undone by a new name, and nobody loses their last device
// when both PCs give themselves away. Each in both orders of the reconnect.
// Owns: these assertions only. Never: a network or real data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { give, giveBack } from '../../../src/runtime/company/give.ts';
import { deviceKey, leftWith, noteGift } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { quiet, World } from '../devices/switch-rig.ts';
import { first, second, SEED, T, type Seed } from '../numbers/rig.ts';
import { ANNA, off, on, OWN, start, whose, type Pc } from './give-rig.ts';

const annaPc = SEED.pcs.find((pc) => pc.name === 'Anna PC')!.id;
/** The founder has the two PCs and nothing else. */
const PCS: Seed = { ...OWN, phones: [] };

async function linked(t: { after(fn: () => void): void }, ids: string[], seed: Seed = OWN) {
  const world = new World();
  const pcs = ids.map((id) => start(world, id, seed));
  t.after(() => { for (const pc of pcs) pc.stop(); });
  for (const pc of pcs) for (const other of pcs) if (other !== pc) pc.core.online(other.id);
  await quiet(world);
  return { world, pcs: pcs as [Pc, Pc, Pc] };
}

/** Everything `pc` is told by another device from now on: what it is asked and what it is answered. */
function heard(world: World, pc: Pc): () => string {
  const texts: string[] = [];
  for (const device of world.devices.values()) for (const [method, handler] of device.handlers) {
    device.handlers.set(method, async (params, from) => {
      if (device === pc) texts.push(JSON.stringify(params));
      const answer = await handler(params, from);
      if (from === pc.id) texts.push(JSON.stringify(answer));
      return answer;
    });
  }
  return () => texts.join('\n');
}

const task = (pc: Pc, title: string, more: { private?: true } = {}) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: 'human', ...more });
const role = (pc: Pc) => pc.numbers.userOf(ANNA)?.role;
const rights = (pc: Pc) => pc.deps.people.require(ANNA).scopes;
/** `pc` removes a device, as company/index.ts remove notes it (the rig has no Company). */
function remove(pc: Pc, id: string): void {
  const device = pc.numbers.deviceByRef(id)!;
  noteGift(pc.h.db, deviceKey(device), { keep: leftWith(pc.numbers, device.user, new Set([device.n])) }, pc.h.clock.now());
  pc.numbers.put({ list: 'devices', entry: { ...device, removedAt: pc.h.clock.now() } });
}
for (const asked of [false, true]) {
  const who = asked ? 'the other PC asks first' : 'it asks first';

  test(`private work made while a PC went to another CEO never reaches that PC (${who})`, async (t) => {
    const { world, pcs: [tower, notebook] } = await linked(t, [first, second]);
    off(world, notebook);
    give(tower.deps, { devices: [first], to: ANNA, ceo: true });
    const mine = task(notebook, 'Only for the founder', { private: true });
    const shared = task(notebook, 'For everyone');
    world.devices.set(notebook.id, notebook);
    const told = heard(world, tower);
    world.devices.delete(notebook.id);
    on(world, notebook, asked);
    await quiet(world);
    assert.equal(whose(notebook).Tower, ANNA);
    assert.doesNotMatch(told(), /Only for the founder/, 'it never left the notebook');
    assert.equal(tower.h.tasks.get(mine.id), undefined);
    assert.equal(tower.h.tasks.get(shared.id)?.title, 'For everyone', 'the rest arrives once they agree');
    giveBack(tower.deps, first);
    await quiet(world);
    assert.equal(tower.h.tasks.get(mine.id)?.title, 'Only for the founder', 'it arrives when the PC is the founder\'s again');
  });

  test(`a promotion taken back stays taken back, whatever the person is called meanwhile (${who})`, async (t) => {
    const { world, pcs: [tower, notebook] } = await linked(t, [first, second]);
    const before = rights(tower);
    tower.deps.people.save({ id: ANNA, role: 'ceo' }, 'human');
    await quiet(world);
    assert.equal(role(notebook), 'ceo');
    off(world, notebook);
    tower.deps.people.save({ id: ANNA, role: 'member', managerId: null, scopes: before }, 'human');
    for (let i = 1; i <= 8; i++) notebook.deps.people.save({ id: ANNA, name: `Anna ${i}` }, 'human');
    on(world, notebook, asked);
    await quiet(world);
    for (const pc of [tower, notebook]) {
      assert.equal(role(pc), 'member');
      assert.deepEqual(rights(pc), before);
      assert.equal(pc.deps.people.get(ANNA)?.name, 'Anna 8', 'the new name stays');
    }
  });

  test(`a device given while it was off stays given, whatever it calls itself meanwhile (${who})`, async (t) => {
    const { world, pcs: [tower, notebook] } = await linked(t, [first, second]);
    off(world, notebook);
    give(tower.deps, { devices: [second], to: ANNA });
    const own = () => notebook.numbers.deviceByRef(second)!;
    for (let i = 1; i <= 8; i++) notebook.numbers.put({ list: 'devices', entry: { ...own(), name: `Notebook ${i}` } });
    on(world, notebook, asked);
    await quiet(world);
    for (const pc of [tower, notebook]) assert.equal(whose(pc)['Notebook 8'], ANNA, pc.id);
  });

  for (const third of [false, true]) {
    test(`two PCs that gave themselves away apart: their person keeps one, the same everywhere (${who}${third ? ', with a third PC' : ''})`, async (t) => {
      const { world, pcs } = await linked(t, third ? [first, second, annaPc] : [first, second], PCS);
      const [tower, notebook] = pcs;
      off(world, notebook);
      notebook.h.clock.set(T + 3_000_000); // the later gift
      give(tower.deps, { devices: [first], to: ANNA, ceo: true });
      await quiet(world);
      give(notebook.deps, { devices: [second], to: ANNA, ceo: true });
      on(world, notebook, asked);
      await quiet(world);
      for (const pc of pcs) assert.deepEqual(whose(pc), { Tower: ANNA, 'Anna PC': ANNA, Notebook: 'human' }, pc.id);
    });
  }

  test(`a PC given away while it removed the giver: it stays its person's, who has no other (${who})`, async (t) => {
    const { world, pcs: [tower, notebook, anna] } = await linked(t, [first, second, annaPc], PCS);
    off(world, tower);
    remove(tower, second);
    give(notebook.deps, { devices: [first], to: ANNA, ceo: true });
    await quiet(world);
    assert.equal(whose(anna).Tower, ANNA, 'Anna\'s PC heard of the gift');
    const told = heard(world, anna);
    task(tower, 'Only for the founder', { private: true });
    on(world, tower, asked);
    await quiet(world);
    // The signed removal reaches Anna's PC beside the sync (company/state.ts), which waits: the two see her role differently.
    anna.numbers.put({ list: 'devices', entry: { ...anna.numbers.deviceByRef(second)!, removedAt: tower.numbers.deviceByRef(second)!.removedAt } });
    assert.equal(await anna.core.pull(first), false);
    await quiet(world);
    for (const pc of [tower, anna]) assert.deepEqual(whose(pc), { Tower: 'human', 'Anna PC': ANNA }, pc.id);
    assert.doesNotMatch(told(), /Only for the founder/);
    // Who promoted Anna is no device of the company any more, and her own PC does not count for that: the founder says it.
    await assert.rejects(tower.core.agree(annaPc), { code: 'forbidden' });
    tower.deps.people.save({ id: ANNA, role: 'ceo' }, 'human');
    await quiet(world);
    await tower.core.agree(annaPc);
    await anna.core.agree(first);
  });

  test(`two PCs that know different roles of a person keep everything back until one who decides is there (${who})`, async (t) => {
    const { world, pcs: [tower, notebook, anna] } = await linked(t, [first, second, annaPc]);
    off(world, notebook);
    tower.deps.people.save({ id: ANNA, role: 'ceo' }, 'human');
    await quiet(world);
    assert.equal(role(anna), 'ceo');
    off(world, tower);
    const told = heard(world, anna);
    const mine = task(notebook, 'Only for the founder', { private: true });
    const shared = task(notebook, 'For everyone');
    on(world, notebook, asked);
    await quiet(world);
    assert.equal(role(notebook), 'member', 'her own PC does not promote her');
    await assert.rejects(notebook.core.agree(annaPc), { code: 'forbidden', message: /do not agree/ });
    await assert.rejects(anna.core.agree(second), { code: 'forbidden' });
    assert.equal(anna.h.tasks.get(shared.id), undefined);
    on(world, tower, asked);
    await quiet(world);
    await notebook.core.agree(annaPc);
    await anna.core.agree(second);
    await quiet(world);
    assert.equal(role(notebook), 'ceo');
    assert.equal(anna.h.tasks.get(shared.id)?.title, 'For everyone', 'what waited arrives');
    assert.equal(anna.h.tasks.get(mine.id), undefined);
    assert.doesNotMatch(told(), /Only for the founder/);
  });
}

test('who removes a person\'s last device and knows it, decided it: no earlier gift comes back', async (t) => {
  const { world, pcs } = await linked(t, [first, second, annaPc], PCS);
  const [tower] = pcs;
  give(tower.deps, { devices: [first], to: ANNA, ceo: true });
  await quiet(world);
  remove(tower, second);
  await quiet(world);
  for (const pc of [tower, pcs[2]]) assert.deepEqual(whose(pc), { Tower: ANNA, 'Anna PC': ANNA }, pc.id);
});

test('a PC that does not say whose the two are gives nothing, and what it has arrives once it does', async (t) => {
  const { world, pcs: [tower, notebook] } = await linked(t, [first, second]);
  const serve = notebook.handlers.get(PULL_METHOD)!;
  notebook.handlers.set(PULL_METHOD, async (params, from) => { const { who: _who, ...page } = await serve(params, from) as { who?: unknown }; return page; });
  const made = task(notebook, 'From the notebook');
  await quiet(world);
  assert.equal(await tower.core.pull(second), false);
  assert.equal(tower.h.tasks.get(made.id), undefined);
  notebook.handlers.set(PULL_METHOD, serve);
  assert.equal(await tower.core.pull(second), true);
  assert.equal(tower.h.tasks.get(made.id)?.title, 'From the notebook');
});
