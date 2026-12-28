// The calls whose voice cannot say who spoke (GPT-Live over WebRTC), each with its turn-speakers.ts: made when the
// voice that hears attaches, told of the microphone's turns by the window that holds it (calls.micTurn), ended with the
// call. The voices are asked about on the ChatGPT plan only (voice/plan-hear.ts); without one the call runs as before.
// A call that ends because this PC was removed from the company asks about its open turns no more.
// Owns: which call has one, and its ways to the chat's rows and to the model. Never: whose turn it is (turn-speakers.ts).

import { whileHere } from '../../devices/removed-here.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import { planVoices } from '../../voice/plan-hear.ts';
import type { CallLive, LiveEntry } from './hub.ts';
import { callNames, labelLine, renameSpeaker } from './speakers.ts';
import { TurnSpeakers, type HeardLine, type TurnSpeakersDeps } from './turn-speakers.ts';

interface Kept { entry: LiveEntry; turns: TurnSpeakers }
const kept = new WeakMap<CallLive, Map<string, Kept>>();
const tests = new WeakMap<CallLive, { ask: TurnSpeakersDeps['ask']; timers: Timers }>();

const webrtc = (entry: LiveEntry) => entry.state.voice?.transport === 'webrtc';

/** The call's turns, made when first needed; undefined where the voice itself labels its lines. `write` stores one line. */
export function micTurns(hub: CallLive, entry: LiveEntry, write: (text: string, line: HeardLine) => string | undefined): TurnSpeakers | undefined {
  if (!webrtc(entry)) return undefined;
  const { callId, conversationId } = entry.state;
  const calls = kept.get(hub) ?? new Map<string, Kept>();
  kept.set(hub, calls);
  const found = calls.get(callId);
  if (found?.entry === entry) return found.turns;
  found?.turns.free();
  const s = hub.services();
  const test = tests.get(hub);
  const here = whileHere(s.db);
  const ask: TurnSpeakersDeps['ask'] = test?.ask ?? ((one, signal) => planVoices(s, one, signal));
  const turns = new TurnSpeakers({
    now: () => hub.nowMs(),
    timers: test?.timers ?? realTimers,
    ask: (one, signal) => (here.aborted ? Promise.resolve('none') : ask(one, AbortSignal.any([signal, here]))),
    write: (text, line) => {
      if (line.speaker) labelLine(s, callId, undefined, line.speaker);
      return write(text, line);
    },
    label: (rowId, speaker, said) => labelLine(s, callId, rowId, speaker, said),
    rename: (placeholder, name) => { renameSpeaker(s, conversationId, callId, placeholder, name); },
    participants: () => callNames(entry.state, hub.person()),
    failed: (error) => { s.log.warn('call turns: failed', { callId, error: String(error) }); },
  });
  calls.set(callId, { entry, turns });
  return turns;
}

/** One turn at the call's microphone, as the window sent it: begun and ended so many ms ago. Returns whether more are of use, and for how long none are. */
export function takeMicTurn(hub: CallLive, callId: string, turn: { began: number; ended: number; whole: boolean; pcm: Uint8Array }): { more: boolean; holdMs?: number } {
  const entry = hub.entry(callId);
  if (!entry || !webrtc(entry)) return { more: false };
  const found = kept.get(hub)?.get(callId);
  if (found?.entry !== entry) return { more: true }; // no voice hears yet
  const now = hub.nowMs();
  found.turns.turn({ at: now - turn.began, end: now - turn.ended, whole: turn.whole, pcm: turn.pcm });
  const { wants, holdMs } = found.turns;
  return { more: wants, ...(wants && holdMs ? { holdMs } : {}) };
}

/** Several voices were heard at this call's microphone, also when none of its voices listens any more. */
export function severalVoices(hub: CallLive, callId: string): boolean {
  return kept.get(hub)?.get(callId)?.turns.several ?? false;
}

/** Ends a call's turns with the call. Returns the off switch, which lets go of all of them. */
export function followMicTurns(hub: CallLive): () => void {
  const off = hub.onChange(({ callId }) => {
    const calls = kept.get(hub);
    const found = calls?.get(callId);
    if (!calls || !found || hub.entry(callId) === found.entry) return;
    calls.delete(callId);
    found.turns.end();
  });
  return () => {
    off();
    for (const { turns } of kept.get(hub)?.values() ?? []) turns.free();
    kept.delete(hub);
  };
}

/** Tests: the model that is asked, and the clock's timers. */
export function useVoicesAsk(hub: CallLive, ask: TurnSpeakersDeps['ask'], timers: Timers): void {
  tests.set(hub, { ask, timers });
}
