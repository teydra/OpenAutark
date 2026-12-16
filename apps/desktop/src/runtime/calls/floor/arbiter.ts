// Meetings with AIs, F1 (workspace dev/meetings/SIMPLICITY.md, 07.12.2026): the call floor's one pure step – who is
// next, who waits, and the moment a waiting agent is brought in. It opens no voice itself; it keeps the line, says when
// to grant and – F3, an agent may speak in a voice of its own – when to cut. The rules:
//  0. The person wins: from their speech start (or first partial) nothing is granted and a `next` goes back to the head
//     of the line; they hold the floor until their final, which also starts the AI chain anew. Who speaks then is cut,
//     and a holder whose words are only still read aloud lets go.
//  One line says who speaks next, `next` and then `queue`:
//  - The names in the person's final (names.ts namedAgents, on the gate path – which already brought them in) go to its
//    head in the order said, the first as `next`; each gets one turn, whatever the chain says.
//  - Bids come from every agent but the lead and wait behind, first in, first out; a new bid of the same agent replaces its
//    old one in place. A bid ages only while the floor is free (FLOOR_BID_TTL_MS); the pass for the person's next
//    sentence is asked about the waiting ones again and drops those it does not bid for.
//  - Two grant moments only (H2 – the focus never waits): a pass returns while the floor is open, or the holder's turn
//    ends – done, its session's end, its words read, or no answer delta for FLOOR_HOLDER_SILENT_MS (a release). Then the
//    head of the line comes in, a bid only while fewer than FLOOR_AI_CHAIN_MAX AI turns ran since the person spoke.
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
  const now = expire(state, input.at, view);
  switch (input.t) {
    case 'person': return input.phase === 'start' ? personStarts(now, view, input.at) : personEnds(now, view, input.at);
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

/** When time alone changes the floor next (the holder's end, a bid's or a `next`'s end), or undefined. */
export function nextTick(state: FloorState, view: FloorView): number | undefined {
  const times = held(state, view) ? [] : state.queue.map((bid) => bid.expiresAt);
  if (state.next) times.push(state.next.at + FLOOR_BID_TTL_MS);
  if (view.speaking) {
    const end = state.until ?? (state.aliveAt === undefined ? undefined : state.aliveAt + FLOOR_HOLDER_SILENT_MS);
    if (end !== undefined) times.push(end);
  }
  return times.length ? Math.min(...times) : undefined;
}

// ------------------------------------------------------------------ the rules

function personStarts(state: FloorState, view: FloorView, at: number): FloorStep {
  if (state.person !== undefined) return same(state);
  return { state: { ...withdraw(state, at), person: at }, effects: view.speaking ? [{ t: 'cut', agentId: view.speaking }] : [] };
}

/** Their final: the chain starts anew, a `next` they did not name waits again, and words only still read aloud are over. */
function personEnds(state: FloorState, view: FloorView, at: number): FloorStep {
  const read = state.read === true;
  if (state.person === undefined && state.aiChain === 0 && !state.next && !read && !state.queue.length) return same(state);
  const open = drop(read ? drop(drop(withdraw(state, at), 'until'), 'read') : withdraw(state, at), 'person');
  const effects: FloorEffect[] = read && view.speaking ? [{ t: 'release', agentId: view.speaking }] : [];
  return { state: { ...(read ? drop(open, 'aliveAt') : open), queue: renew(open.queue, at), aiChain: 0 }, effects };
}

function named(state: FloorState, agentIds: readonly string[], view: FloorView, at: number): FloorState {
  // who speaks now is named already – but not one the free voice still writes: it answers this sentence anew
  const said = [...new Set(agentIds)].filter((id) => id !== view.speaking || state.until !== undefined);
  if (!said.length) return state;
  // A late name for the answer being written already counted at start. A new final resets the chain first.
  const writing = view.speaking === said[0] && !state.read && state.aiChain > 0;
  const turn = state.next?.agentId === said[0] || writing ? 0 : 1;
  const before = withdraw(state, at);
  const called: FloorBid[] = said.map((agentId) => ({ agentId, about: '', at, expiresAt: at + FLOOR_BID_TTL_MS, named: true }));
  const queue = [...called, ...before.queue.filter((bid) => !said.includes(bid.agentId))];
  // the person already speaks again: the named agents wait first in line (rule 0)
  if (before.person !== undefined) return { ...before, queue };
  return { ...before, queue: queue.slice(1), next: { agentId: said[0], why: 'named', at }, aiChain: before.aiChain + turn };
}

function answer(state: FloorState, input: Extract<FloorInput, { t: 'answer' }>, view: FloorView): FloorStep {
  const { agentId, at } = input;
  switch (input.phase) {
    case 'start': {
      const queue = state.queue.filter((bid) => bid.agentId !== agentId);
      const open = { ...drop(drop(state, 'until'), 'read'), queue, aliveAt: at, ...(input.until !== undefined ? { until: input.until } : {}) };
      if (state.next?.agentId === agentId) return same(drop(open, 'next'));
      return same({ ...open, aiChain: state.aiChain + 1 }); // the focus's own turn (H2)
    }
    case 'delta': return same(view.speaking === agentId ? { ...state, aliveAt: at } : state);
    case 'said': return same(view.speaking === agentId ? { ...state, aliveAt: at, until: input.until, read: true } : state);
    case 'done': return grant(ended(state, at), without(view, agentId), at);
    case 'end': return view.speaking === agentId ? release(state, agentId, view, at) : same(state);
  }
}

function bids(state: FloorState, input: Extract<FloorInput, { t: 'bids' }>, view: FloorView): FloorStep {
  if (view.heard !== undefined && input.heard < view.heard) return same(state); // it read less than the ear heard since
  const again = new Set(input.bids.map((bid) => bid.agentId));
  const queue = state.queue.filter((bid) => bid.named || !input.asked?.includes(bid.agentId) || again.has(bid.agentId));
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
  if (!view.speaking) return same(state);
  const over = state.until !== undefined ? at >= state.until : state.aliveAt !== undefined && at - state.aliveAt >= FLOOR_HOLDER_SILENT_MS;
  return over ? release(state, view.speaking, view, at) : same(state);
}

// ------------------------------------------------------------------ helpers

/** The holder's turn is over without its answerDone: say so, then it is a grant moment. */
function release(state: FloorState, agentId: string, view: FloorView, at: number): FloorStep {
  const after = grant(ended(state, at), without(view, agentId), at);
  return { state: after.state, effects: [{ t: 'release', agentId }, ...after.effects] };
}

/** A grant moment: the head of the line comes in when the floor is open and, for a bid, the chain allows it. */
function grant(state: FloorState, view: FloorView, at: number, why: 'bid' | 'tap' = 'bid'): FloorStep {
  const head = state.queue[0];
  if (!head || state.person !== undefined || view.speaking || state.next || (state.aiChain >= FLOOR_AI_CHAIN_MAX && !head.named)) return same(state);
  const about = head.about || undefined;
  const next = { agentId: head.agentId, why: head.named ? 'named' as const : why, at, ...(about ? { about } : {}) };
  const effect: FloorEffect = { t: 'grant', agentId: head.agentId, ...(about ? { about } : {}) };
  return { state: { ...state, queue: state.queue.slice(1), next, aiChain: state.aiChain + 1 }, effects: [effect] };
}

/** Rule 0's withdrawal: a `next` goes back to the head of the line with a fresh life. */
function withdraw(state: FloorState, at: number): FloorState {
  const next = state.next;
  if (!next) return state;
  const back: FloorBid = { agentId: next.agentId, about: next.about ?? '', at: next.at, expiresAt: at + FLOOR_BID_TTL_MS, ...(next.why === 'named' ? { named: true as const } : {}) };
  return { ...drop(state, 'next'), queue: [back, ...state.queue.filter((bid) => bid.agentId !== next.agentId)] };
}

/** Someone holds the floor: the waiting ones do not age meanwhile. */
function held(state: FloorState, view: FloorView): boolean {
  return view.speaking !== undefined || state.person !== undefined || state.aliveAt !== undefined;
}

function renew(queue: readonly FloorBid[], at: number): FloorBid[] {
  return queue.map((bid) => ({ ...bid, expiresAt: Math.max(bid.expiresAt, at + FLOOR_BID_TTL_MS) }));
}

/** The holder's turn is over: its signs of life go, and the waiting ones start their wait on the free floor now. */
function ended(state: FloorState, at: number): FloorState {
  const open = drop(drop(drop(state, 'aliveAt'), 'until'), 'read');
  return open.queue.length ? { ...open, queue: renew(open.queue, at) } : open;
}

/** Bids and a `next` whose life is over leave; the same state when nothing did. */
function expire(state: FloorState, at: number, view: FloorView): FloorState {
  const queue = held(state, view) ? state.queue : state.queue.filter((bid) => bid.expiresAt > at);
  const stale = state.next !== undefined && state.next.at + FLOOR_BID_TTL_MS <= at;
  if (!stale && queue.length === state.queue.length) return state;
  return { ...(stale ? drop(state, 'next') : state), queue };
}

function drop(state: FloorState, key: 'person' | 'next' | 'aliveAt' | 'until' | 'read'): FloorState {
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
