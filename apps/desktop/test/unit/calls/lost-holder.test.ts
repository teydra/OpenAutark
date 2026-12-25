// 7.1.19: a device whose connection closed for good is out of the call, whoever holds it next: the PC it was on does not join it
// again by itself, a call handed to it goes on without it, and it is in again only when it comes back. A start whose connection is
// closed already counts as such a loss, never as a hang-up.
// Owns: these assertions only; the stage is moved-stage.ts. Never: a chat of two people (quiet-out.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { settle, world } from './two-pcs.ts';
import { ORDERS, WINDOW, stage, underway } from './moved-stage.ts';

const HOLDER = { ...WINDOW, stay: 'window' };
const TABLET = { key: 'dev_tab', name: 'Tablet', personId: 'user:1', stay: 'tablet' };
const WINDOW_LEG = 'dev_a/device:pc', TABLET_LEG = 'dev_b/device:dev_tab';

/** A window on A holds the call, a tablet on B is in it; the window's connection closes for good. */
async function handedOver(t: TestContext, holder: typeof WINDOW & { stay?: string } = HOLDER) {
  const p = await stage('window on A'); t.after(p.stop);
  p.a.log.start(p.chat.id, holder);
  p.b.log.joinDevice(p.chat.id, p.callId, TABLET);
  await settle();
  assert.deepEqual(p.devices(p.a, p.callId), [WINDOW_LEG, TABLET_LEG]);
  p.a.log.end(p.callId, holder.key, true);
  await settle();
  return p;
}

test('7.1.19: the window that holds the call closes for good: the tablet on the other PC has the call alone, and its hang-up ends it', async (t) => {
  const p = await handedOver(t);
  for (const on of [p.a, p.b]) assert.deepEqual(p.devices(on, p.callId), [TABLET_LEG], `as ${on.id} shows it`);
  assert.equal(p.a.log.live(p.chat.id, p.callId, HOLDER.key), false, 'its PC keeps no leg of the closed window');
  p.b.log.hangUp(p.callId, TABLET.key, TABLET.stay);
  await settle();
  assert.deepEqual([p.running(p.a), p.running(p.b)], [[], []]);
});

test('7.1.19: that window comes back with its next line: it is in again beside the tablet', async (t) => {
  const p = await handedOver(t);
  assert.deepEqual([p.devices(p.a, p.callId), p.a.log.live(p.chat.id, p.callId, HOLDER.key)], [[TABLET_LEG], false], 'out until then');
  assert.equal(p.a.log.start(p.chat.id, HOLDER, undefined, p.callId), p.callId);
  await settle();
  for (const on of [p.a, p.b]) assert.deepEqual(p.devices(on, p.callId), [TABLET_LEG, WINDOW_LEG], `as ${on.id} shows it`);
  assert.equal(p.a.log.live(p.chat.id, p.callId, HOLDER.key), true);
});

test('7.1.19: that window, of an app that names no stay, hangs up after its connection closed for good: a late line of it is a line only', async (t) => {
  const p = await handedOver(t, WINDOW);
  p.a.log.hangUp(p.callId, WINDOW.key);
  p.a.log.start(p.chat.id, WINDOW, undefined, p.callId);
  await settle();
  for (const on of [p.a, p.b]) assert.deepEqual(p.devices(on, p.callId), [TABLET_LEG], `as ${on.id} shows it`);
  assert.equal(p.a.log.live(p.chat.id, p.callId, WINDOW.key), false);
});

for (const order of ORDERS) test(`7.1.19: that window is back and takes the call while the other PC writes it on without knowing, the notes of ${order[0]} arrive first: it stays in`, async (t) => {
  const p = await handedOver(t);
  const land = underway(p);
  p.a.log.attach(p.chat.id, p.callId, HOLDER, { handoff: true });
  assert.equal(p.a.log.holder(p.callId), WINDOW_LEG);
  for (const agentId of ['ag_ava', 'ag_ben', 'ag_cleo']) p.b.log.join(p.chat.id, p.callId, agentId); // B's row is the newer one and names no window
  await settle();
  await land(order);
  for (const on of [p.a, p.b]) assert.deepEqual([...p.devices(on, p.callId)].sort(), [WINDOW_LEG, TABLET_LEG], `as ${on.id} shows it`);
  assert.equal(p.a.log.live(p.chat.id, p.callId, HOLDER.key), true);
});

for (const order of ORDERS) test(`7.1.19: a tablet beside the window that holds the call closes for good, and the phone on the other PC takes the call and hands it to that tablet, the notes of ${order[0]} arrive first: the window goes on with it`, async (t) => {
  const p = await stage('window on A'); t.after(p.stop);
  p.a.log.start(p.chat.id, HOLDER);
  p.a.log.joinDevice(p.chat.id, p.callId, TABLET);
  await settle();
  await p.move(p.a);
  const land = underway(p);
  p.a.log.end(p.callId, TABLET.key, true); // B hears of it too late
  await p.join();
  await p.hangUp();
  assert.equal(p.holder(p.b, p.callId), 'dev_a/device:dev_tab', 'B hands the call to the tablet');
  await land(order);
  for (const on of [p.a, p.b]) assert.deepEqual([p.devices(on, p.callId), p.running(on)], [[WINDOW_LEG], [p.callId]], `as ${on.id} shows it`);
});

test('7.1.19: a call whose connection is closed before it opens ends as a lost one, not as hung up', async (t) => {
  const w = await world(); t.after(w.stop);
  const callId = w.a.log.start(w.chat.id, HOLDER, AbortSignal.abort());
  await settle();
  for (const on of [w.a, w.b]) assert.deepEqual([w.record(on, callId).endedAt !== undefined, w.record(on, callId).lost], [true, true], `as ${on.id} has it`);
});
