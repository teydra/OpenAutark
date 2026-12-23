// How a call's voice goes once the call ended: its last words come in (last-words.ts), then its silent last turn when one is due
// (last-turn.ts), then its session closes. Meanwhile the voice is `leaving`: it counts for no login, nothing renews it, no
// limit speaks, and its end is no news to the person. A device's leg hears LAST_TURN, so it lets the microphone and the
// loudspeaker go at once and keeps only the silent connection. A new call ends every last turn still running; a voice that
// still waits for its last words gets them, and then no last turn. The lines of that call reach the agents all the same.
// Owns: which voice gets a last turn and when a leaving one is gone. Never: the sessions (voice-calls.ts), the turn's clock
// and words (last-turn.ts), the call's row.

import { LAST_TURN, LAST_WORDS_MS, SHARED_VOICE, type LastTurnControl } from '../../../shared/model/call-live.ts';
import type { Timers } from '../../flow/timers.ts';
import { LAST_TURN_ASK, LAST_TURN_MAX_MS, lastTurnDue } from './last-turn.ts';
import { afterLastWords, DRAIN_MAX_MS } from './last-words.ts';
import type { Held } from './voice-held.ts';
import { unwatch } from './voice-renew.ts';

/** What the parting needs of the voices (voice-calls.ts). */
export interface PartingDeps {
  /** Every voice of a call; of all calls without an id. */
  voices(callId?: string): Held[];
  /** A call's voices close now. */
  end(callId: string): void;
  /** One voice closes alone. */
  endVoice(held: Held): void;
  control(held: Held, event: LastTurnControl): void;
  now(): number;
  timers: Timers;
  log(message: string, details: Record<string, unknown>): void;
}

export class Parting {
  private readonly deps: PartingDeps;
  private readonly waiting = new Map<Held, Set<() => void>>();

  constructor(deps: PartingDeps) { this.deps = deps; }

  /** The call ended (`here`: on this PC, not taken by another). A call of mouths only, and a session without drain, ends at once. */
  over(callId: string, here: boolean): void {
    const d = this.deps;
    const held = d.voices(callId).find((one) => one.key === SHARED_VOICE);
    if (held) { held.leaving = true; unwatch(held, d.timers); }
    const raw = held?.closed ? undefined : held?.raw;
    const kept = held && raw?.drain && here ? held : undefined;
    const may = kept?.byAgent ? undefined : kept;
    if (may) may.lastTurn = { handed: 0 };
    if (kept) {
      for (const one of d.voices(callId)) if (one !== kept) d.endVoice(one); // an agent's own mouth is deaf: nothing to wait for
      d.control(kept, { type: LAST_TURN, ms: may ? LAST_WORDS_MS + LAST_TURN_MAX_MS : LAST_WORDS_MS }); // the device lets go now, whoever ended the call
    }
    afterLastWords(raw, d.timers, () => { if (d.voices(callId).find((one) => one.key === SHARED_VOICE) === held) d.end(callId); }, may && (() => {
      const heardAgoMs = may.heardAt === undefined ? undefined : d.now() - may.heardAt;
      if (may.lastTurn?.none || !lastTurnDue({ here, byAgent: may.byAgent === true, heardAgoMs })) return undefined;
      if (may.lastTurn) may.lastTurn.at = d.now();
      return LAST_TURN_ASK;
    }));
  }

  /** An agent of ours ends this call itself: no last turn, and one that runs is over. Said before the call's end. */
  leaves(callId: string): void {
    const held = this.deps.voices(callId).find((one) => one.key === SHARED_VOICE);
    if (!held) return;
    held.byAgent = true; // its last words still come in
    if (held.lastTurn?.at !== undefined) this.deps.end(callId);
  }

  /** Another call wants a voice now: the last turns still running give it their place, and none begins. A voice not asked yet still gets its last words. */
  makeRoom(callId: string): void {
    for (const one of this.deps.voices()) {
      if (!one.leaving || one.callId === callId) continue;
      if (one.lastTurn?.at !== undefined) this.deps.end(one.callId);
      else if (one.lastTurn) one.lastTurn.none = true;
    }
  }

  /** Resolves once the voice that leaves this call is gone, at the latest after DRAIN_MAX_MS; its leg goes then. A call that goes on has none to wait for. */
  settled(callId: string): Promise<void> {
    const held = this.deps.voices(callId).find((one) => one.leaving);
    if (!held) return Promise.resolve();
    return new Promise((resolve) => {
      const waits = this.waiting.get(held) ?? new Set();
      this.waiting.set(held, waits);
      const done = () => { this.deps.timers.clear(timer); waits.delete(done); if (!waits.size) this.waiting.delete(held); resolve(); };
      const timer = this.deps.timers.set(done, DRAIN_MAX_MS);
      waits.add(done);
    });
  }

  /** A voice closed (voice-calls.ts endVoice): its leg may go, and the log says what the last turn did. */
  gone(held: Held): void {
    const turn = held.lastTurn;
    if (turn || (held.leaving && held.byAgent)) this.deps.control(held, { type: LAST_TURN, ms: 0 });
    if (turn) {
      this.deps.log('call voice last turn', { callId: held.callId, due: turn.at !== undefined, handed: turn.handed, ms: turn.at === undefined ? 0 : this.deps.now() - turn.at });
    }
    for (const done of [...(this.waiting.get(held) ?? [])]) done();
  }
}
