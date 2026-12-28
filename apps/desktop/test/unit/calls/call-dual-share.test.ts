// A leg announces its entire share state. Received videos, even from a single peer, are individual sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { sharesOf, type Member } from '../../../src/runtime/calls/call-members.ts';
import { createLive, setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as callsLook } from '../../../src/runtime/rpc/handlers/calls-look.ts';
import { ManualTimers } from '../apps/service-fakes.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

test('device names cannot collide with another device’s qualified source label', () => {
  const names = ['Mia', 'Mia', 'MIA · Camera'];
  const shares = sharesOf(names.map<Member>((name, i) => ({ device: { key: String(i), name }, shows: i === 2 ? 'screen' : 'both', off: () => {} })));
  assert.deepEqual(shares.map((share) => share.name), ['Mia · screen', 'Mia · camera', 'Mia (2) · screen', 'Mia (2) · camera', 'MIA · Camera (2)']);
});

test('one leg shows both, stops either and leaves; one incoming peer also has two separate sources', async (t) => {
  const table = s1Table();
  calls(table);
  callsLook(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const services = f.services as RuntimeServices;
  const timers = new ManualTimers();
  const { log } = createCalls(services, { timers });
  const live = createLive(services, log, timers);
  setLive(services, live);
  t.after(() => { live.stop(); setLive(services, undefined); stopCalls(services); });
  f.org.add(agent('ag_ava', 'Ava'));
  const chat = f.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const owner = new TestClient(f.server, OWNER);
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  const show = (kind: string | null) => owner.call('calls.share', { callId, kind });
  await show('camera');
  const name = log.shares(callId)[0].name;
  for (const kind of ['camera', 'screen']) {
    assert.deepEqual(await show('both'), { device: 'pc' });
    assert.deepEqual(log.shares(callId), [
      { device: 'pc', name: name + ' · screen', kind: 'screen' },
      { device: 'pc', name: name + ' · camera', kind: 'camera' },
    ]);
    await show(kind);
    assert.deepEqual(log.shares(callId), [{ device: 'pc', name, kind }]);
  }
  await show(null);
  assert.deepEqual(log.shares(callId), []);

  const report = (...kinds: string[]) => owner.call('calls.videos', { callId, videos: kinds.map((kind) => ({ from: 'guest:7', name: 'Kim', kind })) });
  const received = () => live.hub.state(callId)?.shares?.map(({ device, kind, via }) => [device, kind, via]);
  await report('screen', 'camera');
  assert.deepEqual(received(), [['guest:7', 'screen', ['pc']], ['guest:7', 'camera', ['pc']]]);
  await assert.rejects(report('both'));
  await report('camera');
  assert.deepEqual(received(), [['guest:7', 'camera', ['pc']]]);
  await show('both');
  await owner.call('calls.end', { callId });
  assert.deepEqual(log.shares(callId), []);
});
