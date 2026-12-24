// Which voice has which place in a call (voice-calls.ts): one per key – the call's shared voice (SHARED_VOICE), an agent's own mouth.
// A device's voice that still connects has none yet (7.1.18): it stands beside the call as `opening` until its provider answered,
// so the voice that runs is heard, answers and may end meanwhile, however many start to take the call over and fail.
// Owns: the places and who is on the way to one. Never: a session's opening, its events or its end (voice-calls.ts).

import { SHARED_VOICE } from '../../../shared/model/call-live.ts';
import type { Held } from './voice-held.ts';

export class VoicePlaces {
  /** callId → voice key (SHARED_VOICE or an agent's id) → its session. */
  private readonly placed = new Map<string, Map<string, Held>>();
  private readonly opening = new Set<Held>();

  /** One voice of a call: its shared voice, or an agent's own mouth. */
  voice(callId: string, key: string = SHARED_VOICE): Held | undefined { return this.placed.get(callId)?.get(key); }

  /** Every voice in a place, of one call or of all. */
  voices(callId?: string): Held[] {
    return callId === undefined ? [...this.placed.values()].flatMap((voices) => [...voices.values()]) : [...(this.placed.get(callId)?.values() ?? [])];
  }

  /** The voices still connecting, of one call or of all. */
  onTheWay(callId?: string): Held[] { return [...this.opening].filter((held) => callId === undefined || held.callId === callId); }

  /** The calls with a voice, also with one that only connects. */
  calls(): string[] { return [...new Set([...this.placed.keys(), ...this.onTheWay().map((held) => held.callId)])]; }

  /** The voice counts: it has its place, or connects. One that another voice replaced does not. */
  has(held: Held): boolean { return this.opening.has(held) || this.voice(held.callId, held.key) === held; }

  /** It connects, beside whatever runs. */
  open(held: Held): void { this.opening.add(held); }

  /** It takes its place, from whichever voice had it. */
  put(held: Held): void {
    this.opening.delete(held);
    this.placed.set(held.callId, (this.placed.get(held.callId) ?? new Map<string, Held>()).set(held.key, held));
  }

  /**
   * A device's voice stands: it takes the shared place and the call comes to it (`claim`, which throws when it may not). Refused,
   * the voice that ran has its place back. A live voice that ran gives way (`clear`) only once the call is claimed.
   */
  stand(held: Held, claim: () => void, clear: () => void): void {
    const ran = this.voice(held.callId, held.key);
    if (ran && !ran.own) { claim(); clear(); this.put(held); return; }
    this.put(held); // before the claim: that ends the session that ran, which must no longer be the call's voice then
    try { claim(); } catch (error) { if (ran && !ran.closed) this.put(ran); throw error; }
  }

  remove(held: Held): void {
    this.opening.delete(held);
    const voices = this.placed.get(held.callId);
    if (voices?.get(held.key) !== held) return;
    voices.delete(held.key);
    if (!voices.size) this.placed.delete(held.callId);
  }
}
