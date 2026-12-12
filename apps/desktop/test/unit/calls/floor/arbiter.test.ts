// The call floor's pure step (src/runtime/calls/floor/arbiter.ts, F1 – workspace dev/meetings/SIMPLICITY.md): rule 0
// (the person wins) in both orders of a name and the focus's answer, named agents, FIFO bids with their life, the two
// grant moments, the AI chain, taps, the dead-holder release, stale passes, and the signals derived on read.
// Owns: these assertions only. Never: the hub or a voice (one-agent.test.ts, hand-over.test.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFloor, nextTick, signalOf, step } from '../../../../src/runtime/calls/floor/arbiter.ts';
import {
  FLOOR_ABOUT_CHARS, FLOOR_AI_CHAIN_MAX, FLOOR_BID_TTL_MS, FLOOR_HOLDER_SILENT_MS,
  type FloorEffect, type FloorInput, type FloorState, type FloorView,
} from '../../../../src/shared/model/call-floor.ts';

const K = 'ag_k'; // the lead: the focus, the ear's speaker
const P = 'ag_p';
const B = 'ag_b';
const C = 'ag_c';
const LISTENING: FloorView = { listening: [P, B, C] };
const speaking = (agentId: string, view: FloorView = LISTENING): FloorView => ({ ...view, speaking: agentId });

/** A floor driven input by input; `go` returns that step's effects. */
function floor(start: FloorState = emptyFloor()) {
  let state = start;
  const go = (input: FloorInput, view: FloorView = LISTENING): FloorEffect[] => {
    const out = step(state, input, view);
    state = out.state;
    return out.effects;
  };
  return { go, get state() { return state; } };
}
const bid = (agentId: string, about: string, at: number, heard = 0): FloorInput => ({ t: 'bids', bids: [{ agentId, about }], heard, at });
const queueOf = (state: FloorState) => state.queue.map((one) => one.agentId);

test('rule 0: the person speaks – no grant, a next goes back to the head of the queue; their final ends the chain', () => {
  const f = floor();
  assert.deepEqual(f.go(bid(B, 'the 22nd', 100)), [{ t: 'grant', agentId: B, about: 'the 22nd' }], 'a pass while the floor is open grants the head');
  assert.deepEqual(f.go(bid(P, 'the budget', 200)), [], 'B is next: P waits');
  assert.equal(f.state.next?.agentId, B);
  assert.deepEqual(f.go({ t: 'person', phase: 'start', at: 300 }), []);
  assert.equal(f.state.person, 300);
  assert.equal(f.state.next, undefined, 'the grant is withdrawn');
  assert.deepEqual(queueOf(f.state), [B, P], 'back at the head, before the older wait');
  assert.equal(f.state.queue[0].about, 'the 22nd');
  assert.deepEqual(f.go({ t: 'person', phase: 'start', at: 350 }), [], 'a second start (the first partial after speechStarted) changes nothing');
  assert.equal(f.state.person, 300);
  assert.deepEqual(f.go(bid(C, 'a link', 400)), [], 'no grant while the person speaks');
  assert.deepEqual(f.go({ t: 'answer', agentId: K, phase: 'done', at: 450 }), [], 'not at an answer\'s end either');
  assert.deepEqual(f.go({ t: 'tap', op: 'grant', agentId: C, at: 460 }), [], 'not even on a tap');
  assert.equal(f.state.queue[0].agentId, C, 'the tap only puts C first');
  f.go({ t: 'person', phase: 'final', at: 500 });
  assert.equal(f.state.person, undefined);
  assert.equal(f.state.aiChain, 0);
});

test('rule 0, name before the focus answers: the named agent is next, and the answer that follows is its turn', () => {
  const f = floor();
  f.go({ t: 'person', phase: 'start', at: 0 });
  f.go({ t: 'person', phase: 'final', at: 1_000 });
  assert.deepEqual(f.go({ t: 'named', agentIds: [P], at: 1_010 }), [], 'the gate path brought it in already: no grant');
  assert.deepEqual(f.state.next, { agentId: P, why: 'named', at: 1_010 });
  assert.equal(f.state.aiChain, 1);
  // the shared voice speaks as the floor's next (hub.speaker), so its answer starts as P's
  f.go({ t: 'answer', agentId: P, phase: 'start', at: 1_350 }, speaking(P));
  assert.equal(f.state.next, undefined);
  assert.equal(f.state.aiChain, 1, 'counted once, when it became next');
  // the person cuts in: they hold the floor, whoever speaks is cut (F3); nobody is waiting
  assert.deepEqual(f.go({ t: 'person', phase: 'start', at: 2_000 }, speaking(P)), [{ t: 'cut', agentId: P }]);
  assert.deepEqual(f.go({ t: 'person', phase: 'start', at: 2_050 }, speaking(P)), [], 'cut once');
  assert.equal(f.state.person, 2_000);
  assert.deepEqual(queueOf(f.state), []);
});

test('rule 0, name after the focus answers: the focus keeps its turn, the named agent is next after it', () => {
  const f = floor();
  f.go({ t: 'person', phase: 'final', at: 1_000 });
  f.go({ t: 'answer', agentId: K, phase: 'start', at: 1_350 }, speaking(K));
  assert.equal(f.state.aiChain, 1, 'the focus\'s own answer is its turn (H2)');
  f.go({ t: 'named', agentIds: [P], at: 1_400 }, speaking(K));
  assert.equal(f.state.next?.agentId, P);
  assert.equal(f.state.aiChain, 2);
  assert.deepEqual(f.go({ t: 'answer', agentId: K, phase: 'done', at: 3_000 }), [], 'P is next already – nothing to grant');
  // the person speaks before P's turn: P waits first in line
  f.go({ t: 'person', phase: 'start', at: 3_100 });
  assert.equal(f.state.next, undefined);
  assert.deepEqual(queueOf(f.state), [P]);
  // a name while the person already speaks again waits in line too
  f.go({ t: 'named', agentIds: [B], at: 3_200 });
  assert.equal(f.state.next, undefined);
  assert.deepEqual(queueOf(f.state), [B, P]);
});

test('named: the speaking agent is no new next; the other names of the same final wait behind it, in the order said', () => {
  const f = floor();
  f.go({ t: 'named', agentIds: [K, P, B], at: 10 }, speaking(K));
  assert.equal(f.state.next?.agentId, P);
  f.go(bid(P, 'stale', 20, 0), speaking(K));
  assert.deepEqual(queueOf(f.state), [B], 'B waits behind; the next one does not bid');
});

test('bids: first in, first out, one per agent – a new one replaces the old in place; listening agents only; about ≤ 80', () => {
  const f = floor();
  const view = speaking(K);
  f.go(bid(P, 'first', 100), view);
  f.go(bid(B, 'second', 200), view);
  f.go({ t: 'bids', bids: [{ agentId: P, about: '  newer\n wish  ' }, { agentId: K, about: 'me' }, { agentId: 'ag_out', about: 'x' }, { agentId: C, about: 'y'.repeat(200) }], heard: 0, at: 300 }, view);
  assert.deepEqual(queueOf(f.state), [P, B, C], 'P keeps its place; the speaker and a non-listener are no bidders');
  assert.deepEqual(f.state.queue[0], { agentId: P, about: 'newer wish', at: 100, expiresAt: 300 + FLOOR_BID_TTL_MS });
  assert.equal(f.state.queue[2].about.length, FLOOR_ABOUT_CHARS);
});

test('bid life: a bid ages only while the floor is free – FLOOR_BID_TTL_MS there and it is gone; a next that never speaks is gone too', () => {
  const held = floor();
  held.go(bid(P, 'x', 0), speaking(K));
  held.go({ t: 'tick', at: 3 * FLOOR_BID_TTL_MS }, speaking(K));
  assert.deepEqual(queueOf(held.state), [P], 'K still holds the floor: P waits on');
  const f = floor({ queue: [], aiChain: FLOOR_AI_CHAIN_MAX }); // nothing is granted: the bid waits on a free floor
  f.go(bid(P, 'x', 0));
  f.go({ t: 'tick', at: FLOOR_BID_TTL_MS - 1 });
  assert.deepEqual(queueOf(f.state), [P]);
  f.go({ t: 'tick', at: FLOOR_BID_TTL_MS });
  assert.deepEqual(queueOf(f.state), []);
  f.go({ t: 'named', agentIds: [B], at: 50_000 });
  f.go({ t: 'tick', at: 50_000 + FLOOR_BID_TTL_MS });
  assert.equal(f.state.next, undefined);
});

test('grant moments: a pass while the floor is open, the holder\'s answerDone – never while someone speaks or is next', () => {
  const f = floor();
  assert.deepEqual(f.go(bid(P, 'a', 100), speaking(K)), [], 'K speaks: P waits');
  assert.equal(signalOf(P, f.state, speaking(K)), 'wants');
  assert.deepEqual(f.go({ t: 'tick', at: 200 }, speaking(K)), [], 'a tick is no grant moment');
  assert.deepEqual(f.go({ t: 'answer', agentId: K, phase: 'done', at: 300 }), [{ t: 'grant', agentId: P, about: 'a' }]);
  assert.deepEqual(f.state.next, { agentId: P, why: 'bid', about: 'a', at: 300 });
  assert.equal(signalOf(P, f.state, LISTENING), 'next');
  assert.deepEqual(f.go(bid(B, 'b', 400)), [], 'P is next: B waits');
  f.go({ t: 'answer', agentId: P, phase: 'start', at: 500 }, speaking(P));
  assert.equal(f.state.next, undefined);
  assert.equal(signalOf(P, f.state, speaking(P)), 'speaking');
  assert.deepEqual(f.go({ t: 'answer', agentId: P, phase: 'done', at: 900 }), [{ t: 'grant', agentId: B, about: 'b' }]);
  assert.equal(f.state.aiChain, 2);
});

test('the AI chain: at FLOOR_AI_CHAIN_MAX no bid is granted until the person speaks', () => {
  const f = floor();
  for (let turn = 0; turn < FLOOR_AI_CHAIN_MAX; turn++) {
    f.go({ t: 'answer', agentId: K, phase: 'start', at: turn * 10 }, speaking(K));
    f.go({ t: 'answer', agentId: K, phase: 'done', at: turn * 10 + 5 });
  }
  assert.equal(f.state.aiChain, FLOOR_AI_CHAIN_MAX);
  assert.deepEqual(f.go(bid(P, 'more', 100)), [], 'the chain is full');
  assert.deepEqual(queueOf(f.state), [P]);
  f.go({ t: 'person', phase: 'start', at: 200 });
  f.go({ t: 'person', phase: 'final', at: 300 });
  f.go({ t: 'answer', agentId: K, phase: 'start', at: 400 }, speaking(K));
  assert.deepEqual(f.go({ t: 'answer', agentId: K, phase: 'done', at: 500 }), [{ t: 'grant', agentId: P, about: 'more' }]);
});

test('taps: "Let speak" puts the agent first and counts as the person\'s turn; "Not now" drops its bid or its next', () => {
  const f = floor();
  f.go(bid(P, 'p', 10), speaking(K));
  f.go(bid(B, 'b', 20), speaking(K));
  assert.deepEqual(f.go({ t: 'tap', op: 'grant', agentId: B, at: 30 }, speaking(K)), [], 'K speaks: B goes first, no grant yet');
  assert.deepEqual(queueOf(f.state), [B, P]);
  f.go({ t: 'tap', op: 'dismiss', agentId: P, at: 40 }, speaking(K));
  assert.deepEqual(queueOf(f.state), [B]);
  const open = floor({ queue: [], aiChain: FLOOR_AI_CHAIN_MAX });
  assert.deepEqual(open.go({ t: 'tap', op: 'grant', agentId: C, at: 50 }), [{ t: 'grant', agentId: C }], 'open floor: at once, past a full chain');
  assert.deepEqual(open.state.next, { agentId: C, why: 'tap', at: 50 });
  assert.equal(open.state.aiChain, 1);
  open.go({ t: 'tap', op: 'dismiss', agentId: C, at: 60 });
  assert.equal(open.state.next, undefined);
});

test('dead holder: no delta for FLOOR_HOLDER_SILENT_MS, or its session ends – released, and the head comes in', () => {
  const f = floor();
  f.go({ t: 'answer', agentId: K, phase: 'start', at: 0 }, speaking(K));
  f.go(bid(P, 'p', 100), speaking(K));
  assert.equal(nextTick(f.state, speaking(K)), FLOOR_HOLDER_SILENT_MS);
  f.go({ t: 'answer', agentId: K, phase: 'delta', at: 2_000 }, speaking(K));
  assert.deepEqual(f.go({ t: 'tick', at: FLOOR_HOLDER_SILENT_MS }, speaking(K)), [], 'a delta keeps it alive');
  assert.deepEqual(f.go({ t: 'tick', at: 2_000 + FLOOR_HOLDER_SILENT_MS }, speaking(K)), [{ t: 'release', agentId: K }, { t: 'grant', agentId: P, about: 'p' }]);
  assert.equal(f.state.aliveAt, undefined);

  const g = floor();
  g.go({ t: 'answer', agentId: K, phase: 'start', at: 0 }, speaking(K));
  assert.deepEqual(g.go({ t: 'answer', agentId: P, phase: 'end', at: 10 }, speaking(K)), [], 'another session\'s end is no release');
  assert.deepEqual(g.go({ t: 'answer', agentId: K, phase: 'end', at: 20 }, speaking(K)), [{ t: 'release', agentId: K }]);
  assert.deepEqual(g.go({ t: 'answer', agentId: P, phase: 'delta', at: 30 }, speaking(K)), [], 'a delta of no holder');
});

test('a pass older than the newest final is dropped: no bid from speech the ear did not hear', () => {
  const f = floor();
  const view: FloorView = { ...LISTENING, heard: 5_000 };
  assert.deepEqual(f.go(bid(P, 'old', 6_000, 4_000), view), []);
  assert.deepEqual(queueOf(f.state), []);
  assert.deepEqual(f.go(bid(P, 'new', 6_000, 5_000), view), [{ t: 'grant', agentId: P, about: 'new' }]);
});

test('an input that changes nothing returns the same state; signals are derived, never stored', () => {
  const start = emptyFloor();
  assert.equal(step(start, { t: 'tick', at: 1 }, LISTENING).state, start);
  assert.equal(step(start, { t: 'person', phase: 'final', at: 1 }, LISTENING).state, start);
  assert.equal(step(start, { t: 'answer', agentId: K, phase: 'delta', at: 1 }, LISTENING).state, start);
  assert.equal(signalOf(C, start, LISTENING), 'listening');
  assert.equal(nextTick(start, LISTENING), undefined);
  assert.ok(!('signal' in start));
});
