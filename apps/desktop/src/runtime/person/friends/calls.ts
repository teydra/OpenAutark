// The steps of a call with a friend (29.12.2026): carried to the friend's devices and from them, nothing more. The sound itself goes
// between the two screens (ui/shell/friends).
// - ring, take, offer and answer are worth nothing after FRIEND_RING_MS: until then they wait for a device, then they are dropped on
//   both sides. An end waits twice as long, so that nothing keeps ringing.
// - An own end takes back what still waits of that call. `taken` without `to` goes to all of the friend's devices but the one that
//   picked up.
// - A step may come twice and is told once. A ring that still stands is told again to a screen that opens late.
// Owns: those rules and which rings stand. Never: sound, who may send a step (said.ts), what a notice says (notice.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { FRIEND_RING_MS, type FriendBody, type FriendCallEnd, type FriendCalled, type FriendCallStep, type FriendRow } from '../../../shared/model/friends.ts';
import type { Timers } from '../../flow/timers.ts';
import type { FriendsAt } from './at.ts';
import { isLineId } from './lines.ts';
import type { Owed } from './owed.ts';
import { hashOf } from './store.ts';

export interface CallOut { id: string; call: string; do: FriendCallStep; sdp?: string; why?: FriendCallEnd; to?: string }
export interface CallsTo {
  /** A step for the screens. */
  called(step: FriendCalled): void;
  /** It rings here. */
  rings(friend: FriendRow): void;
  /** It rings no more. `missed`: nobody here took or declined it. */
  quiet(friend: { id: string; name: string }, missed: boolean): void;
}

const STEPS: readonly unknown[] = ['ring', 'take', 'offer', 'answer', 'end'] satisfies FriendCallStep[];
const ENDS: readonly unknown[] = ['hung', 'declined', 'taken', 'busy', 'blocked'] satisfies FriendCallEnd[];
const SDP_MAX = 60_000;
/** How long a step is known again. */
const REMEMBER = 120_000;
/** Rings at once, of all friends together; one more is not told. */
const MOST_RINGS = 8;

const carriesSound = (step: unknown): boolean => step === 'offer' || step === 'answer';
export const isStep = (value: unknown): value is FriendCallStep => STEPS.includes(value);
export const isEnd = (value: unknown): value is FriendCallEnd => ENDS.includes(value);

export class Calls {
  readonly #at: FriendsAt;
  readonly #owed: Owed;
  readonly #to: CallsTo;
  readonly #timers: Timers;
  readonly #rings = new Map<string, { step: FriendCalled; timer: ReturnType<Timers['set']> }>();
  /** By step from a device, or by call: until when it is remembered. */
  readonly #heard = new Map<string, number>();
  /** By call: the device of theirs that picked up. */
  readonly #took = new Map<string, { device: string; until: number }>();

  constructor(at: FriendsAt, owed: Owed, to: CallsTo, timers: Timers) { this.#at = at; this.#owed = owed; this.#to = to; this.#timers = timers; }

  /** The rings that stand now, for a screen that opened late. */
  rings(): FriendCalled[] { return [...this.#rings.values()].map(({ step }) => step); }

  /** From this person's screen. */
  out({ id, call, do: step, sdp, why, to }: CallOut): void {
    const { post, now } = this.#at;
    const devices = this.#owed.devicesOf(id);
    if (to !== undefined && !devices.includes(to)) throw new WorkforceError('not_found', 'That device is no longer there.');
    const took = step === 'end' && why === 'taken' && to === undefined ? this.#took.get(call)?.device : undefined;
    const body: FriendBody = { w: 'call', call, do: step, ...(sdp !== undefined ? { sdp } : {}), ...(why ? { why } : {}) };
    const own = `call:${call}:`;
    const said = `${own}${step}${sdp !== undefined || why ? `:${hashOf(`${sdp ?? ''}|${why ?? ''}`)}` : ''}`;
    const until = post.seconds() + (FRIEND_RING_MS / 1000) * (step === 'end' ? 2 : 1);
    for (const device of to !== undefined ? [to] : devices) {
      if (device === took) continue;
      if (step === 'end') post.forget(device, (one) => one.startsWith(own));
      if (!post.send(device, said, { kind: 'friend', id: said, at: now(), body }, { until })) throw new WorkforceError('bad_request', 'This call cannot be sent.');
    }
    if (step !== 'take' && step !== 'end') return;
    const ring = this.#rings.get(call)?.step;
    this.#over(call, false);
    // The windows of the other companies here ring too, and they go by steps. The one that answered is with the caller's device.
    if (ring) this.#to.called({ id: ring.id, name: ring.name, device: this.#at.me, call, do: 'end', why: 'taken' });
  }

  /** From a live device of this friend. False: it says nothing that holds. */
  come(friend: FriendRow, device: string, { call, do: step, sdp, why }: Extract<FriendBody, { w: 'call' }>): boolean {
    if (!isLineId(call) || !isStep(step)) return false;
    if (carriesSound(step) ? typeof sdp !== 'string' || !sdp || sdp.length > SDP_MAX : sdp !== undefined) return false;
    if (why !== undefined && (step !== 'end' || !isEnd(why))) return false;
    const now = this.#at.now();
    for (const [key, until] of this.#heard) if (until <= now) this.#heard.delete(key);
    for (const [key, { until }] of this.#took) if (until <= now) this.#took.delete(key);
    const same = `${device}:${call}:${step}:${sdp === undefined ? '' : hashOf(sdp)}`;
    if (this.#heard.has(same)) return true;
    this.#heard.set(same, now + REMEMBER);

    const told: FriendCalled = { id: friend.id, name: friend.name, device, call, do: step, ...(sdp !== undefined ? { sdp } : {}), ...(why ? { why } : {}) };
    if (step === 'ring') {
      if (this.#rings.has(call) || this.#rings.size >= MOST_RINGS) return true;
      this.#rings.set(call, { step: told, timer: this.#timers.set(() => this.#over(call, true), FRIEND_RING_MS) });
      this.#to.rings(friend);
    }
    if (step === 'take' && !this.#took.has(call)) this.#took.set(call, { device, until: now + REMEMBER });
    // Only the one it rings from ends the ring: another friend cannot know the call, but could guess it.
    if (step === 'end' && this.#rings.get(call)?.step.id === friend.id) this.#over(call, why === 'hung' || why === undefined);
    this.#to.called(told);
    return true;
  }

  /** The friend was removed: their rings end here. */
  gone(friend: string): void {
    for (const { step } of [...this.#rings.values()]) {
      if (step.id !== friend) continue;
      this.#over(step.call, false);
      this.#to.called({ id: step.id, name: step.name, device: step.device, call: step.call, do: 'end', why: 'hung' });
    }
  }

  stop(): void { for (const call of [...this.#rings.keys()]) this.#over(call, false); }

  #over(call: string, missed: boolean): void {
    const ring = this.#rings.get(call);
    if (!ring) return;
    this.#rings.delete(call);
    this.#timers.clear(ring.timer);
    this.#to.quiet({ id: ring.step.id, name: ring.step.name }, missed);
  }
}
