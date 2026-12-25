// Two CEOs of one company, at the door of one PC: a call method that names a chat is refused for the other's own chat with an
// agent, before anything is started, written or sent. Chat ids are counted numbers, so one can be guessed. The first CEO may
// read that chat and hears "forbidden"; a later one hears "not found". A person whose call it is already goes on: they are in
// it with one of their devices, or it rings on this one.
// Owns: calls.start, recordStart, realtimeOpen, peers, signal and voiceMiss through the real server (rpc/ring-device.ts mayCall).
// Never: the lists of calls (ceo-calls-door.test.ts), whom an agent rings (tools/call-ceos.test.ts), or how a call runs.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { code, FIRST, MARA, OTTO, pc } from './ceo-pc.ts';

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
  return { at, rings, running, lines, group };
}

const callId = 'call_1';
const METHODS: Array<[string, Record<string, unknown>]> = [
  ['calls.start', {}],
  ['calls.start', { callId }],
  ['calls.recordStart', { callId }],
  ['calls.realtimeOpen', {}],
  ['calls.realtimeOpen', { callId }],
  ['calls.peers', { callId }],
  ['calls.signal', { callId, to: 'pc:dev_far', data: { type: 'hello' } }],
  ['calls.voiceMiss', { callId, engine: 'on-device', why: 'no microphone' }],
];

for (const user of [1, 2] as const) {
  const refused = user === 1 ? 'forbidden' : 'not_found';

  test(`CEO ${user}: no call method works on the other CEO's own chat, and nothing is left in it`, async (t) => {
    const { at, lines, group } = withCalls(t, user);
    const before = lines(at.theirs.id);
    for (const client of [at.window, at.phone]) {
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
    const { at, group } = withCalls(t, user);
    for (const conversationId of [at.mine.id, group]) {
      const started = await at.window.call<{ callId: string }>('calls.start', { conversationId });
      assert.ok(started.callId);
      assert.deepEqual(await at.window.call('calls.peers', { conversationId, callId: started.callId }), { peers: [] });
    }
  });

  test(`CEO ${user}: whoever is in a call of the other CEO's chat already is not cut off`, async (t) => {
    const { at, running } = withCalls(t, user);
    running(at.theirs.id, callId, 'user:9');
    assert.equal(await code(at.window, 'calls.peers', { conversationId: at.theirs.id, callId }), refused, 'a stranger to that call');
    running(at.theirs.id, 'call_2', ownerPersonId(at.services));
    for (const client of [at.window, at.phone]) {
      assert.equal(await code(client, 'calls.peers', { conversationId: at.theirs.id, callId: 'call_2' }), undefined);
    }
  });

  test(`CEO ${user}: a ring that names this device can be answered on it, any other ring there cannot`, async (t) => {
    const { at, rings } = withCalls(t, user);
    const ring = (device?: string) => rings.ring({
      conversationId: at.theirs.id, agentId: OTTO, why: 'Budget', ...(device ? { devices: [{ device, name: 'Rung', alert: 'sound' as const }] } : {}),
    });
    for (const device of [undefined, 'dev_far']) {
      const { callId: id } = await ring(device);
      assert.equal(await code(at.window, 'calls.start', { conversationId: at.theirs.id, callId: id }), refused, String(device));
      at.clock.advance(60_000);
    }
    const { callId: id } = await ring('pc');
    assert.equal(await code(at.phone, 'calls.start', { conversationId: at.theirs.id, callId: id }), refused, 'it rings on the PC only');
    assert.equal((await at.window.call<{ callId: string }>('calls.start', { conversationId: at.theirs.id, callId: id })).callId, id);
  });
}

test('with one CEO every chat takes calls, as before', async (t) => {
  const { at } = withCalls(t, 1, [FIRST]);
  for (const conversationId of [at.mine.id, at.theirs.id]) {
    for (const [method, params] of METHODS) {
      assert.notEqual(await code(at.window, method, { conversationId, ...params }), 'forbidden', method);
    }
    assert.ok((await at.window.call<{ callId: string }>('calls.start', { conversationId })).callId);
  }
});
