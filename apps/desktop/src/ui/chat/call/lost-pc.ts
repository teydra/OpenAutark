// 7.1.6: what a device talking in a call does when the PC that runs the call is gone (its power is off, its network dead).
// A live voice runs from this device straight to the provider, so it goes on without the PC, and the microphone with it:
// nobody is left who could say that the call is over. The device waits as long as a PC keeps a device whose link is down
// (DROP_GRACE_MS), then its call ends here. The PC may still live and hold this device in the call, so a hang-up that did not
// reach it is said once more when the link is back. When the page moved to another PC of the company, that one takes the call
// out of its list once it finds the first PC gone, or once that PC, which this device no longer reached, ended the call; the
// call's row tells both from a call that somebody ended.
// A short break ends no call: what a line said meanwhile needs sent goes out again (throughBreak). 7.1.13: neither does it end
// a start on its way: what the start asks is asked again while it has time (start-turn.ts), then the person reads that it did not start.
// 8.1.22: a live voice that did not connect asks who holds its call by now, before another voice goes on with it.
// Owns: that wait, that second word, those two questions and those repeats. Never: ends a voice itself (realtime-call.ts, composer/pwa-conversation.ts) or writes
// a call record.

import { effect, untracked } from '@preact/signals';
import { DROP_GRACE_MS } from '../../../shared/model/call-share.ts';
import { samePhone } from '../../../shared/model/same-phone.ts';
import { CALL_LOST } from '../../../shared/voice/conversation-parts.ts';
import type { rpc } from '../../lib/rpc.ts';
import { UNLINKED_PHONE, connectionFailure, errorText } from '../../lib/rpc-error.ts';
import { beforeLeaving } from '../../meeting/recording-end.ts';
import { callLinkLost } from './call-link.ts';
import { startLeft } from './start-turn.ts';
import { leaving } from './stay.ts';

/** Runs `gone` once the link to the PC, up before, was down for DROP_GRACE_MS without a break; returns the end of the watch. */
export function watchLostPc(gone: () => void): () => void {
  let up = false;
  return effect(() => {
    if (!callLinkLost.value) { up = true; return undefined; }
    if (!up) return undefined;
    const timer = setTimeout(gone, DROP_GRACE_MS);
    return () => clearTimeout(timer);
  });
}

/**
 * Tells the PC that this device left the call; one that the connection lost is said again, once, when the link is back.
 * `dropped`: nobody hung up, this device's start failed or its link stayed away – a hang-up would end a call of two people for the other one.
 */
export async function leaveCall(call: typeof rpc.call, callId: string, dropped = false): Promise<unknown> {
  const over = { ...leaving(callId), ...(dropped ? { dropped: true as const } : {}) }; // said again it means this stay, also when the person is back by then
  const drain = !dropped && beforeLeaving(callId);
  if (drain) await drain;
  try { return await call('calls.end', over); } catch (error) {
    if (connectionFailure(error)) onceLinked(error, () => { void call('calls.end', over).catch(() => undefined); });
    throw error;
  }
}

/** realtimeClose hangs up too. Take this recording at the tap, never a later one if realtimeOpen answers after a redial. */
export function realtimeCloser(call: typeof rpc.call, callId?: string): (sessionId: string) => void {
  const drain = callId && beforeLeaving(callId);
  return (sessionId) => {
    const close = () => { void call('calls.realtimeClose', { sessionId }).catch(() => undefined); };
    if (drain) void drain.then(close, close);
    else close();
  };
}

/**
 * Why the call that left the PC's list is over here: CALL_LOST when its row still has no end – the PC that held it is gone
 * (runtime/calls/ring.ts goesOn) – or when the connection lost the question, and this device leaves it, so that its next call
 * is a new one; CALL_LOST too when that PC, still there, ended it because this device's connection stayed away (CallRecord.lost).
 * Undefined when somebody ended it, or when the PC cannot tell (one on an older Autark refuses the question).
 */
export async function whyGone(call: typeof rpc.call, callId: string): Promise<string | undefined> {
  const recent = await call('calls.recent', { limit: 100 }).catch((error) => (connectionFailure(error) ? undefined : { calls: [] }));
  const row = recent?.calls.find((one) => one.callId === callId);
  if (recent && row?.state !== 'running') return row?.lost ? CALL_LOST : undefined;
  void leaveCall(call, callId, true).catch(() => undefined);
  return CALL_LOST;
}

/**
 * 8.1.22: another device holds the call by now, so a voice that did not connect here leaves it there. False when this phone holds
 * it on another PC, and when the PC does not list the call or gives no answer this page can read: nothing is given up on a guess.
 */
export async function heldElsewhere(call: typeof rpc.call, callId: string, holder: string): Promise<boolean> {
  const now = await call('calls.live').then(({ calls }) => calls.find((one) => one.callId === callId && one.state === 'running')?.holder).catch(() => undefined);
  const leg = (who: string) => ({ participant: who.slice(who.indexOf('/') + 1) });
  return now !== undefined && now !== holder && !samePhone(leg(now), leg(holder));
}

/** What a start says that the link went away under and did not come back in time. */
export const START_LOST = 'The connection dropped, so the call did not start here. Please try again.';
/** A given-up start's error as the person reads it: the toast layer keeps quiet about the connection's own errors (rpc-error.ts). */
export const startError = (error: unknown): unknown => (connectionFailure(error) ? new Error(START_LOST) : error);
/** What the person reads when the chat's voice conversation did not start; `goesOn`: a call whose live voice ended was to go on in it, so that call is over here (7.1.19), whatever kept it from starting (7.1.30). */
export const notStarted = (error: unknown, goesOn: boolean): { error: unknown; title: string; stays: boolean } => (goesOn
  ? { error: error instanceof Error && error.message === START_LOST ? new Error(CALL_LOST) : error, title: 'Call ended', stays: true }
  : { error, title: 'Conversation could not start', stays: false });

/** How often what a line needs sent goes out again: a line that brings the PC down must not do it for ever. */
const REPEATS = 2;

/**
 * Sends what a line of the call needs sent; when the link broke under it, again as soon as the link is back (the PC takes a
 * message's clientId once, and a start asked twice finds the call the first one opened), REPEATS times at most. Not once `over`
 * says its call ended meanwhile: a late line would bring this device back into it. `left`: how many ms it may still wait for the
 * link; with none left it is not sent again, the link back or not.
 */
export async function throughBreak<T>(send: () => Promise<T>, over: () => boolean, left?: () => number): Promise<T> {
  for (let repeats = REPEATS; ; repeats--) {
    try { return await send(); } catch (error) {
      if (!connectionFailure(error) || repeats <= 0) throw error;
      const longest = left?.();
      if (longest === 0 || !await linkedAgain(error, longest) || over()) throw error;
    }
  }
}

/** throughBreak for what a start asks: while that start has time (start-turn.ts startLeft). */
export const startThroughBreak = <T>(send: () => Promise<T>, over: () => boolean): Promise<T> => throughBreak(send, over, startLeft);

/** Whether the link that broke with `error` came back, within `longest` ms (without: whenever it does). */
export function linkedAgain(error: unknown, longest?: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = longest === undefined ? undefined : setTimeout(() => { stop(); resolve(false); }, longest);
    const stop = onceLinked(error, () => { clearTimeout(timer); resolve(true); });
  });
}

/**
 * Runs `then` as soon as the link that broke with `error` is up: what it sends at once goes ahead of what the person asked for
 * meanwhile (rpc.ts onOpen sends that after it). The phone app says that it has no channel before the page hears that its link
 * is down: a link that still counts as up is then waited for to go and come back, DROP_GRACE_MS at most. Returns the end of the wait.
 */
function onceLinked(error: unknown, then: () => void): () => void {
  let ahead = !callLinkLost.peek() && errorText(error) === UNLINKED_PHONE;
  if (!ahead && !callLinkLost.peek()) { then(); return () => undefined; }
  const run = () => { clearTimeout(timer); off(); untracked(then); };
  const timer = ahead ? setTimeout(run, DROP_GRACE_MS) : undefined;
  const off: () => void = effect(() => {
    if (!callLinkLost.value) { if (!ahead) run(); return; }
    if (ahead) clearTimeout(timer);
    ahead = false;
  });
  return () => { clearTimeout(timer); off(); };
}
