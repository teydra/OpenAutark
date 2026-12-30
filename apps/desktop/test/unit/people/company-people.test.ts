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

test("the CEO's picture and newest name are those the company card said", async (t) => {
  const r = linked(t);
  r.join();
  const picture = { kind: 'image' as const, value: 'a'.repeat(64) };
  keepCeo(r.db, { name: 'Olga Berg', avatar: picture, from: 'dev_company', l: 1, at: 1 });
  const ceo = (await r.list()).get('owner')!;
  assert.deepEqual([ceo.name, ceo.avatar], ['Olga Berg', picture]);
  r.db.run('UPDATE devices SET paired_at = COALESCE(paired_at, added_at) + 1 WHERE self = 1'); // joined anew: what an earlier company said is over
  assert.equal((await r.list()).get('owner')?.name, 'Olga Owner');
});

test('a change in the users list tells the open app about that person', (t) => {
  const r = linked(t);
  r.join();
  const heard: Person[] = [];
  r.bus.on('person.upserted', (person) => heard.push(person));
  r.service.userListed(1);
  r.service.userListed(3);
  r.service.userListed(2); // the person here has their own row, told by its own changes
  assert.deepEqual(heard.map((person) => [person.id, person.name]), [['owner', 'Olga Owner'], ['per_cara', 'Cara']]);
});

test("a CEO's own PC adds nobody: its people rows are the list", async (t) => {
  const r = linked(t);
  createNumbers({ db: r.db, clock: r.clock });
  assert.deepEqual([...(await r.list()).keys()], ['human']);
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

test('a second CEO is listed as one; a tab is offered for the CEO on the company PC, not for a colleague without a known PC', async (t) => {
  const r = linked(t);
  r.join(true);
  const people = await r.list();
  assert.deepEqual([people.get('owner')?.role, people.get('per_max')?.role, people.get('per_cara')?.role], ['ceo', 'ceo', 'member']);
  const s = { db: r.db, people: r.service, devices: { self: () => ({ id: 'dev_mine', name: 'Mine' }), online: () => true } } as unknown as PaneServices;
  assert.deepEqual(paneTargets(s).map((person) => person.id), ['human', 'owner']); // what 'Share with', 'Everyone' and share: ['all'] offer
  assert.equal(placeFor(s, 'owner', undefined, '').pc.id, 'dev_company');
});

test("on a CEO's PC a rename, which gives no number, is announced for the users list", (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  for (const [id, name] of [['human', 'Olga'], ['per_cara', 'Cara']] as const) {
    new PeopleRepo(r.db).save({ id, name, title: '', avatar: { kind: 'initials', value: '' }, status: 'active', owner: id === 'human', scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 1, updatedAt: 1 });
  }
  const numbers = createNumbers({ db: r.db, clock: r.clock, stampIds: true });
  const users = numberKinds({ db: r.db, bus: r.bus } as unknown as RuntimeServices, numbers).find((kind) => kind.name === 'users')!;
  const said: string[] = [];
  t.after(users.listen!((_kind, id) => said.push(id)));
  said.length = 0; // what it says once as it starts
  r.bus.emit('person.upserted', { id: 'per_cara' } as Person);
  r.bus.emit('settings.updated', {} as never);
  assert.deepEqual(said, [numbers.userOf('per_cara')!.n, numbers.userOf('human')!.n].map(String));
});