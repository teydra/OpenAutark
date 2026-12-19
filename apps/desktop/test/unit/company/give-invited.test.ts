// Giving a device to a person who is only invited (runtime/company/give.ts): they join with it, in the same step.
// - active with a join time, CEO where asked, one audit line; a failure half way leaves them invited;
// - someone whose access was removed is still refused;
// - the reverse makes them invited again, unless they joined by themselves since or have another device or browser;
// - both reach the company's other PC by the sync.
// Owns: these assertions only. Never: gifts to active people (give.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { give, giveBack, givenWith } from '../../../src/runtime/company/give.ts';
import { first, second } from '../numbers/rig.ts';
import { idOf, linked, whose, type Pc } from './give-rig.ts';
import { quiet } from '../devices/switch-rig.ts';

/** A person added by the CEO who has joined with nothing yet. */
const invite = (pc: Pc) => pc.deps.people.save({ name: 'Bea' }).id;
const state = (pc: Pc, id: string) => { const person = pc.deps.people.get(id); return { status: person?.status, joined: person?.joinedAt !== undefined, role: person?.role }; };
const INVITED = { status: 'invited', joined: false, role: 'member' };

test('an invited person gets this device and is in, as a CEO, with one audit line; back, they are invited again', async (t) => {
  const { pcs: [pc] } = await linked(t, [first]);
  const bea = invite(pc);
  assert.deepEqual(state(pc, bea), INVITED);
  const lines = () => pc.deps.people.audit(bea).map((line) => line.action);
  const before = lines().length;
  give(pc.deps, { devices: [first], to: bea, ceo: true, name: 'Kim' });
  assert.deepEqual(state(pc, bea), { status: 'active', joined: true, role: 'ceo' });
  assert.equal(whose(pc).Tower, bea);
  assert.equal(lines().length, before + 1);
  const { back } = givenWith(pc.deps, first);
  assert.deepEqual({ member: back?.member, invited: back?.invited }, { member: true, invited: true });
  giveBack(pc.deps, first);
  assert.deepEqual(state(pc, bea), INVITED);
  assert.equal(whose(pc).Tower, 'human');
});

test('someone whose access was removed is refused and stays removed', async (t) => {
  const { pcs: [pc] } = await linked(t, [first]);
  const bea = invite(pc);
  pc.deps.people.revoke(bea);
  assert.throws(() => give(pc.deps, { devices: [idOf(pc, 'Pixel')], to: bea }), { code: 'conflict', message: /not active in this company/ });
  assert.equal(state(pc, bea).status, 'revoked');
  assert.equal(whose(pc).Pixel, 'human');
});

test('a step that fails leaves them invited', async (t) => {
  const { pcs: [pc] } = await linked(t, [first]);
  const bea = invite(pc);
  const numbers = new Proxy(pc.numbers, { get(target, key) {
    if (key === 'put') return () => { throw new Error('disk full'); };
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  assert.throws(() => give({ ...pc.deps, numbers }, { devices: [idOf(pc, 'Pixel')], to: bea }), /disk full/);
  assert.deepEqual(state(pc, bea), INVITED);
});

test('back again they stay in when they joined with a device of their own since, or have another one; a removal since stands', async (t) => {
  const { pcs: [pc] } = await linked(t, [first]);
  const [pixel, galaxy] = [idOf(pc, 'Pixel'), idOf(pc, 'Galaxy')];
  const joined = invite(pc);
  give(pc.deps, { devices: [pixel], to: joined });
  pc.deps.people.joinedWith(joined, { id: 'dev_own000001', name: 'Own' });
  assert.equal(givenWith(pc.deps, pixel).back?.invited, undefined);
  giveBack(pc.deps, pixel);
  assert.equal(state(pc, joined).status, 'active');

  const two = pc.deps.people.save({ name: 'Cleo' }).id;
  give(pc.deps, { devices: [pixel], to: two });
  give(pc.deps, { devices: [galaxy], to: two });
  giveBack(pc.deps, pixel);
  assert.equal(state(pc, two).status, 'active', 'Galaxy is still theirs');

  const gone = pc.deps.people.save({ name: 'Dora' }).id;
  give(pc.deps, { devices: [pixel], to: gone });
  pc.deps.people.revoke(gone);
  giveBack(pc.deps, pixel);
  assert.equal(state(pc, gone).status, 'revoked');
  assert.equal(whose(pc).Pixel, 'human');
});

test('the joining and its reverse reach the company\'s other PC', async (t) => {
  const { world, pcs: [tower, notebook] } = await linked(t, [first, second]);
  const bea = invite(tower);
  await quiet(world);
  assert.deepEqual(state(notebook, bea), INVITED);
  give(tower.deps, { devices: [first], to: bea, ceo: true, name: 'Kim' });
  await quiet(world);
  assert.deepEqual(state(notebook, bea), { status: 'active', joined: true, role: 'ceo' });
  assert.equal(whose(notebook).Tower, bea);
  giveBack(tower.deps, first);
  await quiet(world);
  assert.deepEqual(state(notebook, bea), INVITED);
  assert.equal(whose(notebook).Tower, 'human');
});
