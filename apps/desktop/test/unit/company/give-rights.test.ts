// A person's role and their rights with their manager are two decisions (third review of 18.12.2026): however often rights or a
// manager are edited on a PC that is away, a role given or taken back elsewhere holds, and the edits hold as what the person
// has as a member. A decision also outweighs what another PC knows only from before it had decisions. Each in both orders of
// the reconnect.
// Owns: these assertions only. Never: a network or real data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { give, giveBack } from '../../../src/runtime/company/give.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { ASSIGNED } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { CEO_SCOPES, type PersonScopes } from '../../../src/shared/model/people.ts';
import { quiet, World } from '../devices/switch-rig.ts';
import { company, first, second, SEED, T } from '../numbers/rig.ts';
import { ANNA, idOf, linked, off, on, OWN, rights, role, start, whose, type Pc } from './give-rig.ts';

const annaPc = SEED.pcs.find((pc) => pc.name === 'Anna PC')!.id;
const edit = (pc: Pc, scopes: Partial<PersonScopes>) => pc.deps.people.save({ id: ANNA, scopes: { ...rights(pc), ...scopes } }, 'human');
const manager = (pc: Pc) => pc.deps.people.require(ANNA).managerId;
/** What the decisions say Anna has as a member, also while she is a CEO. */
const asMember = (pc: Pc) => pc.core.kinds.get(ASSIGNED)!.read(`rights:${ANNA}`);

test('an edit of rights and of the manager reaches the other PC and leaves the role', async (t) => {
  const { world, pcs } = await linked(t, [first, second]);
  const [tower, notebook] = pcs;
  const before = rights(tower);
  edit(tower, { startChats: !before.startChats });
  tower.deps.people.save({ id: ANNA, managerId: null }, 'human');
  await quiet(world);
  assert.deepEqual(rights(notebook), { ...before, startChats: !before.startChats });
  assert.equal(manager(notebook), undefined);
  for (const pc of pcs) assert.equal(role(pc), 'member', pc.id);
});

test('every device of a CEO knows what a new CEO had as a member, also one that became a CEO\'s with it', async (t) => {
  const { world, pcs } = await linked(t, [first, second, annaPc]);
  const [tower] = pcs;
  edit(tower, { startChats: !rights(tower).startChats });
  await quiet(world);
  const member = { rights: rights(tower), manager: 'human' };
  tower.deps.people.save({ id: ANNA, role: 'ceo' }, 'human');
  await quiet(world);
  for (const pc of pcs) {
    assert.equal(role(pc), 'ceo', pc.id);
    assert.deepEqual(asMember(pc), member, pc.id);
  }
});

test('a role taken back alone gives the rights and manager back on every PC', async (t) => {
  const { world, pcs } = await linked(t, [first, second]);
  const [tower] = pcs;
  edit(tower, { startChats: false, assignAgents: false });
  const before = rights(tower);
  const reports = manager(tower);
  assert.ok(reports);
  tower.deps.people.save({ id: ANNA, role: 'ceo' }, 'human');
  await quiet(world);
  tower.deps.people.save({ id: ANNA, role: 'member' }, 'human');
  await quiet(world);
  for (const pc of pcs) {
    assert.equal(role(pc), 'member', pc.id);
    assert.deepEqual(rights(pc), before, pc.id);
    assert.equal(manager(pc), reports, pc.id);
  }
});

for (const asked of [false, true]) {
  const who = asked ? 'the other PC asks first' : 'it asks first';

  test(`a role given holds against three edits of the rights elsewhere, and the edits hold after the reverse (${who})`, async (t) => {
    const { world, pcs } = await linked(t, [first, second]);
    const [tower, notebook] = pcs;
    const { startChats, assignAgents } = rights(notebook);
    const galaxy = idOf(tower, 'Galaxy');
    off(world, notebook);
    edit(notebook, { startChats: !startChats });
    edit(notebook, { assignAgents: !assignAgents });
    edit(notebook, { startChats });
    const edited = rights(notebook);
    tower.h.clock.set(T + 5_000_000); // the promotion is the later decision
    give(tower.deps, { devices: [galaxy], to: ANNA, ceo: true });
    on(world, notebook, asked);
    await quiet(world);
    for (const pc of pcs) {
      assert.equal(whose(pc).Galaxy, ANNA, pc.id);
      assert.equal(role(pc), 'ceo', pc.id);
      assert.deepEqual(rights(pc), CEO_SCOPES, pc.id);
    }
    giveBack(tower.deps, galaxy);
    await quiet(world);
    for (const pc of pcs) {
      assert.equal(whose(pc).Galaxy, 'human', pc.id);
      assert.equal(role(pc), 'member', pc.id);
      assert.deepEqual(rights(pc), edited, pc.id);
    }
  });

  test(`a role given holds against one later edit of the rights elsewhere (${who})`, async (t) => {
    const { world, pcs } = await linked(t, [first, second]);
    const [tower, notebook] = pcs;
    off(world, notebook);
    give(tower.deps, { devices: [first], to: ANNA, ceo: true });
    notebook.h.clock.set(T + 5_000_000); // as many decisions as there, made later
    edit(notebook, { startChats: !rights(notebook).startChats });
    on(world, notebook, asked);
    await quiet(world);
    for (const pc of pcs) {
      assert.equal(whose(pc).Tower, ANNA, pc.id);
      assert.equal(role(pc), 'ceo', pc.id);
    }
  });

  test(`a role taken back stays taken back, whoever the CEO is said to report to elsewhere (${who})`, async (t) => {
    const { world, pcs } = await linked(t, [first, second]);
    const [tower, notebook] = pcs;
    const before = rights(tower);
    tower.deps.people.save({ id: ANNA, role: 'ceo' }, 'human');
    await quiet(world);
    off(world, notebook);
    tower.deps.people.save({ id: ANNA, role: 'member', managerId: null, scopes: before }, 'human');
    notebook.h.clock.set(T + 5_000_000);
    for (const managerId of ['human', null, 'human']) notebook.deps.people.save({ id: ANNA, managerId }, 'human');
    on(world, notebook, asked);
    await quiet(world);
    for (const pc of pcs) {
      assert.equal(role(pc), 'member', pc.id);
      assert.deepEqual(rights(pc), before, pc.id);
      assert.equal(manager(pc), undefined, pc.id);
    }
  });

  test(`a CEO who never was a member keeps the rights they were demoted with, whoever they report to elsewhere (${who})`, async (t) => {
    const { world, pcs } = await linked(t, [first, second]);
    const [tower, notebook] = pcs;
    const narrow = rights(tower);
    const cara = tower.deps.people.save({ name: 'Cara', role: 'ceo' }, 'human').id;
    await quiet(world);
    off(world, notebook);
    tower.h.clock.set(T + 3_000_000);
    tower.deps.people.save({ id: cara, role: 'member', scopes: narrow, managerId: null }, 'human');
    notebook.h.clock.set(T + 5_000_000);
    notebook.deps.people.save({ id: cara, managerId: 'human' }, 'human');
    on(world, notebook, asked);
    await quiet(world);
    for (const pc of pcs) {
      assert.equal(pc.numbers.userOf(cara)?.role, 'member', pc.id);
      assert.deepEqual(pc.deps.people.require(cara).scopes, narrow, pc.id);
    }
  });

  test(`rights edited elsewhere of a person removed here count as taken, and nobody asks for them again (${who})`, async (t) => {
    const { world, pcs } = await linked(t, [first, second]);
    const [tower, notebook] = pcs;
    const cara = tower.deps.people.save({ name: 'Cara' }, 'human').id;
    await quiet(world);
    const { scopes } = notebook.deps.people.require(cara);
    const refused: unknown[] = [];
    for (const pc of pcs) pc.h.services.log.warn = (line: string, data?: unknown) => { if (line === 'synced thing not applied') refused.push({ pc: pc.id, data }); };
    off(world, notebook);
    notebook.deps.people.save({ id: cara, scopes: { ...scopes, startChats: !scopes.startChats } }, 'human');
    tower.h.clock.set(T + 5_000_000); // the removal is the later change
    tower.deps.people.forget(cara); // what remove() ends with; the rig has no chats or tasks to hand over
    on(world, notebook, asked);
    await quiet(world);
    assert.deepEqual(refused, []);
    const line = (pc: Pc) => pc.h.db.get<{ l: number; at: number; h: string }>('SELECT l, at, h FROM feed WHERE kind = ? AND id = ?', [ASSIGNED, `rights:${cara}`]);
    assert.ok(line(notebook));
    assert.deepEqual(line(tower), line(notebook));
    for (const pc of pcs) assert.equal(pc.deps.people.get(cara), undefined, pc.id);
  });

  test(`a device given holds against a PC that changed it later, before it had decisions (${who})`, async (t) => {
    const world = new World();
    const tower = start(world, first);
    give(tower.deps, { devices: [second], to: ANNA });
    // The notebook on the version before: it renames itself later and keeps no decisions. Then it starts with this one.
    const db = company({ ...OWN, self: second });
    const old = start(new World(), second, OWN, db);
    old.h.clock.set(T + 5_000_000);
    old.numbers.put({ list: 'devices', entry: { ...old.numbers.deviceByRef(second)!, name: 'Renamed' } });
    old.stop();
    db.run('DELETE FROM feed WHERE kind = ?', [ASSIGNED]);
    const notebook = start(world, second, OWN, db);
    t.after(() => { tower.stop(); notebook.stop(); });
    off(world, notebook);
    on(world, notebook, asked);
    await quiet(world);
    const device = (pc: Pc) => pc.numbers.deviceByRef(second)!;
    for (const pc of [tower, notebook]) assert.equal(pc.numbers.user(device(pc).user)?.ref, ANNA, pc.id);
  });
}

test('the line that makes somebody a CEO goes with all their devices ahead of it, one held here too', async (t) => {
  const { world, pcs: [tower, notebook] } = await linked(t, [first, second]);
  const hers = tower.numbers.deviceByRef(annaPc)!;
  setHolds(tower.numbers, new Map([[hers.key, { ref: annaPc }]]));
  assert.equal(tower.numbers.held!(hers), true);
  await quiet(world);
  const asks = async (after: number, epoch?: string) => await tower.core.serve({ after, epoch, retry: [], who: notebook.core['who'](first) }, second);
  let page = await asks(0);
  while (page.more) page = await asks(page.next, page.epoch);
  give(tower.deps, { devices: [idOf(tower, 'Pixel')], to: ANNA, ceo: true });
  await quiet(world);
  const { rows } = await asks(page.next, page.epoch);
  const [device, role] = [rows.findIndex((row) => row.k === 'devices' && row.id === String(hers.n)), rows.findIndex((row) => row.k === ASSIGNED && row.s?.role === 'ceo')];
  assert.ok(device >= 0 && device < role, `${device} before ${role}`);
});
