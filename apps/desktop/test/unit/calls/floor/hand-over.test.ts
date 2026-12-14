// A safe hand-over between two AIs (workspace dev/meetings/SIMPLICITY.md §4b) through the real hub, Bridge and floor on
// fake time. The fixture's Ava plays the lead (the ear, "Konrad" in the design), Ben the listening agent ("Paula"):
// the person asks, Ava answers, the pass brings Ben's wish while Ava speaks – he waits; at Ava's answerDone exactly one
// grant brings him in (role in, addressed), and his line follows hers. Variants: the person cuts in before Ben speaks
// (rule 0), and a pass older than the newest final is dropped. Plus the floor's life and its dead-holder timer.
// Owns: these assertions only.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { signalOf } from '../../../../src/runtime/calls/floor/arbiter.ts';
import { viewOf } from '../../../../src/runtime/calls/floor/floor-of.ts';
import { floorOf } from '../../../../src/runtime/calls/live/live-wiring.ts';
import { stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import { FLOOR_HOLDER_SILENT_MS } from '../../../../src/shared/model/call-floor.ts';
import { VOICE, fakeSession, liveSetup } from '../live-fixture.ts';

const AVA = 'ag_ava';
const BEN = 'ag_ben';

/** A call in the fixture's chat (Ava lead and in, Ben listening) with the floor on; grants and wakes recorded. */
function groupCall(mode: 'on' | 'off' = 'on') {
  const s = liveSetup();
  s.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' }, calls: { floor: { mode } } }) } as unknown as RuntimeServices['settings'];
  const entry = s.startCall();
  const roles: Array<{ agentId: string; role: string; by: string }> = [];
  const setRole = s.hub.setRole.bind(s.hub);
  s.hub.setRole = (callId, agentId, role, by, why) => { roles.push({ agentId, role, by }); return setRole(callId, agentId, role, by, why); };
  const addressed: string[][] = [];
  const address = s.bridge.addressed.bind(s.bridge);
  s.bridge.addressed = (callId, agentIds) => { addressed.push(agentIds); return address(callId, agentIds); };
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  const floor = floorOf(s.services)!;
  const signal = (agentId: string) => signalOf(agentId, entry.state.floor!, viewOf(entry));
  const role = (agentId: string) => entry.state.agents.find((agent) => agent.agentId === agentId)?.role;
  const lastFinal = () => entry.lines.findLast((line) => line.who === 'person')!.at;
  return { s, entry, sink, floor, roles, addressed, signal, role, lastFinal };
}

/** Steps 1–4: the person asks, Ava answers, Ben's bid waits and comes in at her answerDone. */
async function askAndHandOver(c: ReturnType<typeof groupCall>) {
  const { s, sink, floor, entry, roles, addressed } = c;
  sink.heard('Wann liefern wir?', 'person-mic'); // 1.
  const asked = c.lastFinal();
  s.timers.advance(350);
  sink.answerStarted(); // 2. +0.35 s
  assert.equal(entry.state.agents.find((agent) => agent.agentId === AVA)?.speaking, true);
  s.timers.advance(500);
  sink.answerDelta?.();
  s.timers.advance(450);
  floor.bids('call_1', [{ agentId: BEN, about: 'Laut Mail der 22.' }], asked); // 3. +1.3 s
  assert.equal(c.signal(BEN), 'wants');
  assert.equal(c.signal(AVA), 'speaking');
  assert.deepEqual(roles.filter((one) => one.agentId === BEN), [], 'no setRole for Ben while Ava speaks');
  assert.deepEqual(addressed, []);
  s.timers.advance(700);
  sink.answerDelta?.();
  s.timers.advance(500);
  sink.said('Wir liefern am Freitag.', { words: 4 });
  sink.answerDone(); // 4.
  await s.flush();
}

test('hand-over: Ben\'s wish waits while Ava speaks and comes in exactly once at her answerDone; his line follows hers', async () => {
  const c = groupCall();
  const { s, entry, sink, roles, addressed } = c;
  assert.deepEqual(c.floor.state('call_1'), { queue: [], aiChain: 0 }, 'a call with an agent besides the lead has a floor');
  await askAndHandOver(c);
  assert.deepEqual(roles.filter((one) => one.agentId === BEN), [{ agentId: BEN, role: 'in', by: 'gate' }], 'exactly one grant');
  assert.deepEqual(addressed, [[BEN]], 'addressed: the Bridge wakes him');
  assert.equal(c.role(BEN), 'in');
  assert.equal(entry.state.floor?.next?.agentId, BEN);
  assert.equal(c.signal(BEN), 'next');
  assert.equal(entry.state.floor?.aiChain, 2);
  // Ben posts; the one voice says it as Ben (the floor's next is the voice's speaker)
  s.chats.send({ conversationId: s.call, body: 'Laut Mail ist es der 22.', authorId: BEN, authorKind: 'agent', deliver: false });
  await s.flush();
  sink.answerStarted();
  assert.equal(entry.state.agents.find((agent) => agent.agentId === BEN)?.speaking, true);
  assert.equal(entry.state.floor?.next, undefined, 'his turn began');
  sink.said('Laut Mail ist es der 22.', { words: 6 });
  sink.answerDone();
  const spoken = entry.lines.filter((line) => line.who === 'voice').map((line) => line.agentId);
  assert.deepEqual(spoken, [AVA, BEN], 'Ava\'s line before Ben\'s');
  const ava = entry.lines.findIndex((line) => line.agentId === AVA);
  assert.ok(entry.lines.findIndex((line) => line.agentId === BEN) > ava);
});

test('hand-over variant 5: the person speaks between Ava\'s answerDone and Ben\'s speech – the grant is withdrawn, the person holds', async () => {
  const c = groupCall();
  const { s, entry, sink, roles } = c;
  await askAndHandOver(c);
  assert.equal(entry.state.floor?.next?.agentId, BEN);
  s.timers.advance(200);
  sink.heardPartial('Moment noch', 'person-mic');
  assert.equal(entry.state.floor?.next, undefined, 'withdrawn');
  assert.equal(entry.state.floor?.person, s.clock.now(), 'the person holds');
  assert.deepEqual(entry.state.floor?.queue.map((bid) => bid.agentId), [BEN], 'Ben first in line again');
  assert.equal(s.hub.speaker(entry), AVA, 'the voice speaks as the lead again');
  sink.answerStarted(); // the voice answers the person meanwhile
  sink.answerDone();
  assert.equal(roles.filter((one) => one.agentId === BEN).length, 1, 'no grant while the person holds the floor');
  sink.heard('Moment noch, und der Preis?', 'person-mic');
  sink.answerStarted();
  sink.answerDone();
  assert.equal(c.floor.state('call_1')?.next?.agentId, BEN, 'after the person\'s turn and the focus\'s answer, Ben comes in again');
});

test('hand-over variant 6: a pass that read less than the newest final is dropped', () => {
  const c = groupCall();
  const { s, entry, sink, addressed } = c;
  sink.heard('Wann liefern wir?', 'person-mic');
  const first = c.lastFinal();
  s.timers.advance(1_000);
  sink.heard('Nein, warte – wer kann das prüfen?', 'person-mic');
  s.timers.advance(300);
  c.floor.bids('call_1', [{ agentId: BEN, about: 'Laut Mail der 22.' }], first);
  assert.equal(entry.state.floor?.queue.length, 0);
  assert.equal(entry.state.floor?.next, undefined);
  assert.deepEqual(addressed, []);
  c.floor.bids('call_1', [{ agentId: BEN, about: 'Ich prüfe es.' }], c.lastFinal());
  assert.equal(c.floor.state('call_1')?.next?.agentId, BEN, 'a pass on what the ear heard last comes in on an open floor');
});

test('rule 0 at the hub, both orders of a name and the focus\'s answer (the real gate path)', async (t) => {
  for (const nameFirst of [true, false]) {
    const c = groupCall();
    const { s, entry, sink } = c;
    wireGate(s.services, { log: s.log } as unknown as CallParts, { opener: (() => { throw new Error('a name asks no model'); }) as unknown as ChatOpener });
    t.after(() => stopGate(s.services));
    if (!nameFirst) sink.answerStarted(); // the focus answers before the sentence's words are there
    sink.heard('Ben, wann liefern wir?', 'person-mic'); // the name reaches the floor in the same tick
    await s.flush();
    if (nameFirst) {
      assert.equal(entry.state.floor?.next?.agentId, BEN, 'named: next');
      sink.answerStarted();
      assert.equal(entry.state.agents.find((agent) => agent.agentId === BEN)?.speaking, true, 'the answer that follows is his');
      assert.equal(entry.state.floor?.next, undefined);
      assert.equal(entry.state.floor?.aiChain, 1);
    } else {
      assert.equal(entry.state.agents.find((agent) => agent.agentId === AVA)?.speaking, true, 'the focus keeps its turn');
      assert.equal(entry.state.floor?.next?.agentId, BEN, 'Ben is next after it');
      assert.equal(entry.state.floor?.aiChain, 1);
    }
    sink.speechStarted(); // the person cuts in
    assert.ok(entry.state.floor?.person !== undefined, 'the person holds the floor');
    assert.equal(entry.state.floor?.next, undefined);
    assert.deepEqual(entry.state.floor?.queue.map((bid) => bid.agentId), nameFirst ? [] : [BEN]);
    stopGate(s.services);
  }
});

test('the floor\'s life: a silent holder is released by its timer; a session\'s end releases; no agent besides the lead – no floor', async () => {
  const c = groupCall();
  const { s, entry, sink } = c;
  sink.answerStarted();
  c.floor.bids('call_1', [{ agentId: BEN, about: 'Kurz zum Datum' }], 0);
  s.timers.advance(FLOOR_HOLDER_SILENT_MS - 1);
  assert.equal(entry.state.agents.find((agent) => agent.agentId === AVA)?.speaking, true);
  s.timers.advance(1);
  assert.equal(entry.state.agents.find((agent) => agent.agentId === AVA)?.speaking, undefined, 'released: no delta for 2.5 s');
  assert.equal(entry.state.floor?.next?.agentId, BEN, 'and the waiting one comes in');

  const d = groupCall();
  d.sink.answerStarted();
  d.sink.closed();
  assert.equal(d.entry.state.agents.find((agent) => agent.agentId === AVA)?.speaking, undefined, 'its session ended');

  d.s.hub.setRole('call_1', BEN, 'out', 'person');
  assert.equal(d.entry.state.floor, undefined, 'only the lead is left: the floor ends');
  d.s.hub.setRole('call_1', BEN, 'listening', 'person');
  assert.deepEqual(d.entry.state.floor, { queue: [], aiChain: 0 });

  const off = groupCall('off');
  assert.equal(off.entry.state.floor, undefined, 'mode off: no floor');
  assert.equal(off.floor.state('call_1'), undefined);
});
