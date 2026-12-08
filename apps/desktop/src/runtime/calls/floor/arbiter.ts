// Meetings with AIs, F1 (workspace dev/meetings/SIMPLICITY.md, 07.12.2026): the call floor's one pure step – who is
// next, who waits, and the moment a waiting agent is brought in. It opens no voice itself; it keeps the queue, says when
// to grant and – F3, an agent may speak in a voice of its own – when to cut. The rules:
//  0. The person wins: from their speech start (or first partial) nothing is granted and a `next` goes back to the head
//     of the queue; they hold the floor until their final, which also starts the AI chain anew. Who speaks then is cut.
//  - A name in the person's final (names.ts namedAgents, on the gate path – which already brought that agent in and woke
//    it) makes that agent `next`; nothing more to grant.
//  - Bids come from listening agents and wait first in, first out for FLOOR_BID_TTL_MS; a new bid of the same agent
//    replaces its old one in place.
//  - Two grant moments only (H2 – the focus never waits): a pass returns while the floor is open, or the holder's answer
//    ends – done, its session's end, or no answer delta for FLOOR_HOLDER_SILENT_MS (a release). Then the head of the
//    queue is brought in, unless FLOOR_AI_CHAIN_MAX AI turns ran since the person spoke.
//  - An answer that starts is a turn: the `next` agent's own (it stops being next), else the focus's (H2).
//  - Taps: "Let speak" puts the agent first and counts as the person's turn (the chain starts anew); "Not now" drops its
//    bid or its `next`.
// Owns: step, signalOf, nextTick. Never: timers, the hub, names, models – it reads FloorView and returns effects.

import {
  FLOOR_ABOUT_CHARS, FLOOR_AI_CHAIN_MAX, FLOOR_BID_TTL_MS, FLOOR_HOLDER_SILENT_MS,
  type FloorBid, type FloorEffect, type FloorInput, type FloorSignal, type FloorState, type FloorStep, type FloorStepFn, type FloorView,
} from '../../../shared/model/call-floor.ts';

/** A new call's floor. */
export function emptyFloor(): FloorState {
  return { queue: [], aiChain: 0 };
}

export const step: FloorStepFn = (state, input, view) => {
  const now = expire(state, input.at);
  switch (input.t) {
    case 'person': return input.phase === 'start' ? personStarts(now, view, input.at) : same(personEnds(now));
    case 'named': return same(named(now, input.agentIds, view, input.at));
    case 'answer': return answer(now, input, view);
    case 'bids': return bids(now, input, view);
    case 'tap': return input.op === 'grant' ? tapGrant(now, input.agentId, view, input.at) : same(dismiss(now, input.agentId));
    case 'tick': return tick(now, view, input.at);
  }
};

/** What an agent shows now – derived, never stored. */
export function signalOf(agentId: string, state: FloorState, view: FloorView): FloorSignal {
  if (view.speaking === agentId) return 'speaking';
  if (state.next?.agentId === agentId) return 'next';
  if (state.queue.some((bid) => bid.agentId === agentId)) return 'wants';
  return 'listening';
}

/** When time alone changes the floor next (a silent holder, a bid's or a `next`'s end), or undefined. */
export function nextTick(state: FloorState, view: FloorView): number | undefined {
  const times = state.queue.map((bid) => bid.expiresAt);
  if (state.next) times.push(state.next.at + FLOOR_BID_TTL_MS);
  if (view.speaking && state.aliveAt !== undefined) times.push(state.aliveAt + FLOOR_HOLDER_SILENT_MS);
  return times.length ? Math.min(...times) : undefined;
}

// ------------------------------------------------------------------ the rules

function personStarts(state: FloorState, view: FloorView, at: number): FloorStep {
  if (state.person !== undefined) return same(state);
  return { state: { ...withdraw(state, at), person: at }, effects: view.speaking ? [{ t: 'cut', agentId: view.speaking }] : [] };
}

function personEnds(state: FloorState): FloorState {
  if (state.person === undefined && state.aiChain === 0) return state;
  return { ...drop(state, 'person'), aiChain: 0 };
}

function named(state: FloorState, agentIds: readonly string[], view: FloorView, at: number): FloorState {
  const agentId = agentIds.find((id) => id !== view.speaking);
  if (!agentId || state.next?.agentId === agentId) return state;
  const queue = state.queue.filter((bid) => bid.agentId !== agentId);
  // the person already speaks again: the named agent waits first in line (rule 0)
  if (state.person !== undefined) return { ...state, queue: [{ agentId, about: '', at, expiresAt: at + FLOOR_BID_TTL_MS }, ...queue] };
  const before = withdraw({ ...state, queue }, at);
  return { ...before, next: { agentId, why: 'named', at }, aiChain: before.aiChain + 1 };
}

function answer(state: FloorState, input: Extract<FloorInput, { t: 'answer' }>, view: FloorView): FloorStep {
  const { agentId, at } = input;
  switch (input.phase) {
    case 'start': {
      const queue = state.queue.filter((bid) => bid.agentId !== agentId);
      if (state.next?.agentId === agentId) return same({ ...drop(state, 'next'), queue, aliveAt: at });
      return same({ ...state, queue, aliveAt: at, aiChain: state.aiChain + 1 }); // the focus's own turn (H2)
    }
    case 'delta': return same(view.speaking === agentId ? { ...state, aliveAt: at } : state);
    case 'done': return grant(drop(state, 'aliveAt'), without(view, agentId), at);
    case 'end': return view.speaking === agentId ? release(state, agentId, view, at) : same(state);
  }
}

function bids(state: FloorState, input: Extract<FloorInput, { t: 'bids' }>, view: FloorView): FloorStep {
  if (view.heard !== undefined && input.heard < view.heard) return same(state); // it read less than the ear heard since
  const queue = [...state.queue];
  for (const { agentId, about } of input.bids) {
    if (!view.listening.includes(agentId) || agentId === view.speaking || agentId === state.next?.agentId) continue;
    const text = about.replace(/\s+/g, ' ').trim().slice(0, FLOOR_ABOUT_CHARS);
    const at = queue.findIndex((bid) => bid.agentId === agentId);
    if (at >= 0) queue[at] = { ...queue[at], about: text, expiresAt: input.at + FLOOR_BID_TTL_MS };
    else queue.push({ agentId, about: text, at: input.at, expiresAt: input.at + FLOOR_BID_TTL_MS });
  }
  return grant({ ...state, queue }, view, input.at);
}

function tapGrant(state: FloorState, agentId: string, view: FloorView, at: number): FloorStep {
  if (view.speaking === agentId || state.next?.agentId === agentId) return same(state);
  const bid = state.queue.find((one) => one.agentId === agentId) ?? { agentId, about: '', at, expiresAt: at + FLOOR_BID_TTL_MS };
  const first: FloorState = { ...state, queue: [bid, ...state.queue.filter((one) => one !== bid)], aiChain: 0 };
  return grant(first, view, at, 'tap');
}

function dismiss(state: FloorState, agentId: string): FloorState {
  const queue = state.queue.filter((bid) => bid.agentId !== agentId);
  const kept = state.next?.agentId === agentId ? drop(state, 'next') : state;
  return queue.length === state.queue.length ? kept : { ...kept, queue };
}

function tick(state: FloorState, view: FloorView, at: number): FloorStep {
  if (view.speaking && state.aliveAt !== undefined && at - state.aliveAt >= FLOOR_HOLDER_SILENT_MS) return release(state, view.speaking, view, at);
  return same(state);
}

// ------------------------------------------------------------------ helpers

/** The holder's turn is over without its answerDone: say so, then it is a grant moment. */
function release(state: FloorState, agentId: string, view: FloorView, at: number): FloorStep {
  const after = grant(drop(state, 'aliveAt'), without(view, agentId), at);
  return { state: after.state, effects: [{ t: 'release', agentId }, ...after.effects] };
}

/** A grant moment: the head of the queue comes in when the floor is open and the chain allows it. */
function grant(state: FloorState, view: FloorView, at: number, why: 'bid' | 'tap' = 'bid'): FloorStep {
  const head = state.queue[0];
  if (!head || state.person !== undefined || view.speaking || state.next || state.aiChain >= FLOOR_AI_CHAIN_MAX) return same(state);
  const about = head.about || undefined;
  const next = { agentId: head.agentId, why, at, ...(about ? { about } : {}) };
  const effect: FloorEffect = { t: 'grant', agentId: head.agentId, ...(about ? { about } : {}) };
  return { state: { ...state, queue: state.queue.slice(1), next, aiChain: state.aiChain + 1 }, effects: [effect] };
}

/** Rule 0's withdrawal: a `next` goes back to the head of the queue with a fresh life. */
function withdraw(state: FloorState, at: number): FloorState {
  const next = state.next;
  if (!next) return state;
  const back: FloorBid = { agentId: next.agentId, about: next.about ?? '', at: next.at, expiresAt: at + FLOOR_BID_TTL_MS };
  return { ...drop(state, 'next'), queue: [back, ...state.queue.filter((bid) => bid.agentId !== next.agentId)] };
}

/** Bids and a `next` whose life is over leave; the same state when nothing did. */
function expire(state: FloorState, at: number): FloorState {
  const queue = state.queue.filter((bid) => bid.expiresAt > at);
  const stale = state.next !== undefined && state.next.at + FLOOR_BID_TTL_MS <= at;
  if (!stale && queue.length === state.queue.length) return state;
  return { ...(stale ? drop(state, 'next') : state), queue };
}

function drop(state: FloorState, key: 'person' | 'next' | 'aliveAt'): FloorState {
  if (state[key] === undefined) return state;
  const copy = { ...state };
  delete copy[key];
  return copy;
}

function without(view: FloorView, agentId: string): FloorView {
  return view.speaking === agentId ? { ...view, speaking: undefined } : view;
}

function same(state: FloorState): FloorStep {
  return { state, effects: [] };
}
