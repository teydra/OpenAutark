// An agent came to this PC while the one it ran on was out of reach: that PC's hand-over is owed (src/runtime/agents/move.ts).
// When the two meet again, the lines of the old PC arrive before the hand-over says which of them it had answered. A turn that
// started in between was given an answered request as new and did it a second time.
// Two PCs with the real chain, sync and move (splits/two-pcs.ts).
// Owns: what an agent does here while an owed hand-over is on its way. Never: which lines a hand-over names (move-reads.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { HANDOVER_METHOD } from '../../../src/runtime/agents/move.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { agent } from '../chat/harness.ts';
import { TOM } from '../splits/stay-mail-rig.ts';
import { done, readMark, twoPcs, type TwoPc } from '../splits/two-pcs.ts';

const unread = (pc: TwoPc, chat: string) => pc.w.db.all<{ body: string }>(
  "SELECT body FROM messages WHERE conversation_id = ? AND author_id <> ? AND kind = 'text' AND seq > ? ORDER BY seq", [chat, TOM, readMark(pc.w, chat)]).map((line) => line.body);

/** Time enough for a turn that may start to start. */
const moment = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

/** This PC hears that the agent runs on b now; the other one does not. */
function hears(pc: TwoPc): void {
  const moved = agent(TOM, 'Tom', { deviceId: 'dev_b' });
  (pc.w.org as { add(a: typeof moved): unknown }).add(moved);
  pc.w.bus.emit('agent.upserted', moved);
}

/** The agent was taken to b while a was out of reach, and went on answering on a, which knew nothing of it. */
async function movedApart(t: TestContext) {
  const two = twoPcs(t, done);
  const { a, b } = two;
  const chat = a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  await two.settle();
  const says = async (pc: TwoPc, body: string) => { pc.w.clock.advance(1000); pc.w.says(chat, body); await two.settle(); };
  await says(a, 'Old and read.');
  await two.link(false);
  a.w.clock.advance(1000);
  hears(b);
  await two.settle();
  await says(a, 'Order one cable.');
  assert.deepEqual(two.heard('Order one cable.'), ['a main input'], 'the rig: answered on the old PC');

  // a's answer waits for `next`, once; when that says false, or with `no`, a says no.
  const onWay: { next?: () => Promise<boolean>; asked: number; no: boolean } = { asked: 0, no: false };
  const answer = a.handlers.get(HANDOVER_METHOD)!;
  a.handlers.set(HANDOVER_METHOD, async (...call) => {
    onWay.asked++;
    const { next } = onWay;
    onWay.next = undefined;
    return (await next?.()) === false || onWay.no ? { ok: false } : answer(...call);
  });
  /** The two meet again, and a hears of the move. */
  const meet = async () => { hears(a); await two.link(true); };
  /** b's list of PCs says a is online or gone, as devices/mesh.ts does. */
  const shows = (status: 'online' | 'connecting') => { b.w.bus.emit('device.upserted', { ...b.w.services.devices.list().find((one) => one.id === a.id)!, status } as Device); };
  /** The person writes on b; true when a turn there has it a moment later. */
  const startsOn = async (body: string) => { b.w.says(chat, body); await moment(); return two.heard(body).length > 0; };
  return { two, b, chat, says, meet, shows, onWay, startsOn };
}

test('a line written while the owed hand-over is on its way waits for it: the answered request is not done again', async (t) => {
  const { two, b, chat, meet, onWay, startsOn } = await movedApart(t);
  let during: string[] = [];
  let started: boolean | undefined;
  onWay.next = async () => { during = unread(b, chat); started = await startsOn('And now?'); return true; };
  await meet();
  assert.ok(during.includes('Order one cable.'), 'the rig: the line came before the hand-over, and it looks new');
  assert.equal(started, false, 'no turn before the hand-over');
  assert.deepEqual(two.heard('Order one cable.'), ['a main input']);
  assert.deepEqual(two.heard('And now?'), ['b main input'], 'answered once, after the hand-over');
});

test('the lines of that PC are not all here at the first try: the agent waits on for the next one', async (t) => {
  const { two, b, meet, onWay, startsOn } = await movedApart(t);
  const pull = b.core.pull.bind(b.core);
  let started: Promise<boolean> | undefined; // settle does not wait for it: no call is on its way then
  onWay.next = async () => {
    b.core.pull = async () => { b.core.pull = pull; await (started = startsOn('And now?')); return false; };
    return true;
  };
  await meet();
  assert.equal(await started, false, 'the lines were asked for, and no turn before them');
  b.core.online('dev_a');
  await two.settle();
  assert.ok(onWay.asked >= 2, 'the rig: asked again');
  assert.deepEqual(two.heard('Order one cable.'), ['a main input']);
  assert.deepEqual(two.heard('And now?'), ['b main input']);
});

test('a hand-over that does not come holds the agent once, and no longer than that one try', async (t) => {
  const { two, b, says, meet, shows, onWay, startsOn } = await movedApart(t);
  onWay.no = true;
  let started: boolean | undefined;
  onWay.next = async () => { started = await startsOn('And now?'); return false; };
  await meet();
  assert.equal(started, false, 'it waits for the first try');
  assert.deepEqual(two.heard('And now?'), ['b main input'], 'and goes on without it');

  // Still online and still without an answer: asked again with the next lines, and the agent works meanwhile.
  started = undefined;
  onWay.next = async () => { started = await startsOn('Are you there?'); return false; };
  b.core.online('dev_a');
  await two.settle();
  assert.equal(started, true, 'its turn does not wait a second time');

  // It was gone and is back: one more try holds it, and this one comes.
  started = undefined;
  onWay.no = false;
  onWay.next = async () => { started = await startsOn('Back again?'); return true; };
  await two.link(false);
  shows('connecting');
  await two.link(true);
  assert.equal(started, false);
  assert.deepEqual(two.heard('Back again?'), ['b main input']);
  await says(b, 'Thanks.');
  assert.deepEqual(two.heard('Thanks.'), ['b main input']);
});

test('that PC goes while its hand-over is on its way: the agent goes on at once', async (t) => {
  const { two, meet, shows, onWay, startsOn } = await movedApart(t);
  let started: boolean | undefined;
  let after: boolean | undefined;
  onWay.next = async () => {
    started = await startsOn('And now?');
    shows('connecting');
    await moment();
    after = two.heard('And now?').length > 0;
    return false;
  };
  await meet();
  assert.equal(started, false);
  assert.equal(after, true);
});
