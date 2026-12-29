// The steps of a call with a friend, sound only (shared/model/friends.ts FriendCallStep). The caller opens the microphone and
// rings every device of the friend. The one that picks up says 'take'; the caller sends its offer to that device alone and
// ends the ringing of the others with 'taken'; that device answers. Whole SDPs with their candidates, no step between.
// One call at a time: a second one hears 'busy'. Two who call each other in the same moment get one call: the one with the
// lower id, which the other side takes by itself, its microphone being open for this friend already.
// A friend is a stranger's device as well: a step counts only from the friend and the device the call is with.
// Owns: which step comes when, how each end is said, that microphone and peer are let go at every end.
// Never: the browser itself (call-here.ts gives it microphone, peer and clock), a signal kept for later.

import { FRIEND_RING_MS } from '../../../shared/model/friends.ts';
import type { FriendCalled, FriendCallEnd, FriendCallStep } from '../../../shared/model/friends.ts';
import { BLOCKED, BROKE, BUSY, CALL_ENDED, declinedLine, ELSEWHERE, NOT_REACHABLE } from './words.ts';

export interface CallMic { stream: MediaStream; close: () => void }
export type PeerState = 'connected' | 'disconnected' | 'failed';
export interface CallPeer {
  offer: () => Promise<string>;
  answer: (offer: string) => Promise<string>;
  accept: (answer: string) => Promise<void>;
  mute: (on: boolean) => void;
  close: () => void;
}

/** What the screen shows. rings: theirs, not picked up. calls: ours, not picked up. over: `said` stands for a moment. */
export interface CallView {
  id: string;
  name: string;
  call: string;
  is: 'rings' | 'calls' | 'connects' | 'on' | 'over';
  since?: number;
  muted?: true;
  weak?: true;
  said?: string;
}

export interface CallDeps {
  tell: (step: { id: string; call: string; do: FriendCallStep; sdp?: string; why?: FriendCallEnd; to?: string }) => Promise<unknown>;
  mic: () => Promise<CallMic>;
  /** A new peer with this microphone; `heard` gets each change of the connection. */
  peer: (mic: CallMic, heard: (state: PeerState) => void) => CallPeer;
  /** Another call of this app holds the person already. */
  busy: () => boolean;
  ring: (on: boolean) => void;
  /** The microphone is open for a call, or no longer. */
  talk: (on: boolean) => void;
  show: (view: CallView | null) => void;
  missed: (id: string, name: string) => void;
  /** Why the microphone did not open, in words. */
  why: (error: unknown) => string;
  id: () => string;
  now: () => number;
  after: (ms: number, fn: () => void) => () => void;
}

export interface FriendCalls {
  call: (friend: { id: string; name: string }) => Promise<void>;
  heard: (step: FriendCalled) => void;
  accept: () => Promise<void>;
  /** Ends it from here, whatever it is at; one that rings is declined. Done once the other side was told, or could not be. */
  hang: () => Promise<void>;
  /** These are the friends now: a call with somebody who is none any more ends, for them as any call does. */
  still: (friend: (id: string) => boolean) => void;
  /** The page goes: a call that runs ends, one that only rings goes on ringing elsewhere. */
  leave: () => void;
  mute: () => void;
}

/** From the taken call to a connection, anew after offer and answer. Their signals may come through a relay. */
export const CONNECT_MS = 25_000;
/** A connection that went quiet comes back within this, or it is over. */
export const LOST_MS = 15_000;
const SAID_MS = 6_000;
/** A ring shown a little longer than the caller rings: its end is on the way. */
const RING_REST_MS = 2_000;
const ENDED_KEPT = 50;

interface Live {
  view: CallView;
  mine: boolean;
  /** Their device this call is with: the caller's, or the one that picked up. */
  device?: string;
  rang?: true;
  mic?: Promise<CallMic>;
  /** Its microphone went over to the call that took its place. */
  handed?: true;
  peer?: CallPeer;
  offer?: Promise<string>;
  /** The other side's offer or answer is here, so what fails now is the way between the two. */
  met?: true;
  over?: true;
  off?: () => void;
  lost?: () => void;
}

export function friendCalls(deps: CallDeps): FriendCalls {
  let live: Live | null = null;
  const ended = new Set<string>();

  const active = (): Live | null => (live && !live.over ? live : null);
  const past = (call: string) => {
    ended.add(call);
    if (ended.size > ENDED_KEPT) ended.delete(ended.values().next().value!);
  };
  const change = (at: Live, view: Partial<CallView>) => { at.view = { ...at.view, ...view }; if (live === at) deps.show(at.view); };
  const tell = (at: Live, step: FriendCallStep, more: { sdp?: string; why?: FriendCallEnd; to?: string } = {}) =>
    deps.tell({ id: at.view.id, call: at.view.call, do: step, ...more });
  /** An end nobody waits for: the other side has its own clock should it not arrive. */
  const tellEnd = (at: Live, why: FriendCallEnd, to = at.device): Promise<void> => tell(at, 'end', { why, ...(to ? { to } : {}) }).then(() => {}, () => {});
  const wait = (at: Live, ms: number, fn: () => void) => { at.off?.(); at.off = deps.after(ms, fn); };

  function start(view: CallView, mine: boolean, device?: string): Live {
    live?.off?.(); // a sentence that still stands makes room
    live = { view, mine, ...(device ? { device } : {}) };
    deps.show(view);
    return live;
  }

  /** The one end of every call. `said` stays for a moment, without it the call just goes. */
  function finish(at: Live, said?: string): void {
    if (at.over) return;
    at.over = true;
    past(at.view.call);
    at.off?.();
    at.lost?.();
    if (at.view.is === 'rings') deps.ring(false);
    try { at.peer?.close(); } catch { /* closed already */ }
    if (at.mic && !at.handed) { at.mic.then((mic) => mic.close(), () => {}); deps.talk(false); }
    if (live !== at) return;
    if (!said) { live = null; deps.show(null); return; }
    change(at, { is: 'over', said, weak: undefined });
    at.off = deps.after(SAID_MS, () => { if (live === at) { live = null; deps.show(null); } });
  }

  function open(at: Live): Promise<CallMic> {
    deps.talk(true);
    at.mic = deps.mic();
    return at.mic;
  }

  const connect = (at: Live) => wait(at, CONNECT_MS, () => fail(at));
  /** Not connected: the networks are to blame only once both sides had each other's word. */
  function fail(at: Live): void {
    if (at.over) return;
    tellEnd(at, at.met ? 'blocked' : 'hung');
    finish(at, at.met ? BLOCKED : BROKE);
  }

  const makePeer = (at: Live, mic: CallMic): CallPeer => at.peer = deps.peer(mic, (state) => {
    if (at.over) return;
    if (state === 'connected') {
      at.off?.();
      at.lost?.();
      at.lost = undefined;
      change(at, { is: 'on', since: at.view.since ?? deps.now(), weak: undefined });
    } else if (at.view.is !== 'on') {
      if (state === 'failed') fail(at);
    } else if (state === 'failed') {
      tellEnd(at, 'hung');
      finish(at, BROKE);
    } else if (!at.lost) {
      change(at, { weak: true });
      at.lost = deps.after(LOST_MS, () => { tellEnd(at, 'hung'); finish(at, BROKE); });
    }
  });

  async function call(friend: { id: string; name: string }): Promise<void> {
    if (active()) return;
    const at = start({ id: friend.id, name: friend.name, call: deps.id(), is: 'calls' }, true);
    let mic: CallMic;
    try { mic = await open(at); } catch (error) { finish(at, deps.why(error)); return; }
    if (at.over) return;
    try {
      at.offer = makePeer(at, mic).offer();
      at.offer.catch(() => {}); // read once somebody picks up
      at.rang = true;
      wait(at, FRIEND_RING_MS, () => { tellEnd(at, 'hung'); finish(at, NOT_REACHABLE); });
      await tell(at, 'ring');
    } catch { finish(at, NOT_REACHABLE); }
  }

  /** Picks up: the microphone first, so that nobody is told of a call that cannot be heard. */
  async function take(at: Live, given?: Promise<CallMic>): Promise<void> {
    if (at.view.is === 'rings') deps.ring(false);
    at.off?.();
    change(at, { is: 'connects' });
    try { await (given ? at.mic = given : open(at)); } catch (error) {
      if (at.over) return;
      tellEnd(at, 'declined');
      finish(at, deps.why(error));
      return;
    }
    if (at.over) return;
    connect(at);
    try { await tell(at, 'take', { to: at.device }); } catch { finish(at, BROKE); }
  }

  function rang(step: FriendCalled): void {
    if (ended.has(step.call) || live?.view.call === step.call) return;
    const now = active();
    if (now?.mine && now.view.is === 'calls' && now.view.id === step.id) {
      if (now.view.call < step.call) { past(step.call); return; } // their device takes ours by itself
      const mic = now.mic;
      now.handed = true;
      if (now.rang) tellEnd(now, 'taken', undefined);
      finish(now);
      void take(start({ id: step.id, name: step.name, call: step.call, is: 'connects' }, false, step.device), mic);
      return;
    }
    if (now || deps.busy()) {
      past(step.call);
      deps.tell({ id: step.id, call: step.call, do: 'end', why: 'busy', to: step.device }).catch(() => {});
      deps.missed(step.id, step.name);
      return;
    }
    const at = start({ id: step.id, name: step.name, call: step.call, is: 'rings' }, false, step.device);
    deps.ring(true);
    wait(at, FRIEND_RING_MS + RING_REST_MS, () => { finish(at); deps.missed(step.id, step.name); });
  }

  async function taken(step: FriendCalled): Promise<void> {
    const at = active();
    const over = (why: FriendCallEnd) => { deps.tell({ id: step.id, call: step.call, do: 'end', why, to: step.device }).catch(() => {}); };
    if (!at?.mine || at.view.call !== step.call || at.view.id !== step.id) { over('hung'); return; } // that call is over here
    if (at.device) { if (at.device !== step.device) over('taken'); return; }
    at.device = step.device;
    change(at, { is: 'connects' });
    connect(at);
    try {
      const sdp = await at.offer!;
      if (at.over) return;
      await tell(at, 'offer', { sdp, to: at.device });
      if (!at.over) tellEnd(at, 'taken', ''); // to all: the one that has the offer knows it is not meant
    } catch { fail(at); }
  }

  async function met(at: Live, step: FriendCalled): Promise<void> {
    if (!step.sdp || at.met || at.view.is !== 'connects') return;
    at.met = true;
    connect(at);
    try {
      if (at.mine) { await at.peer!.accept(step.sdp); return; }
      const mic = await at.mic!;
      if (at.over) return;
      const sdp = await makePeer(at, mic).answer(step.sdp);
      if (!at.over) await tell(at, 'answer', { sdp, to: at.device });
    } catch {
      if (at.over) return;
      tellEnd(at, 'hung');
      finish(at, BROKE);
    }
  }

  function gone(at: Live, step: FriendCalled): void {
    if (at.mine && !at.device) { // nobody has it yet: one no is the person's no
      if (step.why === 'taken') return;
      const busy = step.why === 'busy';
      tellEnd(at, busy ? 'busy' : 'declined');
      finish(at, busy ? BUSY : declinedLine(at.view.name));
      return;
    }
    // Taken or declined in another window of this device, or on another own one: whoever says so, it only rings here.
    if (at.view.is === 'rings' && step.why === 'taken') { finish(at); return; }
    if (step.device !== at.device) return;
    if (at.view.is === 'rings') {
      finish(at);
      if (step.why === 'hung') deps.missed(step.id, step.name);
      return;
    }
    if (step.why === 'taken') { if (!at.met) finish(at, ELSEWHERE); return; }
    finish(at, step.why === 'blocked' ? BLOCKED : CALL_ENDED);
  }

  async function hang(said?: string): Promise<void> {
    const at = active();
    if (!at) return;
    const told = at.view.is === 'rings' ? tellEnd(at, 'declined') : at.device || at.rang ? tellEnd(at, 'hung') : undefined;
    finish(at, said);
    await told;
  }

  return {
    call,
    hang: () => hang(),
    still(friend) { const at = active(); if (at && !friend(at.view.id)) void hang(at.view.is === 'rings' ? undefined : CALL_ENDED); },
    leave() { const at = active(); if (at && at.view.is !== 'rings') void hang(); },
    heard(step) {
      if (step.do === 'ring') { rang(step); return; }
      if (step.do === 'take') { void taken(step); return; }
      const at = active();
      const ours = at && at.view.call === step.call && at.view.id === step.id ? at : null;
      if (step.do === 'end') { if (ours) gone(ours, step); else past(step.call); return; }
      if (ours && step.device === ours.device && (step.do === 'offer') === !ours.mine) void met(ours, step);
    },
    async accept() { const at = active(); if (at?.view.is === 'rings') await take(at); },
    mute() {
      const at = active();
      if (!at?.peer) return;
      const muted = !at.view.muted;
      at.peer.mute(muted);
      change(at, { muted: muted || undefined });
    },
  };
}
