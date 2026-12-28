// Room access is not presence: this roster only names eligible identities.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { roomRoster } from '../../../src/runtime/calls/topics/roster.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { markOrigin } from '../../../src/runtime/devices/sync/employee.ts';
import { createNumbers, giveUser } from '../../../src/runtime/numbers/index.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { DEFAULT_PERSON_SCOPES, type Person } from '../../../src/shared/model/people.ts';
import { agent, harness } from '../chat/harness.ts';

const first = HUMAN_ID, second = 'per_secondceo', staff = 'per_employee1', pending = 'per_pending01';
const host = 'ag_host', outsider = 'ag_outsider', archived = 'ag_archived', paused = 'ag_paused';

function rig(t: TestContext, self = first) {
  const h = harness();
  t.after(() => h.db.close());
  const now = h.clock.now();
  const people = new PeopleRepo(h.db);
  const numberPerson = (id: string, name: string, title: string, role: Person['role'], status: Person['status']) => {
    people.save({ id, name, title, role, owner: false, status, scopes: DEFAULT_PERSON_SCOPES,
      avatar: { kind: 'initials', value: name[0]! }, createdAt: now, updatedAt: now });
    return `user:${giveUser(h.db, id, 'human', now)}`;
  };
  const ids = {
    first: `user:${giveUser(h.db, first, 'human', now)}`,
    second: numberPerson(second, 'Kim', 'Co-CEO', 'ceo', 'active'),
    staff: numberPerson(staff, 'Lee', 'Designer', 'member', 'active'),
  };
  numberPerson(pending, 'Pat', 'Engineer', 'member', 'invited');
  new DevicesRepo(h.db).upsert({ id: 'dev_local', kind: 'pc', role: 'home', name: 'Never the person name',
    fingerprint: 'fp_local', addresses: [], caps: {}, status: 'online', self: true, pairedAt: now, personId: self });
  h.services.numbers = createNumbers({ db: h.db, clock: h.clock, ownerName: () => 'Kim' });
  Object.assign(h.services, { settings: { get: () => ({ profile: { name: 'Kim' } }) } });
  h.org.add(agent(host, 'Kim', { role: 'Facilitator' }));
  h.org.add(agent(outsider, 'Rin'));
  h.org.add(agent(archived, 'Ari', { archivedAt: now }));
  h.org.add(agent(paused, 'Vic', { status: 'paused' }));
  const read = (room: string, viewer = host) => roomRoster(h.services, room, viewer);
  const keys = (room: string, viewer?: string) => read(room, viewer).map(({ id }) => id).sort();
  return { ...h, ids, people, read, keys };
}

test('a company room includes both CEOs and eligible agents without member rows', t => {
  const { chats, ids, keys, read } = rig(t);
  const room = chats.create({ id: 'ch_company', createdBy: host, humans: false, agentIds: [host], settings: { room: true } });
  const expected = [host, outsider, ids.first, ids.second].sort();
  assert.deepEqual(keys(room.id, outsider), expected, 'a current company agent does not need a seat in the chat');
  assert.deepEqual(read(room.id).filter(c => c.name === 'Kim').map(c => [c.id, c.kind, c.role]), [
    [host, 'agent', 'Facilitator'], [ids.first, 'person', 'CEO'], [ids.second, 'person', 'Co-CEO'],
  ], 'the agent and both people keep their own IDs even with identical names');
  for (const viewer of [archived, paused, 'ag_unknown']) assert.deepEqual(read(room.id, viewer), []);

  chats.setMembers(room.id, { add: [staff] }, first, { quiet: true });
  assert.deepEqual(keys(room.id), [...expected, ids.staff].sort(), 'an employee with a room membership is eligible');
});

test('the human row in a restricted meeting of the second CEO means only that CEO', t => {
  const { chats, ids, read, keys } = rig(t, second);
  const room = chats.create({ id: 'ch_second', createdBy: first, agentIds: [host], settings: { meeting: 'restricted' } });
  assert.equal(room.settings.ownOf, second, 'the chat is created from the second CEO PC');
  assert.deepEqual(keys(room.id), [host, ids.second].sort());
  assert.deepEqual(read(room.id, outsider), []);
});

test('restricted rooms use current membership and active people, not stale member rows', t => {
  const { chats, ids, keys, people, read, clock } = rig(t);
  const room = chats.create({ id: 'ch_private', createdBy: first, agentIds: [host, archived, paused],
    people: [staff, pending], settings: { meeting: 'restricted' } });
  assert.deepEqual(keys(room.id), [host, ids.first, ids.staff].sort());
  for (const viewer of [archived, paused, outsider]) assert.deepEqual(read(room.id, viewer), []);

  people.save({ ...people.get(staff)!, status: 'revoked', revokedAt: clock.now() });
  assert.ok(chats.members(room.id).some(m => m.memberId === staff && m.leftAt === undefined));
  assert.deepEqual(keys(room.id), [host, ids.first].sort(), 'revocation takes effect before the chat membership catches up');
  chats.setMembers(room.id, { remove: [host] }, first, { quiet: true });
  assert.deepEqual(read(room.id), [], 'a former room member cannot read the roster');
});

test('an employee PC distinguishes its own room from the employer room', t => {
  const { chats, clock, db, ids, keys, read } = rig(t, staff);
  const room = chats.create({ id: 'ch_seat', createdBy: first, agentIds: [host], settings: { room: true } });
  markOrigin(db, { t: 'agents', id: outsider }, 'dev_employer', clock.now());
  assert.deepEqual(keys(room.id), [host, ids.staff].sort(), 'human is the employee here, not the CEO');
  assert.deepEqual(read(room.id, outsider), [], 'a synced employer agent is not local to the employee company');

  markOrigin(db, { t: 'conversations', id: room.id }, 'dev_employer', clock.now());
  assert.deepEqual(read(room.id), [], 'a local agent cannot discover the employer room');
});

test('a missing, ordinary or archived conversation yields no roster', t => {
  const { chats, read } = rig(t);
  assert.deepEqual(read('ch_missing'), []);
  const ordinary = chats.create({ id: 'ch_ordinary', createdBy: first, agentIds: [host] });
  assert.deepEqual(read(ordinary.id), []);
  const room = chats.create({ id: 'ch_archive', createdBy: first, agentIds: [host], settings: { meeting: 'restricted' } });
  assert.notDeepEqual(read(room.id), []);
  chats.archive(room.id);
  assert.deepEqual(read(room.id), []);
});
