// Many chats at once (`chats.loaded`, devices/sync/chat-hold.ts) and the sign that they still load (`chats.loading`) over the
// RPC server: a window and a phone get both, another CEO's own chats left out as they are one by one; an employee's app
// and the pages of a window get neither; and who joins while the chats load learns it at once, a CLI only news.
// Owns: these assertions only. Never: when the two events are made (devices/sync-chats-first.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { peopleRig } from '../people/rig.ts';
import { FIRST, MARA, OTTO, pc } from './ceo-pc.ts';
import { PHONE, settle, TestClient } from './s1-helpers.ts';

const WINDOW: ClientScope = { kind: 'owner', desktop: true, person: true };
const CLI: ClientScope = { kind: 'owner' };
const joins = async (client: TestClient) => { await client.call('events.subscribe', { topics: ['chats'] }); await settle(); return client; };
const ids = (client: TestClient) => client.events('chats.loaded').map(({ data }) => (data as { chats: ConversationSummary[] }).chats.map((chat) => chat.id));
const signs = (client: TestClient) => client.events('chats.loading').map(({ data }) => (data as { loading: boolean }).loading);

for (const user of [1, 2] as const) {
  test(`CEO ${user}: many chats at once leave out the other CEO's own, and say nothing when there is none of theirs`, async (t: TestContext) => {
    const at = pc(t, user);
    const clients = await Promise.all([at.window, at.phone].map(joins));
    const session = await joins(new TestClient(at.server, { kind: 'owner', agentId: 'ag_office' }));
    const [mine, theirs] = [at.chats.summary(at.mine.id), at.chats.summary(at.theirs.id)];
    at.bus.emit('chats.loaded', { chats: [theirs, mine] });
    at.bus.emit('chats.loaded', { chats: [theirs] });
    await settle();
    for (const client of clients) assert.deepEqual(ids(client), [[mine.id]]);
    assert.deepEqual(ids(session), [[theirs.id, mine.id], [theirs.id]], 'an agent\'s own session hears both, as it does one by one');
  });
}

test('agent sessions see the same restricted meeting rows in a batch as one by one', async (t) => {
  const at = pc(t, 1);
  const meeting = at.chats.create({ agentIds: [OTTO], createdBy: 'human', lead: OTTO, settings: { meeting: 'restricted' } });
  const chats = [at.chats.summary(meeting.id), at.chats.summary(at.mine.id)];
  const [member, other] = await Promise.all([OTTO, MARA].map((agentId) => joins(new TestClient(at.server, { kind: 'owner', agentId }))));
  at.bus.emit('chats.loaded', { chats });
  for (const chat of chats) at.bus.emit('conversation.upserted', chat);
  await settle();
  for (const client of [member, other]) {
    const singles = client.events('conversation.upserted').map(({ data }) => (data as ConversationSummary).id);
    assert.deepEqual(singles, client === member ? [meeting.id, at.mine.id] : [at.mine.id]);
    assert.deepEqual(ids(client), [singles]);
  }
});

test('one CEO alone: the window and the phone get the whole list in one event', async (t) => {
  const at = pc(t, 1, [FIRST]);
  const clients = await Promise.all([at.window, at.phone].map(joins));
  const chats = [at.chats.summary(at.mine.id), at.chats.summary(at.theirs.id)];
  at.bus.emit('chats.loaded', { chats });
  await settle();
  for (const client of clients) assert.deepEqual(client.events('chats.loaded').map(({ data }) => data), [{ chats }]);
});

test('an employee\'s app and the pages of a window get neither: the one hears its own chats one by one, the others no chat rows at all', async (t) => {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg');
  const chat = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: 'Owner only' });
  await joins(anna.client);
  const page = await joins(new TestClient(r.server, { kind: 'owner', guest: true, page: true }));
  const window = await joins(new TestClient(r.server, WINDOW));
  r.bus.emit('chats.loading', { loading: true });
  r.bus.emit('chats.loaded', { chats: [r.chats.summary(chat.id)] });
  await settle();
  assert.deepEqual([ids(window), signs(window)], [[[chat.id]], [true]], 'control: they were sent');
  for (const client of [anna.client, page]) assert.deepEqual([ids(client), signs(client)], [[], []]);
});

test('who opens the app while the chats load learns it at once, and that it is over; a CLI hears only news', async (t) => {
  const at = pc(t, 1, [FIRST]);
  at.bus.emit('chats.loading', { loading: true }); // before any window is open
  const [window, phone, cli] = await Promise.all([WINDOW, PHONE, CLI].map((scope) => joins(new TestClient(at.server, scope))));
  assert.deepEqual([signs(window), signs(phone), signs(cli)], [[true], [true], []]);
  at.bus.emit('chats.loading', { loading: false });
  await settle();
  assert.deepEqual([signs(window), signs(phone), signs(cli)], [[true, false], [true, false], [false]]);
  assert.deepEqual(signs(await joins(new TestClient(at.server, WINDOW))), [false], 'a later window hears that nothing loads');
});
