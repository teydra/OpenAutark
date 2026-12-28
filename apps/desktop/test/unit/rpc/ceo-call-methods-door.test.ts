// Two CEOs of one company, at the door of one PC: a call method that names a chat is refused for the other's own chat with an
// agent, before anything is started, written or sent. Chat ids are counted numbers, so one can be guessed. The first CEO may
// read that chat and hears "forbidden"; a later one hears "not found". A person whose call it is already goes on: they are in
// it with one of their devices, or it rings on this one.
// A ring of the other CEO cannot be declined from here either.
// The methods that name only a call (role, floorTap, invite) ask for its chat the same way, before they change it or name its PC.
// Owns: calls.start, recordStart, realtimeOpen, peers, signal, voiceMiss, decline, role, floorTap and invite through the real server (rpc/ring-device.ts mayCall).
// Never: the lists of calls (ceo-calls-door.test.ts), whom an agent rings (tools/call-ceos.test.ts), or how a call runs.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { FakeHub } from '../calls/live/fake-hub.ts';
import { code, FIRST, MARA, OTTO, pc } from './ceo-pc.ts';
import { TestClient } from './s1-helpers.ts';

// Peers and signals go only to the app's own window and to a phone on a secured line (rpc/call-signal.ts callSignalKey).
const WINDOW: ClientScope = { kind: 'owner', person: true, desktop: true };
const SECURE_PHONE: ClientScope = { kind: 'device', deviceId: 'dev_phone', secure: true };

function withCalls(t: TestContext, user: 1 | 2, users?: UserEntry[]) {
  const at = pc(t, user, users);
  Object.assign(at.services, { secrets: { redact: (text: string) => text }, devices: { online: () => true, list: () => [] } });
  const { rings } = createCalls(at.services);
  t.after(() => stopCalls(at.services));
  /** A call held by another PC, as it comes by sync; `personId` is in it with a phone. */
  const running = (conversationId: string, id: string, personId: string) => {
    const record: CallRecord = {
      id, participant: 'device:dev_far_phone', name: 'A phone', pc: 'dev_far', personId, startedAt: at.clock.now(), lines: [],
    };
    at.chats.send({
      conversationId, body: 'Call', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [],
      meta: { status: { type: 'note', text: 'Call' }, call: record },
    });
  };
  const lines = (id: string) => at.chats.messages(id, { limit: 50 }).length;
  const group = at.chats.create({ title: 'Office', agentIds: [OTTO, MARA], createdBy: 'human' }).id;
  const window = new TestClient(at.server, WINDOW), phone = new TestClient(at.server, SECURE_PHONE);
  return { at, rings, running, lines, group, window, phone };
}

const callId = 'call_1';
const METHODS: Array<[string, Record<string, unknown>]> = [
  ['calls.start', {}],
  ['calls.start', { callId }],
  ['calls.recordStart', { callId }],
  ['calls.realtimeOpen', {}],
  ['calls.realtimeOpen', { callId }],
  ['calls.peers', { callId }],
  ['calls.signal', { callId, to: 'pc:dev_far', data: { op: 'hello' } }],
  ['calls.voiceMiss', { callId, engine: 'gpt-live', why: 'no microphone' }],
];

for (const user of [1, 2] as const) {
  const refused = user === 1 ? 'forbidden' : 'not_found';

  test(`CEO ${user}: no call method works on the other CEO's own chat, and nothing is left in it`, async (t) => {
    const { at, lines, group, window, phone } = withCalls(t, user);
    const before = lines(at.theirs.id);
    for (const client of [window, phone]) {
      for (const [method, params] of METHODS) {
        assert.equal(await code(client, method, { conversationId: at.theirs.id, ...params }), refused, `${method} ${JSON.stringify(params)}`);
        for (const conversationId of [at.mine.id, group]) {
          assert.notEqual(await code(client, method, { conversationId, ...params }), 'forbidden', `${method} in a chat of theirs`);
        }
      }
    }
    assert.equal(lines(at.theirs.id), before);
  });

  test(`CEO ${user}: a call starts in their own chat and in a group`, async (t) => {
    const { at, group, window } = withCalls(t, user);
    for (const conversationId of [at.mine.id, group]) {
      const started = await window.call<{ callId: string }>('calls.start', { conversationId });
      assert.ok(started.callId);
      assert.deepEqual((await window.call<{ peers: unknown[] }>('calls.peers', { conversationId, callId: started.callId })).peers, []);
    }
  });

  test(`CEO ${user}: whoever is in a call of the other CEO's chat already is not cut off`, async (t) => {
    const { at, running, window, phone } = withCalls(t, user);
    running(at.theirs.id, callId, 'user:9');
    assert.equal(await code(window, 'calls.peers', { conversationId: at.theirs.id, callId }), refused, 'a stranger to that call');
    running(at.theirs.id, 'call_2', ownerPersonId(at.services));
    for (const client of [window, phone]) {
      assert.equal(await code(client, 'calls.peers', { conversationId: at.theirs.id, callId: 'call_2' }), undefined);
    }
  });

  test(`CEO ${user}: a ring that names this device can be answered or declined on it, any other ring there cannot`, async (t) => {
    const { at, rings, window, phone } = withCalls(t, user);
    const stillRings = (id: string) => rings.live().some((call) => call.callId === id && call.state === 'ringing');
    const ring = (device?: string) => rings.ring({
      conversationId: at.theirs.id, agentId: OTTO, why: 'Budget', ...(device ? { devices: [{ device, name: 'Rung', alert: 'sound' as const }] } : {}),
    });
    for (const device of [undefined, 'dev_far']) {
      const { callId: id } = await ring(device);
      assert.equal(await code(window, 'calls.start', { conversationId: at.theirs.id, callId: id }), refused, String(device));
      assert.equal(await code(window, 'calls.decline', { callId: id }), refused, String(device));
      assert.equal(stillRings(id), true, 'it rings on for the other CEO');
      at.clock.advance(60_000);
    }
    const { callId: id } = await ring('pc');
    assert.equal(await code(phone, 'calls.start', { conversationId: at.theirs.id, callId: id }), refused, 'it rings on the PC only');
    assert.equal(await code(phone, 'calls.decline', { callId: id }), refused, 'it rings on the PC only');
    assert.equal((await window.call<{ callId: string }>('calls.start', { conversationId: at.theirs.id, callId: id })).callId, id);
    at.clock.advance(60_000);
    const again = await ring('pc');
    await window.call('calls.decline', { callId: again.callId });
    assert.equal(stillRings(again.callId), false);
  });

  test(`CEO ${user}: a ring in their own chat is declined as before, on the PC and on the phone`, async (t) => {
    const { at, rings, window, phone } = withCalls(t, user);
    for (const client of [window, phone]) {
      const { callId: id } = await rings.ring({ conversationId: at.mine.id, agentId: OTTO, why: 'Budget' });
      await client.call('calls.decline', { callId: id });
      assert.equal(rings.live().length, 0);
      at.clock.advance(60_000);
    }
  });
}

for (const user of [1, 2] as const) {
  const refused = user === 1 ? 'forbidden' : 'not_found';
  const LIVE: Array<[string, Record<string, unknown>]> = [
    ['calls.role', { agentId: MARA, role: 'listening' }], ['calls.floorTap', { agentId: OTTO, op: 'grant' }], ['calls.invite', { agents: [MARA] }],
  ];

  test(`CEO ${user}: a running call of the other CEO's own chat is not changed by its id, and its PC is not named`, async (t) => {
    const { at, running, group, window, phone } = withCalls(t, user);
    const hub = new FakeHub(() => at.clock.now());
    useCallHub(at.services, hub);
    const live = (id: string, conversationId: string) => hub.open({ callId: id, conversationId, lead: OTTO, agents: [{ id: OTTO, name: 'Otto' }] });
    live('live_theirs', at.theirs.id);
    live('live_group', group);
    running(at.theirs.id, 'far_theirs', 'user:9');
    running(group, 'far_group', 'user:9');
    for (const client of [window, phone]) {
      for (const [method, params] of LIVE) {
        const answer = async (id: string) => (await client.request(method, { callId: id, ...params })).error;
        assert.equal((await answer('live_theirs'))?.code, refused, `${method} live`);
        const far = await answer('far_theirs');
        assert.equal(far?.code, refused, `${method} on another PC`);
        assert.doesNotMatch(far?.message ?? '', /runs on/);
        assert.match((await answer('far_group'))?.message ?? '', /runs on/, `${method} in a group says where`);
        assert.equal((await answer('no_such_call'))?.code, 'not_found');
      }
      assert.equal(await code(client, 'calls.role', { callId: 'live_group', agentId: MARA, role: 'listening' }), undefined);
    }
    assert.deepEqual(hub.roles.map((one) => one.callId), ['live_group', 'live_group'], 'only the group call changed');
  });

  test(`CEO ${user}: whoever is in that call with a device may change it`, async (t) => {
    const { at, running, window } = withCalls(t, user);
    const hub = new FakeHub(() => at.clock.now());
    useCallHub(at.services, hub);
    hub.open({ callId: 'call_in', conversationId: at.theirs.id, lead: OTTO, agents: [{ id: OTTO, name: 'Otto' }] });
    running(at.theirs.id, 'call_in', ownerPersonId(at.services));
    assert.equal(await code(window, 'calls.role', { callId: 'call_in', agentId: OTTO, role: 'listening' }), undefined);
    assert.deepEqual((await window.call<{ added: string[] }>('calls.invite', { callId: 'call_in', agents: [OTTO] })).added, ['Otto']);
    assert.match((await window.request('calls.floorTap', { callId: 'call_in', agentId: OTTO, op: 'grant' })).error?.message ?? '', /no turn-taking/, 'past the door: this call only has no floor');
  });
}

test('with one CEO every chat takes calls, as before', async (t) => {
  const { at, rings, window } = withCalls(t, 1, [FIRST]);
  for (const conversationId of [at.mine.id, at.theirs.id]) {
    for (const [method, params] of METHODS) {
      assert.notEqual(await code(window, method, { conversationId, ...params }), 'forbidden', method);
    }
    assert.ok((await window.call<{ callId: string }>('calls.start', { conversationId })).callId);
  }
  const { callId: id } = await rings.ring({ conversationId: at.theirs.id, agentId: OTTO, why: 'Budget', devices: [{ device: 'dev_far', name: 'Far', alert: 'sound' }] });
  await window.call('calls.decline', { callId: id });
  assert.equal(rings.live().some((call) => call.callId === id && call.state === 'ringing'), false);
});
