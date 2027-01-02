// people.list on a member's linked PC: the people table never travels there, so the company's people come from the users list
// and the CEO's picture from the company card. A meeting with the CEO must not read "Former colleague".
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { placeFor, type PaneServices } from '../../../src/runtime/pane/put.ts';
import { paneTargets } from '../../../src/runtime/pane/targets.ts';
import { keepCeo } from '../../../src/runtime/people/company-people.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import { peopleRig } from './rig.ts';

/** Olga's company as her PC lists it: herself, Ben (the member here), Cara and Gil, who has left. */
function linked(t: TestContext) {
  const r = peopleRig();
  t.after(() => r.cleanup());
  r.db.run("INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self) VALUES ('dev_mine', 'Mine', 'pc', 'home', 'fp', 'key_mine', 1)");
  const join = (secondCeo = false): void => {
    const user = (n: number, ref: string, name: string, role: 'ceo' | 'member' = 'member', status: 'active' | 'removed' = 'active') =>
      ({ n, ref, kind: 'human' as const, name, role, status, addedAt: n });
    createNumbers({ db: r.db, clock: r.clock }).join({
      users: [user(1, 'human', 'Olga Owner', 'ceo'), user(2, 'per_ben', 'Ben'), user(3, 'per_cara', 'Cara'), user(4, 'per_gone', 'Gil', 'member', 'removed'),
        ...(secondCeo ? [user(5, 'per_max', 'Max', 'ceo')] : [])],
      devices: [
        { n: 1, user: 1, kind: 'pc', name: 'Office', key: 'key_company', commOnly: false, addedAt: 1, ref: 'dev_company' },
        { n: 2, user: 2, kind: 'pc', name: 'Mine', key: 'key_mine', commOnly: false, addedAt: 2, ref: 'dev_mine', addedBy: 1 },
      ],
    }, { user: 2, device: 2 });
    new DevicesRepo(r.db).patch('dev_company', { joinedAs: 'employee' }); // the link says which PC is the company's (sync/own-room.ts)
  };
  const list = async () => new Map((await r.owner.call<Person[]>('people.list')).map((person) => [person.id, person]));
  return { ...r, join, list, addPerson: r.join };
}

test("a linked PC lists the CEO as `owner` and the colleagues, read only", async (t) => {
  const r = linked(t);
  r.join();
  const people = await r.list();
  assert.deepEqual([...people.keys()].sort(), ['human', 'owner', 'per_cara', 'per_gone'], 'the person themselves once, under `human`');
  const ceo = people.get('owner')!;
  assert.deepEqual([ceo.name, ceo.role, ceo.fromEmployer, ceo.owner], ['Olga Owner', 'ceo', true, false]);
  assert.equal(people.get('per_cara')?.name, 'Cara');
  assert.equal(people.get('per_gone')?.status, 'revoked', 'who left keeps their name on old lines');
  assert.equal(r.service.nameOf('owner'), 'Olga Owner');
  assert.equal(r.service.known('per_cara')?.name, 'Cara');
  assert.equal(r.service.get('owner'), undefined, 'no row of their own here: nothing to edit');
});

/** What an app before the one pairing flow stored on an employee's PC. */
const told = (r: ReturnType<typeof linked>) => new KvRepo(r.db).set('company.employer', 'facts', { company: 'Berg GmbH', people: [{ id: 'owner', name: 'Max Berg', title: '', ceo: true }] }, 1);

test("a PC that was an employee's and is a CEO's now lists each person once; what the old app stored only names old lines", async (t) => {
  const r = linked(t);
  createNumbers({ db: r.db, clock: r.clock });
  told(r);
  new PeopleRepo(r.db).save({ id: 'per_max', name: 'Max Berg', title: 'CEO', avatar: { kind: 'initials', value: '' }, status: 'active', owner: false, role: 'ceo', scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 1, updatedAt: 1 });
  const people = await r.list();
  assert.deepEqual([...people.values()].filter((person) => !person.nameOnly).map((person) => person.id).sort(), ['human', 'per_max'], 'every list shows him once');
  assert.equal(people.get('owner')?.name, 'Max Berg', 'the app still finds the name for a line he wrote as `owner`');
  assert.equal(r.service.nameOf('owner'), 'Max Berg');
  const s = { db: r.db, people: r.service, devices: { self: () => ({ id: 'dev_mine', name: 'Mine' }), online: () => true } } as unknown as PaneServices;
  assert.deepEqual(paneTargets(s).map((person) => person.id), ['human', 'per_max']);
  const phone = await r.addPerson('Cara'); // in her own session `owner` is this PC's CEO, and only they
  assert.deepEqual((await phone.client.call<Person[]>('people.list')).filter((person) => person.id === 'owner').map((person) => person.name), [r.service.nameOf('human')]);
});

test("an old employee's PC, which has no people of its own, still lists whom its company named", async (t) => {
  const r = linked(t);
  createNumbers({ db: r.db, clock: r.clock });
  told(r);
  const ceo = (await r.list()).get('owner');
  assert.deepEqual([ceo?.name, ceo?.nameOnly], ['Max Berg', undefined]);
});
