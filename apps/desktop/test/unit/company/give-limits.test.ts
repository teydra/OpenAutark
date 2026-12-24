// The limits of giving devices and of its reverse (runtime/company/give.ts; review of 18.12.2026):
// - a browser is never given: its sign-in names a person, so it would keep working as the one before;
// - a browser is no device a person is left with;
// - a CEO who has a device is given none by another CEO, and none back: they add their own;
// - the reverse refuses once anything it would change was decided anew, here or on another device, and once it would leave
//   the person without the device they had before the gift; devices.given tells of nothing then.
// Owns: these assertions only. Never: a network or real data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { give, giveBack, givenWith } from '../../../src/runtime/company/give.ts';
import { quiet, World } from '../devices/switch-rig.ts';
import { first, second, T } from '../numbers/rig.ts';
import { ANNA, idOf, off, on, OWN, start, whose, type Pc } from './give-rig.ts';

function one(t: { after(fn: () => void): void }): Pc {
  const pc = start(new World(), first);
  t.after(() => pc.stop());
  return pc;
}

const lists = (pc: Pc) => ({ whose: whose(pc), role: pc.numbers.userOf(ANNA)?.role, scopes: pc.deps.people.get(ANNA)?.scopes });
const remove = (pc: Pc, ref: string) => pc.numbers.put({ list: 'devices', entry: { ...pc.numbers.deviceByRef(ref)!, removedAt: T + 1 } });

/** The reverse refuses with `message`, the question before it answers nothing, and all is as it was. */
function stays(pc: Pc, ref: string, message: RegExp): void {
  const before = lists(pc);
  assert.equal(givenWith(pc.deps, ref).back, undefined, 'devices.given tells of nothing');
  assert.throws(() => giveBack(pc.deps, ref), (error: { code?: string; message?: string }) => error.code === 'conflict' && message.test(error.message ?? ''), String(message));
  assert.deepEqual(lists(pc), before);
}

test('a browser is not given: its sign-in stays the person\'s it was made for', (t) => {
  const pc = one(t);
  const { token, deviceId } = pc.deps.people.tokens.issue(ANNA, 'Firefox');
  assert.equal(pc.numbers.deviceByRef(deviceId)?.kind, 'web');
  const before = whose(pc);
  for (const devices of [[deviceId], [idOf(pc, 'Anna PC'), deviceId]]) {
    assert.throws(() => give(pc.deps, { devices, to: 'human' }), { code: 'conflict', message: /Firefox is a browser/ });
    assert.deepEqual(whose(pc), before);
  }
  assert.equal(pc.deps.people.tokens.authenticate(token)?.personId, ANNA);
});

test('a CEO who has a device is given no other by another CEO; one without gets their first, and a member as before', (t) => {
  const pc = one(t);
  const [galaxy, pixel] = [idOf(pc, 'Galaxy'), idOf(pc, 'Pixel')];
  give(pc.deps, { devices: [galaxy], to: ANNA });
  pc.deps.people.save({ id: ANNA, role: 'ceo' });
  const before = lists(pc);
  for (const input of [{ devices: [pixel], to: ANNA }, { devices: [pixel], to: ANNA, ceo: true }, { devices: [first, pixel], to: ANNA }]) {
    assert.throws(() => give(pc.deps, input), { code: 'conflict', message: /Anna is a CEO and adds their own devices/ });
  }
  assert.deepEqual(lists(pc), before);
  for (const id of [galaxy, idOf(pc, 'Anna PC')]) remove(pc, id);
  give(pc.deps, { devices: [pixel], to: ANNA });
  assert.equal(whose(pc).Pixel, ANNA);
});

test('on another CEO\'s PC the company\'s first person is given no device either, and none back', (t) => {
  const pc = one(t);
  give(pc.deps, { devices: [first, idOf(pc, 'Galaxy')], to: ANNA, ceo: true }); // this PC is Anna's now
  assert.throws(() => give(pc.deps, { devices: [idOf(pc, 'Anna PC')], to: 'human' }), { code: 'conflict', message: /is a CEO and adds their own devices/ });
  stays(pc, first, /is a CEO and adds their own devices/);
  assert.equal(whose(pc).Tower, ANNA);
});

test('a browser alone is no device to be left with', (t) => {
  const pc = one(t);
  pc.deps.people.tokens.issue(ANNA, 'Firefox');
  assert.throws(() => give(pc.deps, { devices: [idOf(pc, 'Anna PC')], to: 'human' }), { code: 'conflict', message: /Anna would have no device left/ });
  assert.equal(whose(pc)['Anna PC'], ANNA);
});

test('a device that went on and came to the same person again is not moved by the older gift; its own gift goes back', (t) => {
  const pc = one(t);
  const galaxy = idOf(pc, 'Galaxy');
  give(pc.deps, { devices: [second, galaxy], to: ANNA });
  give(pc.deps, { devices: [galaxy], to: 'human' });
  give(pc.deps, { devices: [galaxy], to: ANNA });
  stays(pc, second, /changed since/);
  giveBack(pc.deps, galaxy);
  assert.equal(whose(pc).Galaxy, 'human');
  assert.equal(whose(pc).Notebook, ANNA);
});

test('a role decided anew since the gift is not undone', (t) => {
  const pc = one(t);
  const galaxy = idOf(pc, 'Galaxy');
  give(pc.deps, { devices: [galaxy], to: ANNA, ceo: true });
  pc.deps.people.save({ id: ANNA, role: 'member' });
  pc.deps.people.save({ id: ANNA, role: 'ceo' });
  stays(pc, galaxy, /changed since/);
});

test('a role taken away since the gift does not stand in the way: the devices go back, the person stays a member', (t) => {
  const pc = one(t);
  const galaxy = idOf(pc, 'Galaxy');
  give(pc.deps, { devices: [galaxy], to: ANNA, ceo: true });
  pc.deps.people.save({ id: ANNA, role: 'member' });
  assert.equal(givenWith(pc.deps, galaxy).back?.member, undefined, 'the role is not the reverse\'s to change any more');
  giveBack(pc.deps, galaxy);
  assert.equal(whose(pc).Galaxy, 'human');
  assert.notEqual(pc.numbers.userOf(ANNA)?.role, 'ceo');
});

test('what another device decided since the gift is not undone either: the role, a device', async (t) => {
  const world = new World();
  const tower = start(world, first);
  const notebook = start(world, second);
  t.after(() => { tower.stop(); notebook.stop(); });
  tower.core.online(second);
  notebook.core.online(first);
  await quiet(world);
  const [galaxy, pixel] = [idOf(tower, 'Galaxy'), idOf(tower, 'Pixel')];
  give(tower.deps, { devices: [pixel], to: ANNA });
  give(tower.deps, { devices: [galaxy], to: ANNA, ceo: true });
  await quiet(world);
  notebook.deps.people.save({ id: ANNA, role: 'member' });
  give(notebook.deps, { devices: [pixel], to: 'human' });
  give(notebook.deps, { devices: [pixel], to: ANNA });
  notebook.deps.people.save({ id: ANNA, role: 'ceo' });
  await quiet(world);
  assert.deepEqual(whose(tower), whose(notebook));
  stays(tower, galaxy, /changed since/);
  stays(tower, pixel, /belongs to Anna, who is a CEO/); // how it came to her now is hers to say (devices/sync/access.ts)
});

test('a gift that another device replaced since is not undone once that person is a member again: after a restart, and in whatever order it was heard', async (t) => {
  for (const [apart, restarted] of [[false, false], [false, true], [true, false], [true, true]] as const) {
    const said = `apart: ${apart}, restarted: ${restarted}`;
    const world = new World();
    let tower = start(world, first);
    const notebook = start(world, second);
    t.after(() => { tower.stop(); notebook.stop(); });
    tower.core.online(second);
    notebook.core.online(first);
    await quiet(world);
    const [galaxy, pixel] = [idOf(tower, 'Galaxy'), idOf(tower, 'Pixel')];
    give(tower.deps, { devices: [pixel], to: ANNA });
    give(tower.deps, { devices: [galaxy], to: ANNA, ceo: true });
    await quiet(world);
    if (apart) off(world, notebook);
    notebook.deps.people.save({ id: ANNA, role: 'member' });
    give(notebook.deps, { devices: [pixel], to: 'human' });
    give(notebook.deps, { devices: [pixel], to: ANNA });
    notebook.deps.people.save({ id: ANNA, role: 'ceo' });
    if (apart) { tower.deps.people.save({ id: ANNA, role: 'member' }); on(world, notebook); }
    await quiet(world);
    assert.equal(tower.numbers.userOf(ANNA)?.role, 'ceo', said);
    if (restarted) {
      tower.stop();
      tower = start(world, first, OWN, tower.h.db);
      tower.core.online(second);
      notebook.core.online(first);
      await quiet(world);
    }
    tower.deps.people.save({ id: ANNA, role: 'member' });
    stays(tower, pixel, /changed since/);
    await quiet(world);
    stays(tower, pixel, /changed since/);
    // What is decided here from now on holds on the other PC too, and its own reverse goes.
    give(tower.deps, { devices: [pixel], to: 'human' });
    await quiet(world);
    assert.deepEqual([whose(tower).Pixel, whose(notebook).Pixel], ['human', 'human'], said);
    give(tower.deps, { devices: [pixel], to: ANNA });
    await quiet(world);
    assert.deepEqual([whose(tower).Pixel, whose(notebook).Pixel], [ANNA, ANNA], said);
    giveBack(tower.deps, pixel);
    await quiet(world);
    assert.deepEqual([whose(tower).Pixel, whose(notebook).Pixel], ['human', 'human'], said);
  }
});

test('the reverse leaves nobody without the device they had before the gift', (t) => {
  const pc = one(t);
  const galaxy = idOf(pc, 'Galaxy');
  give(pc.deps, { devices: [galaxy], to: ANNA });
  remove(pc, idOf(pc, 'Anna PC'));
  stays(pc, galaxy, /Anna would have no device left/);
});

test('a person who had no device before the gift has none after the reverse: all as it was', (t) => {
  const pc = one(t);
  remove(pc, idOf(pc, 'Anna PC'));
  const before = lists(pc);
  const galaxy = idOf(pc, 'Galaxy');
  give(pc.deps, { devices: [galaxy], to: ANNA, ceo: true });
  assert.equal(givenWith(pc.deps, galaxy).back?.member, true);
  giveBack(pc.deps, galaxy);
  assert.deepEqual(lists(pc), before);
});

test('a CEO\'s device is given away on their own PCs only: the form is told why and where, and what a CEO was given before stays theirs', (t) => {
  const pc = one(t);
  const [galaxy, anna] = [idOf(pc, 'Galaxy'), idOf(pc, 'Anna PC')];
  assert.equal(givenWith(pc.deps, anna).refused, undefined, 'a member\'s goes by any CEO\'s');
  give(pc.deps, { devices: [galaxy], to: ANNA });
  pc.deps.people.save({ id: ANNA, role: 'ceo' });
  const refused = givenWith(pc.deps, anna).refused!;
  assert.match(refused.human!, /^Anna PC belongs to Anna, who is a CEO: remove it from the company on one of Anna's PCs; then it joins with .+'s My ID\.$/);
  const before = lists(pc);
  assert.throws(() => give(pc.deps, { devices: [anna], to: 'human' }), { code: 'conflict', message: refused.human });
  stays(pc, galaxy, /belongs to Anna, who is a CEO/);
  assert.deepEqual(lists(pc), before);
  assert.deepEqual(Object.keys(givenWith(pc.deps, idOf(pc, 'Pixel')).refused!), [ANNA], 'one of this CEO\'s own goes to anyone but her');
});
