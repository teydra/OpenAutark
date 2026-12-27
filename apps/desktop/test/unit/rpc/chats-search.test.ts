// Synthetic transport scopes at the registered handler. All chat, token and membership rows live in memory.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ParamsOf, ResultOf } from '../../../src/shared/api/methods.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { register } from '../../../src/runtime/rpc/handlers/chats.ts';
import { HandlerTable, type HandlerContext, scopeDenial } from '../../../src/runtime/rpc/table.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { agent, harness } from '../chat/harness.ts';

const ada = { kind: 'owner', agentId: 'ag_ada' } as const; // http/ws.ts after proof verification
const owner = { kind: 'owner', person: true } as const;

function fixture(t: TestContext) {
  const h = harness();
  t.after(() => h.db.close());
  h.org.add(agent(ada.agentId, 'Ada'));
  h.org.add(agent('ag_tom', 'Tom'));
  const settings = new SettingsStore({ bus: h.bus, clock: h.clock });
  h.services.settings = settings;
  settings.update({ profile: { name: 'Sam' } });
  const people = new PeopleService({ db: h.db, clock: h.clock, bus: h.bus, log: h.services.log, settings, services: () => h.services });
  h.services.people = people;
  people.ensureOwner();
  function join(role: 'member' | 'ceo') {
    const person = people.save({ name: role === 'member' ? 'Mia' : 'Lee', role });
    const device = people.tokens.issue(person.id, 'Test');
    people.joinedWith(person.id, { id: device.deviceId, name: 'Test' });
    const scope = people.authenticate(device.token);
    assert.ok(scope?.kind === 'person');
    return scope;
  }
  const table = new HandlerTable();
  register(table);
  const entry = table.get('chats.search')!;
  async function search(scope: ClientScope, params: ParamsOf<'chats.search'>) {
    const ctx = { scope, services: h.services, signal: new AbortController().signal } as HandlerContext;
    return await entry.handler(params, ctx) as ResultOf<'chats.search'>;
  }
  const chat = (agentIds: string[]) => h.chats.create({ title: 'Garden', agentIds, createdBy: 'human' }).id;
  const post = (conversationId: string, body = 'orchid') => {
    h.clock.advance(1);
    return h.chats.send({ conversationId, authorId: 'human', body });
  };
  return { ...h, settings, people, join, entry, search, chat, post };
}

for (const ranked of [false, true]) {
  test(`chats.search scopes the agent before the limit, globally and in one chat (ranked=${ranked})`, async t => {
    const f = fixture(t);
    if (ranked) f.settings.update({ chat: { rankedSearch: true } });
    const first = f.chat([ada.agentId]);
    const second = f.chat([ada.agentId, 'ag_tom']);
    const other = f.chat(['ag_tom']);
    const one = f.post(first);
    const two = f.post(second);
    f.post(other, 'orchid iris');
    const text = ranked ? 'orchid iris' : 'orch';
    const calls = t.mock.method(f.chats, 'search');
    const params = { text, limit: 1, agentId: 'ag_tom', memberId: 'human' };
    const all = await f.search(ada, params);
    assert.deepEqual(all.map(hit => hit.message.id), [two.id]);
    const single = await f.search(ada, { ...params, conversationId: first });
    assert.deepEqual(single, [{ message: f.chats.message(one.id), conversationTitle: 'Sam · Garden', snippet: 'orchid' }]);
    assert.deepEqual(calls.mock.calls.map(call => call.arguments[1]), [
      { memberId: ada.agentId, conversationId: undefined, limit: 1 },
      { memberId: ada.agentId, conversationId: first, limit: 1 },
    ]);
    await assert.rejects(f.search(ada, { text, conversationId: other }), { code: 'not_found' });
    f.chats.setMembers(first, { remove: [ada.agentId] }, 'human');
    await assert.rejects(f.search(ada, { text, conversationId: first }), { code: 'not_found' });
    assert.equal(calls.mock.callCount(), 2);
    assert.deepEqual((await f.search(ada, { text })).map(hit => hit.message.id), [two.id]);
  });
}

test('sidebar search skips other people’s chats before filling its limit; scoped access stays the same', async t => {
  const f = fixture(t);
  const member = f.join('member');
  const first = f.post(f.chat(['ag_tom']));
  const other = f.chats.create({ title: 'Private garden', createdBy: member.personId, people: [member.personId], humans: false, agentIds: ['ag_tom'] });
  for (let i = 0; i < 6; i++) {
    f.clock.advance(1);
    f.chats.send({ conversationId: other.id, authorId: 'ag_tom', body: 'orchid' });
  }
  const params = { text: 'orchid', sidebar: true, limit: 1 };
  assert.deepEqual((await f.search(owner, params)).map(hit => hit.message.id), [first.id]);
  assert.deepEqual((await f.search(member, params)).map(hit => hit.message.conversationId), [other.id]);
  assert.equal((await f.search(owner, { ...params, sidebar: false }))[0]?.message.conversationId, other.id);
  assert.equal((await f.search(owner, { ...params, conversationId: other.id }))[0]?.message.conversationId, other.id);
});

test('a hidden personal chat is found from the sidebar and can be searched inside', async t => {
  const f = fixture(t);
  const { id } = f.chats.create({ title: 'Notes', createdBy: 'human', agentIds: ['ag_tom'], settings: { hiddenFromList: true } });
  f.post(id);
  assert.deepEqual((await f.search(owner, { text: 'orchid', sidebar: true })).map(hit => hit.message.conversationId), [id]);
  assert.equal((await f.search(owner, { text: 'orchid', conversationId: id })).length, 1);
});

test('chats.search rejects unbound, ambiguous and inactive callers before reading chats', async t => {
  const f = fixture(t);
  const person = f.join('member');
  f.people.removeDevice(person.personId, person.deviceId);
  f.org.add(agent('ag_old', 'Old', { archivedAt: 1 }));
  f.org.agents.set('ag_mismatch', f.org.require(ada.agentId));
  const unsupported: ClientScope[] = [
    { kind: 'peer', deviceId: 'pc' }, { kind: 'agent', agentId: ada.agentId, runId: 'run_test' },
  ];
  for (const scope of unsupported) assert.equal(scopeDenial(f.entry.rule, scope), 'scope');
  const denied: ClientScope[] = [
    ...unsupported, person, undefined as never, { kind: 'owner' }, { ...ada, person: true }, { ...ada, main: true },
    { ...ada, desktop: true }, { ...ada, agentId: '' }, { ...ada, agentId: ' ' }, { ...ada, agentId: 'human' },
    { ...ada, agentId: 'ag_missing' }, { ...ada, agentId: 'ag_old' }, { ...ada, agentId: 'ag_mismatch' },
    { kind: 'device', deviceId: '' }, { kind: 'device', deviceId: 'dev_test', agentId: ada.agentId } as ClientScope,
  ];
  const reads = t.mock.method(f.chats, 'search');
  const gets = t.mock.method(f.chats, 'get');
  for (const params of [{ text: 'orchid' }, { text: 'orchid', conversationId: 'ch_test' }]) {
    for (const scope of denied) await assert.rejects(f.search(scope, params), { code: 'forbidden' });
    for (const key of ['agentId', 'memberId']) {
      await assert.rejects(f.search({ kind: 'owner' }, { ...params, [key]: ada.agentId }), { code: 'forbidden' });
    }
  }
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(gets.mock.callCount(), 0);
});

test('chats.search preserves owner and device access, person history and projection, and CEO company access', async t => {
  const f = fixture(t);
  const member = f.join('member');
  const ceo = f.join('ceo');
  const company = f.chat([ada.agentId, 'ag_tom']);
  const own = f.chat(['ag_tom']);
  f.post(company);
  f.clock.advance(1);
  f.chats.setMembers(company, { add: [member.personId] }, 'human');
  const shared = f.post(company);
  f.post(own);
  f.settings.update({ chat: { rankedSearch: true } });
  const calls = t.mock.method(f.chats, 'search');
  for (const conversationId of [undefined, company]) {
    const params = { text: 'orch', conversationId };
    const hits = await f.search(member, params);
    assert.deepEqual(hits.map(hit => [hit.message.id, hit.message.authorId]), [[shared.id, 'owner']]);
    assert.equal((await f.search(ceo, params)).length, 2);
    for (const scope of [owner, { ...owner, main: true }, { ...owner, desktop: true }, { kind: 'device', deviceId: 'dev_test' }] as ClientScope[]) {
      assert.equal((await f.search(scope, params)).length, conversationId ? 2 : 3);
    }
  }
  for (const scope of [member, ceo]) await assert.rejects(f.search(scope, { text: 'orch', conversationId: own }), { code: 'not_found' });
  for (const call of calls.mock.calls) assert.equal('memberId' in call.arguments[1]!, false);
});
