// 7.1.9: what a stay in a call (runtime/calls/stay.ts) must survive: a hang-up said again late, a note that comes twice, an app
// that starts again, a second device of the same person, and PCs or apps that do not know the word.
// Owns: these assertions only; the stage is moved-stage.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenMeta } from '../../../src/shared/voice/conversation-parts.ts';
import { leaving, staying } from '../../../src/ui/chat/call/stay.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { writeCallRow } from '../../../src/runtime/calls/call-row.ts';
import { PHONE, settle } from './two-pcs.ts';
import { HELD, ON_A, ON_B, ORDERS, nowhere, stage, underway } from './moved-stage.ts';

for (const held of HELD) {
  test(`${held}: a hang-up said again after the person is back, on the same PC or the other, throws nobody out`, async (t) => {
    const p = await stage(held);
    t.after(p.stop);
    if (held !== 'phone') await p.join();
    const late = leaving(p.callId);
    await p.hangUp();
    await p.join();
    await p.phone.call('calls.end', late);
    await settle();
    assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_A], [ON_A]], 'back on A');
    await p.move(p.a);
    await p.phone.call('calls.end', late);
    await p.phone.call('calls.end', late);
    await settle();
    assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_A], [ON_A]], 'said on B, twice');
    await p.say();
    await p.hangUp();
    await nowhere(p, 'after the second hang-up');
  });

  test(`${held}: a line of the stay that is over arrives late, on the PC that never heard the hang-up itself: it is a line only`, async (t) => {
    const p = await stage(held);
    t.after(p.stop);
    if (held !== 'phone') await p.join();
    const over = leaving(p.callId);
    await p.hangUp();
    await p.move(p.a);
    await p.phone.call('messages.send', { conversationId: p.chat.id, body: 'Bye', clientId: 'late', speech: { ...spokenMeta(true), call: p.callId, stay: over.stay } });
    await settle();
    await nowhere(p, 'after the late line');
  });

  test(`${held}: the app starts again without a hang-up and joins on the other PC; then it hangs up: neither PC shows the phone`, async (t) => {
    const p = await stage(held);
    t.after(p.stop);
    if (held !== 'phone') await p.join();
    await p.move(p.a);
    await p.join(); // a new Join, a new stay: the one on A is over with it
    assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_B], [ON_B]], 'only where it is now');
    await p.hangUp();
    await nowhere(p, 'after the hang-up');
  });

  test(`${held}: the person's tablet stays in the call when the phone hangs up`, async (t) => {
    const p = await stage(held);
    t.after(p.stop);
    if (held !== 'phone') await p.join();
    p.b.log.joinDevice(p.chat.id, p.callId, { key: 'dev_tab', name: 'Tablet', stay: 'tablet' });
    await settle();
    await p.move(p.a);
    await p.hangUp();
    await nowhere(p, 'the phone is out');
    for (const on of [p.a, p.b]) assert.ok(p.devices(on, p.callId).includes('dev_b/device:dev_tab'), `the tablet is in, as ${on.id} shows it`);
  });
}

test('an app that knows no stay: who hung up on A and came back on B stays in, and its next hang-up clears both PCs', async (t) => {
  const p = await stage('window on A', 'old');
  t.after(p.stop);
  await p.join();
  await p.hangUp();
  await p.move(p.a);
  await p.join();
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_B], [ON_B]]);
  assert.equal(p.record(p.a, p.callId).out, undefined, 'the row holds nothing of it');
  await p.hangUp();
  await nowhere(p, 'after the second hang-up');
});

/** A PC of an older Autark: it refuses a parameter it does not know by its name (rpc/table.ts checkParams). */
function oldPc() {
  const heard: Array<[string, any]> = [];
  const call = staying((async (method: string, params: any) => {
    heard.push([method, params]);
    if (method.startsWith('calls.') && 'stay' in params) throw new RpcError({ code: 'bad_request', message: 'Invalid parameter "params.stay": unknown property.', details: { param: 'params.stay' } } as never);
    return method === 'calls.start' ? { callId: 'call_old' } : { ok: true };
  }) as never) as unknown as (method: string, params: unknown) => Promise<any>;
  return { heard, call };
}

test('a new app on an old PC starts and leaves its call as before, and its lines still say the stay for the next PC', async () => {
  const { heard, call } = oldPc();
  const start = { conversationId: 'ch_1' };
  assert.equal((await call('calls.start', start)).callId, 'call_old');
  assert.deepEqual(heard.at(-1), ['calls.start', start], 'asked again without the word');
  await call('messages.send', { conversationId: 'ch_1', body: 'Hi', speech: { ...spokenMeta(true), call: 'call_old' } });
  const { stay } = heard.at(-1)![1].speech;
  assert.ok(stay);
  await call('calls.end', { callId: 'call_old' });
  assert.deepEqual(heard.slice(-2), [['calls.end', { callId: 'call_old', stay }], ['calls.end', { callId: 'call_old' }]]);
});

test('a refusal for any other reason is not asked again', async () => {
  let asked = 0;
  const call = staying((async () => { asked++; throw new RpcError({ code: 'bad_request', message: 'Invalid parameter "params.scope".', details: { param: 'params.scope' } } as never); }) as never) as unknown as (method: string, params: unknown) => Promise<any>;
  await assert.rejects(call('calls.start', { conversationId: 'ch_1' }));
  assert.equal(asked, 1);
});

test('the phone on both PCs keeps out of a call only what is over: a Join after the notes crossed is never refused', async (t) => {
  const p = await stage('window on A');
  t.after(p.stop);
  await p.join();
  const land = underway(p);
  for (let round = 0; round < 3; round++) { await p.hangUp(); await p.join(); }
  await land(['B', 'A']);
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_A], [ON_A]]);
  assert.equal(p.a.log.live(p.chat.id, p.callId, PHONE), true);
});

for (const held of HELD) for (const order of ORDERS) test(`beside an older PC (${held}, ${order.join(' then ')}): hung up on A with a stay, back on B, which knows none – the person stays in`, async () => {
  const p = await stage(held);
  if (held !== 'phone') await p.join();
  const land = underway(p);
  await p.hangUp();
  await p.move(p.a);
  await p.phone.call('calls.start', { conversationId: p.chat.id, callId: p.callId }); // what the page asks an older PC
  await settle();
  await land(order);
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_B], [ON_B]]);
  p.stop();
});

test('an older PC takes the call over and takes the phone out, its row still says the stay it does not know: A does not say the phone in again', async () => {
  const p = await stage('phone');
  const row = p.a.h.chats.messages(p.chat.id).find((message: { meta: { call?: { id: string } } }) => message.meta.call?.id === p.callId)!.id;
  writeCallRow(p.b.services, row, ({ joined: _out, ...record }) => ({ ...record, pc: 'dev_b', participant: 'device:pc', name: 'PC' }));
  await settle();
  assert.ok(Object.keys(p.record(p.a, p.callId).stays ?? {}).includes(ON_A));
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[], []]);
  p.stop();
});

test('the phone goes on with the same stay on B, whose row does not name its leg on A: A does not say it in again, the sound stays on B', async () => {
  const p = await stage('phone');
  await p.move(p.a);
  const row = p.b.h.chats.messages(p.chat.id).find((message: { meta: { call?: { id: string } } }) => message.meta.call?.id === p.callId)!.id;
  writeCallRow(p.b.services, row, (record) => ({ ...record, pc: 'dev_b', participant: 'device:pc', name: 'PC', person: 'Sarah', personId: 'user:2', joined: [{ participant: `device:${PHONE}`, name: 'Phone', pc: 'dev_b', personId: 'user:1' }], stays: { [ON_B]: record.stays![ON_A]! }, sound: { 'user:1': ON_B } }));
  await settle();
  assert.deepEqual([p.seen(p.a), p.seen(p.b)], [[ON_B], [ON_B]]);
  assert.deepEqual([p.a, p.b].map((on) => p.record(on, p.callId).sound?.['user:1']), [ON_B, ON_B]);
  p.stop();
});
