// Two CEOs of one company, at the door of one PC: the calls of the other's own chat with an agent. A running one stands in no
// list of running calls, unless the person of this PC is in it with one of their devices: a live voice ends once its call has
// left that list. A ring there shows only on a device it names. The Calls page leaves them out before its limit counts.
// Owns: calls.live, ring ends after reconnect, and calls.recent, through the real server (rpc/ring-device.ts, rpc/own-events.ts,
// calls/cleared.ts). Never: who is rung (calls/live), starting or ending a call (calls/call-log.ts), or audio.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ownerPersonId, writeCallRow } from '../../../src/runtime/calls/call-row.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { CallJoin, CallRecord } from '../../../src/shared/model/call.ts';
import type { RingDevice } from '../../../src/shared/model/call-live.ts';
import { type At, FIRST, OTTO, pc } from './ceo-pc.ts';
import { OWNER, PHONE, settle, TestClient } from './s1-helpers.ts';

const session = (at: At) => new TestClient(at.server, { kind: 'owner', agentId: OTTO });

function withCalls(t: TestContext, user: 1 | 2, users?: UserEntry[]) {
  const at = pc(t, user, users);
  Object.assign(at.services, { secrets: { redact: (text: string) => text }, devices: { online: () => true } });
  const { rings } = createCalls(at.services);
  t.after(() => stopCalls(at.services));
  /** A call of `personId` in a chat, held by another PC as it comes by sync; returns its row's id. */
  const call = (conversationId: string, id: string, personId: string, over: Partial<CallRecord> = {}) => {
    at.clock.advance(1000);
    const record: CallRecord = { id, participant: 'device:pc', name: 'Their PC', pc: 'dev_far', personId, startedAt: at.clock.now(), lines: [], ...over };
    return at.chats.send({
      conversationId, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [],
      meta: { status: { type: 'note', text: 'Call' }, call: record },
    }).id;
  };
  return { at, rings, call };
}
type Listed = { calls: Array<{ callId: string }> };
const ids = (answer: unknown) => (answer as Listed).calls.map((call) => call.callId).sort();
const live = async (client: TestClient) => ids(await client.call('calls.live'));
const recent = async (client: TestClient, limit?: number) => ids(await client.call('calls.recent', limit ? { limit } : {}));

for (const user of [1, 2] as const) {
  test(`CEO ${user}: a call running in the other CEO's chat is listed only while this person is in it`, async (t) => {
    const { at, call } = withCalls(t, user);
    const [agents, me] = [session(at), ownerPersonId(at.services)];
    for (const client of [at.window, at.phone, agents]) await client.call('events.subscribe', { topics: ['chats'] });
    const told = (client: TestClient) => ids(client.events('calls.live').at(-1)!.data);
    call(at.mine.id, 'call_mine', me);
    const row = call(at.theirs.id, 'call_theirs', 'user:9');
    await settle();
    for (const client of [at.window, at.phone]) assert.deepEqual([await live(client), told(client)], [['call_mine'], ['call_mine']]);
    assert.deepEqual(told(agents), ['call_mine', 'call_theirs'], 'an agent\'s own session is told of all');

    const leg: CallJoin = { participant: 'device:dev_phone', name: 'My phone', pc: 'dev_far', personId: me };
    writeCallRow(at.services, row, (record) => ({ ...record, joined: [leg] }));
    await settle();
    const both = ['call_mine', 'call_theirs'];
    for (const client of [at.window, at.phone]) assert.deepEqual([await live(client), told(client)], [both, both], 'on all devices of the person');

    writeCallRow(at.services, row, (record) => ({ ...record, joined: [] }));
    await settle();
    for (const client of [at.window, at.phone]) assert.deepEqual([await live(client), told(client)], [['call_mine'], ['call_mine']]);
  });

  test(`CEO ${user}: a ring in the other CEO's chat is listed only on a device it names`, async (t) => {
    const { at, rings } = withCalls(t, user);
    const ring = async (conversationId: string, devices?: RingDevice[]) => (await rings.ring({ conversationId, agentId: OTTO, why: 'Budget', devices })).callId;
    const lists = async () => [await live(at.window), await live(at.phone)];
    await ring(at.theirs.id);
    assert.deepEqual(await lists(), [[], []], 'it names nobody, so it is for the other CEO');
    const mine = await ring(at.mine.id);
    assert.deepEqual(await lists(), [[mine], [mine]], 'a ring in their own chat as before');
  });

  test(`CEO ${user}: a ring in the other CEO's chat that names this person's phone is listed there`, async (t) => {
    const { at, rings } = withCalls(t, user);
    const { callId } = await rings.ring({ conversationId: at.theirs.id, agentId: OTTO, why: 'Budget', devices: [{ device: 'dev_phone', name: 'Phone', alert: 'sound' }] });
    assert.deepEqual([await live(at.window), await live(at.phone)], [[], [callId]]);
  });
  test(`CEO ${user}: a phone that reconnects during a ring hears when another PC answers`, async (t) => {
    const { at, call } = withCalls(t, user);
    at.window.detach();
    at.phone.detach(); // no listener on the server when the ring arrives
    const row = call(at.theirs.id, 'call_far', 'user:9', {
      ring: { by: OTTO, why: 'Budget', until: at.clock.now() + 60_000, devices: ['dev_phone'] },
    });
    const window = new TestClient(at.server, OWNER);
    const phone = new TestClient(at.server, PHONE);
    for (const client of [window, phone]) await client.call('events.subscribe', { topics: ['system'] });
    assert.deepEqual([await live(window), await live(phone)], [[], ['call_far']]);
    assert.deepEqual(phone.events('notify'), [], 'it learned of the ring only through calls.live');

    assert.ok(writeCallRow(at.services, row, (record) => ({ ...record, ring: { ...record.ring!, answeredAt: at.clock.now() } })));
    await settle();
    assert.deepEqual(window.events('notify'), []);
    assert.deepEqual(phone.events('notify').map((event) => (event.data as { call: unknown }).call), [
      { id: 'call_far', until: 0, devices: [{ device: 'dev_phone', name: 'dev_phone', alert: 'sound' }] },
    ]);
  });

  test(`CEO ${user}: newer calls of the other CEO do not push one's own off the Calls page`, async (t) => {
    const { at, call } = withCalls(t, user);
    const over = { endedAt: at.clock.now() + 60_000 };
    for (const id of ['mine_1', 'mine_2']) call(at.mine.id, id, ownerPersonId(at.services), over);
    for (const id of ['theirs_1', 'theirs_2', 'theirs_3']) call(at.theirs.id, id, 'user:9', over);
    for (const client of [at.window, at.phone]) {
      assert.deepEqual([await recent(client, 1), await recent(client, 2), await recent(client)], [['mine_2'], ['mine_1', 'mine_2'], ['mine_1', 'mine_2']]);
    }
  });
}

test('with one CEO every call is listed, running and on the Calls page', async (t) => {
  const { at, call } = withCalls(t, 1, [FIRST]);
  await at.window.call('events.subscribe', { topics: ['chats'] });
  const both = ['call_mine', 'call_theirs'];
  call(at.mine.id, 'call_mine', ownerPersonId(at.services));
  call(at.theirs.id, 'call_theirs', 'user:9');
  await settle();
  assert.deepEqual([await live(at.window), await live(at.phone), ids(at.window.events('calls.live').at(-1)!.data)], [both, both, both]);
  assert.deepEqual([await recent(at.phone), await recent(at.phone, 1)], [both, ['call_theirs']]);
});
