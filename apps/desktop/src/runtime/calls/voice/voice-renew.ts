// The mute watchdog of a voice session (PROBE-A1, 07.12.2026: about 1 in 5 fresh codex-live sessions confirms a tell and
// never starts a turn, retries in the same session do not help, and an open session is billed for its whole open time).
// The session the hub holds (renewable) forwards to the engine's session of now and keeps what a successor must stand on;
// a WebRTC session that took a tell and started no answer MUTE_MS later is mute – VoiceCalls then asks its leg to offer
// again, and swapIn moves the voice onto the new engine session: the standing rules, quiet, the keyed facts, and the
// tells nobody answered. Only a tell arms it; nothing is opened ahead of need. While a new offer is asked for, the same
// timer waits for it (RENEW_MS), so no second one is asked.
// Owns: the watch, the forwarding and the swap. Never: opening an engine or asking a leg (voice-calls.ts).

import type { LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { Timers } from '../../flow/timers.ts';
import type { LastAsk } from './last-turn.ts';
import type { GuardedSession } from './outside-leg.ts';
import type { Held } from './voice-held.ts';

/** A tell with no answer started this long after it: the session is mute (PROBE-A1: the slowest real answer took 2.4 s). */
export const MUTE_MS = 3_000;
/** Renewals of one voice for muteness; then the voice ends and the log says so (0.2³ – a third mute session is rare). */
export const MUTE_RENEWS = 2;
/** A renewal not done this long after the ask: the leg cannot offer – the voice ends (voice-calls.ts). */
export const RENEW_MS = 10_000;
/** Unanswered tells kept for the renewed session. */
const PENDING_TELLS = 5;
/** Keyed facts kept for it (status lines, the context pack). */
const INFORMS_KEPT = 20;

/** The session the hub, the listeners and the guards hold: it forwards to held.raw and keeps what a renewed one must stand on. */
export function renewable(held: Held, told: (text: string) => void, sent: (what: string, chars: number, error?: unknown) => void): GuardedSession {
  const raw = held.raw!;
  const now = () => held.raw as GuardedSession;
  const send = (what: string, text: string, run: () => void) => {
    try { run(); } catch (error) { sent(what, text.length, error); throw error; }
    sent(what, text.length);
  };
  return {
    get transport() { return now().transport; },
    ...(raw.sendAudio ? { sendAudio: (pcm: Uint8Array) => now().sendAudio?.(pcm) } : {}),
    ...(raw.typed ? { typed: (text: string) => now().typed?.(text) } : {}),
    interrupt: (playedMs) => now().interrupt(playedMs),
    hush: () => now().hush?.(),
    inform: (text, key) => {
      if (key) {
        held.informs.delete(key);
        held.informs.set(key, text);
        if (held.informs.size > INFORMS_KEPT) held.informs.delete(held.informs.keys().next().value!);
      }
      send(key ? key.split(':')[0] : 'note', text, () => now().inform(text, key));
    },
    tell: (text) => { send('tell', text, () => now().tell(text)); told(text); },
    redirect: (text) => { held.rules = text; send('instructions', text, () => now().redirect(text)); },
    setQuiet: (quiet) => { held.quiet = quiet; now().setQuiet(quiet); },
    ...(raw.drain ? { drain: (maxMs: number, ask?: LastAsk) => now().drain?.(maxMs, ask) ?? Promise.resolve() } : {}),
    close: () => now().close(),
    feed: (event) => now().feed?.(event),
  };
}

/** A tell before the voice's first answer: MUTE_MS later without one, `mute` runs with the generation it was told in. */
export function watchMute(held: Held, text: string, timers: Timers, mute: (gen: number) => void): void {
  if (held.proven || held.closed || held.raw?.transport !== 'webrtc') return;
  held.pending.push(text);
  if (held.pending.length > PENDING_TELLS) held.pending.splice(0, held.pending.length - PENDING_TELLS);
  if (held.muteTimer !== undefined) return;
  const gen = held.gen;
  held.muteTimer = timers.set(() => { held.muteTimer = undefined; mute(gen); }, MUTE_MS);
}

/** The voice started an answer: it is not mute. */
export function answered(held: Held, timers: Timers): void {
  if (held.proven) return;
  held.proven = true;
  held.pending = [];
  unwatch(held, timers);
}

export function unwatch(held: Held, timers: Timers): void {
  timers.clear(held.muteTimer);
  held.muteTimer = undefined;
}

/**
 * The voice moves onto `next` (generation `gen`): the old engine session closes, the new one gets the standing rules, quiet
 * and the keyed facts. Returns the tells nobody answered – the caller tells them again through the voice's session, so the
 * watchdog watches the new one too.
 */
export function swapIn(held: Held, next: LiveVoiceSession, gen: number, timers: Timers): string[] {
  const old = held.raw;
  held.gen = gen;
  held.raw = next;
  unwatch(held, timers);
  try { old?.close(); } catch { /* closed */ }
  if (held.rules !== undefined) next.redirect(held.rules);
  if (held.quiet) next.setQuiet(true);
  for (const [key, text] of held.informs) next.inform(text, key);
  return held.pending.splice(0);
}
