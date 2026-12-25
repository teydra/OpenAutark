// 7.1.9: what comes too late for a stay in a call (runtime/calls/stay.ts): a Join that arrives after its hang-up, a call handed
// to a device that has just left, the answer of a start the person cancelled and pressed again – and the clocks, apps and words
// the two PCs may not share meanwhile. The rows' order counts too: the rings hear of a row after the call log (p.running).
// Owns: these assertions only; the stage is moved-stage.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { VoiceSessions, type ConversationRpc } from '../../../src/shared/voice/conversation.ts';
import { leaving, staying } from '../../../src/ui/chat/call/stay.ts';
import { PHONE, settle } from './two-pcs.ts';
import { HELD, ON_A, ON_B, ORDERS, WINDOW, nowhere, stage, underway, type Held } from './moved-stage.ts';

const at = async (t: TestContext, held: Held) => { const p = await stage(held); t.after(p.stop); return p; };
const TABLET = { key: 'dev_tab', name: 'Tablet', stay: 'tablet' };

for (const held of HELD) test(`${held}: a Join that arrives after its hang-up is refused, and the person who is back can still hang up`, async (t) => {
  const p = await at(t, held);
  if (held !== 'phone') await p.join();
  const late = leaving(p.callId);
  await p.hangUp();
  await assert.rejects(p.phone.call('calls.start', { conversationId: p.chat.id, ...late }), /hung up already/);
  await p.join();
  await p.phone.call('calls.start', { conversationId: p.chat.id, ...late }).catch(() => undefined);
  await settle();
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_A], [ON_A]], 'back on A');
  await p.hangUp();
  await nowhere(p, 'after the second hang-up');
});

for (const order of ORDERS) {
  const how = `the notes of ${order[0]} arrive first`;

  /** The phone holds the call on A; it and the window on B hang up (`lost`: the window's connection closed) while neither PC hears the other: A hands the call to the window. */
  const bothLeave = async (t: TestContext, tablet = false, lost = false) => {
    const p = await at(t, 'window on B');
    p.b.log.start(p.chat.id, { ...WINDOW, stay: 'window' });
    if (tablet) p.b.log.joinDevice(p.chat.id, p.callId, TABLET);
    await settle();
    await p.join();
    await p.move(p.a);
    const land = underway(p);
    await p.hangUp();
    if (lost) p.b.log.end(p.callId, WINDOW.key, true); else p.b.log.hangUp(p.callId, WINDOW.key, 'window');
    await settle();
    await land(order);
    return p;
  };

  test(`7.1.19: the call is handed to a window whose connection has just closed for good, ${how}: it ends, on both PCs`, async (t) => {
    const p = await bothLeave(t, false, true);
    for (const on of [p.a, p.b]) assert.ok(p.record(on, p.callId).endedAt, `ended, as ${on.id} has it`);
    assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []]);
  });

  test(`7.1.19: the same with a tablet still in on that PC, ${how}: the tablet goes on with the call, and the window may come back`, async (t) => {
    const p = await bothLeave(t, true, true);
    for (const on of [p.a, p.b]) assert.deepEqual([p.devices(on, p.callId), p.running(on)], [['dev_b/device:dev_tab'], [p.callId]], `as ${on.id} shows it`);
    assert.equal(p.b.log.holder(p.callId), 'dev_b/device:dev_tab', 'B holds it now');
    p.b.log.joinDevice(p.chat.id, p.callId, { ...WINDOW, stay: 'window' });
    await settle();
    assert.deepEqual(p.devices(p.b, p.callId), ['dev_b/device:dev_tab', 'dev_b/device:pc'], 'nobody hung up on the window');
  });

  for (const beside of [false, true]) test(`7.1.19: B still held the call as the window's connection closed there${beside ? ', the tablet that talks on beside it' : ''}, and the phone on A took it, hung up and handed it to that window, ${how}: ${beside ? 'the tablet goes on with it' : 'it ends, on both PCs'}`, async (t) => {
    const p = await at(t, 'window on B');
    p.b.log.start(p.chat.id, { ...WINDOW, stay: 'window' });
    if (beside) p.b.log.joinDevice(p.chat.id, p.callId, TABLET);
    await settle();
    const land = underway(p);
    p.b.log.end(p.callId, WINDOW.key, true); // A hears of it too late
    await p.join();
    await p.hangUp();
    await settle();
    await land(order);
    for (const on of [p.a, p.b]) {
      if (beside) assert.deepEqual([p.devices(on, p.callId), p.running(on)], [['dev_b/device:dev_tab'], [p.callId]], `as ${on.id} shows it`);
      else assert.deepEqual([Boolean(p.record(on, p.callId).endedAt), p.running(on)], [true, []], `ended, as ${on.id} has it`);
    }
  });

  test(`7.1.19: a window whose connection closed is told once to a PC that writes the call on meanwhile, ${how}`, async (t) => {
    const p = await at(t, 'phone');
    assert.deepEqual(p.devices(p.a, p.callId), [ON_A, 'dev_b/device:pc']);
    const land = underway(p);
    p.b.log.end(p.callId, WINDOW.key, true);
    await p.say(); // the row A writes now still names the window
    await land(order);
    for (const on of [p.a, p.b]) {
      assert.deepEqual([p.devices(on, p.callId), p.running(on)], [[ON_A], [p.callId]], `as ${on.id} shows it`);
      const left = on.h.db.all<{ meta: string }>('SELECT meta FROM messages WHERE conversation_id = ?', [p.chat.id]).map((row) => JSON.parse(row.meta ?? '{}').status?.details).filter((told) => told?.left && told.device.participant === 'device:pc');
      assert.equal(left.length, 1, `one line about it, as ${on.id} has the chat`);
    }
  });

  test(`the call is handed to a window that has just hung up, ${how}: it ends, on both PCs`, async (t) => {
    const p = await bothLeave(t);
    for (const on of [p.a, p.b]) assert.ok(p.record(on, p.callId).endedAt, `ended, as ${on.id} has it`);
    assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []]);
    await p.time.to(p.time.now / 1000 + 120);
    assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []], 'two minutes later');
  });

  test(`the same with a tablet still in on that PC, ${how}: the tablet goes on with the call, and its hang-up ends it`, async (t) => {
    const p = await bothLeave(t, true);
    for (const on of [p.a, p.b]) assert.deepEqual([p.devices(on, p.callId), p.running(on)], [['dev_b/device:dev_tab'], [p.callId]], `as ${on.id} shows it`);
    assert.equal(p.b.log.holder(p.callId), 'dev_b/device:dev_tab', 'B holds it now');
    p.b.log.hangUp(p.callId, TABLET.key, TABLET.stay);
    await settle();
    assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []]);
  });
}

test('a hang-up that names the stay of another device is refused, and that device stays in', async (t) => {
  const p = await at(t, 'window on A');
  p.a.log.start(p.chat.id, { ...WINDOW, stay: 'window' });
  await p.join();
  await assert.rejects(p.phone.call('calls.end', { callId: p.callId, stay: 'window' }), /another device/);
  await settle();
  assert.ok(p.devices(p.b, p.callId).includes('dev_a/device:pc'), 'the window is in');
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_A], [ON_A]], 'so is the phone');
  await p.hangUp();
  await nowhere(p, 'after its own hang-up');
});

/** The phone's voice conversation on that stage; `first` answers its first start. */
async function talking(t: TestContext, explicit: boolean) {
  const p = await at(t, 'window on A');
  const first = Promise.withResolvers<void>(), asked = Promise.withResolvers<void>();
  let starts = 0, ids = 0;
  const call = staying((async (method: string, params: never) => {
    if (method === 'chats.get') return { title: 'Main' };
    const answer = await p.phone.call(method, params);
    if (method === 'calls.start' && ++starts === 1) { asked.resolve(); await first.promise; }
    return answer;
  }) as never);
  const rpc = { call, on: p.phone.on, subscribe: async () => () => undefined } as unknown as ConversationRpc;
  const voice = new VoiceSessions({ rpc, publish: () => undefined, speak: () => undefined, silence: () => undefined, newId: () => `id${++ids}`, after: () => () => undefined });
  const start = () => voice.start(p.chat.id, explicit ? p.callId : undefined);
  const cancelled = assert.rejects(start(), /cancelled/);
  await asked.promise;
  voice.stop();
  return { p, voice, start, answered: async () => { first.resolve(); await cancelled; await settle(); }, live: () => p.a.log.live(p.chat.id, p.callId, PHONE) };
}

for (const explicit of [true, false]) {
  const how = explicit ? 'Join names the call' : 'Talk finds the call';

  test(`cancelled and pressed again before the first answer came (${how}): the late answer throws nobody out, and the hang-up is the last word`, async (t) => {
    const { p, voice, start, answered, live } = await talking(t, explicit);
    await start();
    await settle();
    assert.equal(live(), true, 'in again');
    await answered();
    assert.equal(live(), true, 'still in after the late answer');
    voice.stop();
    await settle();
    await nowhere(p, 'after the hang-up');
  });

  test(`cancelled before the answer came, and not pressed again (${how}): the late answer leaves the call`, async (t) => {
    const { p, answered } = await talking(t, explicit);
    await answered();
    await nowhere(p, 'after the late answer');
  });
}

for (const held of HELD) for (const order of ORDERS) test(`${held}: the clock of A runs a minute ahead, hung up there and back on B, the notes of ${order[0]} arrive first: the person stays in`, async (t) => {
  const p = await at(t, held);
  if (held !== 'phone') await p.join();
  const land = underway(p);
  p.a.h.clock.set(p.a.h.clock.now() + 60_000);
  await p.hangUp();
  await p.move(p.a);
  await p.join();
  await land(order);
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_B], [ON_B]]);
  await p.hangUp();
  await nowhere(p, 'after the second hang-up');
});

for (const held of ['window on A', 'window on B'] as const) for (const order of ORDERS) test(`${held}: in on A without a stay (an older app), back on B with one, the notes of ${order[0]} arrive first: the person stays in`, async (t) => {
  const p = await at(t, held);
  await p.phone.call('calls.start', { conversationId: p.chat.id, callId: p.callId });
  await settle();
  const land = underway(p);
  await p.phone.call('calls.end', { callId: p.callId });
  await settle();
  await p.move(p.a);
  await p.join();
  await land(order);
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_B], [ON_B]]);
  await p.hangUp();
  await nowhere(p, 'after the second hang-up');
});

test('a stay that is no short text joins nobody', async (t) => {
  const p = await at(t, 'window on A');
  for (const stay of ['x'.repeat(65), 42, {}]) await assert.rejects(p.phone.call('calls.start', { conversationId: p.chat.id, callId: p.callId, stay }));
  await settle();
  await nowhere(p, 'after the refusals');
});
