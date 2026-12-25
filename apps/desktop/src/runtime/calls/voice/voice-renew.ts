// The mute watchdog of a voice session (PROBE-A1, 07.12.2026: about 1 in 5 fresh codex-live sessions confirms a tell and
// never starts a turn, retries in the same session do not help, and an open session is billed for its whole open time).
// The session the hub holds (renewable) forwards to the engine's session of now and keeps what a successor must stand on;
// a WebRTC session that took a tell and started no answer MUTE_MS later is mute – voice-again.ts then has its leg offer
// again, and swapIn moves the voice onto the new engine session: the standing rules, quiet, the keyed facts, and the
// tells nobody answered. For a tested model only a tell arms it; nothing is opened ahead of need. While a new offer is asked
// for, the same timer waits for it (RENEW_MS), so no second one is asked.
// A newer model (candidate.last: the tested one behind it) is one no test of ours ever heard. Until its first answer it is on
// trial on every engine, sockets too, and a person's words arm the watch as well (LATE_MS): opening proves little, for one
// opened on 25.12.2026 and never said a word. The tested one then takes over and gets those words.
// Owns: the watch, the forwarding and the swap. Never: opening an engine or asking a leg (voice-again.ts).

import { personSource, type LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { Timers } from '../../flow/timers.ts';
import type { LastAsk } from './last-turn.ts';
import type { GuardedSession } from './outside-leg.ts';
import type { Held } from './voice-held.ts';

/** A tell with no answer started this long after it: the session is mute (PROBE-A1: the slowest real answer took 2.4 s). */
export const MUTE_MS = 3_000;
/** Renewals of one voice for muteness; then the voice ends and the log says so (0.2³ – a third mute session is rare). */
export const MUTE_RENEWS = 2;
/** A renewal not done this long after the ask: the leg cannot offer – the voice ends (voice-again.ts). */
export const RENEW_MS = 10_000;
/** A newer model has this long in all to answer a person, however often they ask again. Longer than MUTE_MS: people think aloud, and one false alarm costs the new model a day. */
export const LATE_MS = 6_000;
/** Between two words, a break from here on is waiting for an answer. */
const PAUSE_MS = 2_000;
/** Speech that is heard and has no words yet (an engine that writes them only once a sentence is over): the longest one waited for. */
const SPEECH_MS = 30_000;
/** Of a person's unanswered words, how many characters the next model gets. */
const WORDS_KEPT = 1_500;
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

/** What the watch works with. `mute` runs with the generation it was armed in. */
export interface Watch { now: number; timers: Timers; mute(gen: number): void }

/** What a newer model was asked and has not answered: the person's finished words and those of now, when the last came, and how long they waited in vain before they spoke again. */
export interface Unanswered { said: string; now: string; at: number; waited: number; speaking?: boolean; timer?: unknown }

/** A tell before the voice's first answer: without one MUTE_MS later (a socket's newer model: LATE_MS) it is mute. */
export function watchMute(held: Held, text: string, watch: Watch): void {
  const webrtc = held.raw?.transport === 'webrtc';
  if (held.proven || held.closed || !(webrtc || held.candidate?.last)) return;
  held.pending.push(text);
  if (held.pending.length > PENDING_TELLS) held.pending.splice(0, held.pending.length - PENDING_TELLS);
  if (!webrtc) { asks(held, watch.now); late(held, LATE_MS, watch); return; }
  if (held.muteTimer !== undefined) return;
  const gen = held.gen;
  held.muteTimer = watch.timers.set(() => { held.muteTimer = undefined; watch.mute(gen); }, MUTE_MS);
}

/** A newer model that never answered, where the person is due an answer: not while the voice is to be quiet, in an outside meeting, to somebody else on the line, or while another watch or a renewal runs. */
const onTrial = (held: Held): boolean => held.candidate?.last !== undefined && !held.proven && !held.closed && !held.leaving && !held.seat && personSource(held.source) && !(held.quiet ?? held.config?.quiet) && held.muteTimer === undefined;

function asks(held: Held, now: number): Unanswered {
  const one = (held.unanswered ??= { said: '', now: '', at: now, waited: 0 });
  if (!one.speaking && now - one.at >= PAUSE_MS) one.waited += now - one.at;
  one.at = now;
  one.speaking = false;
  return one;
}

function late(held: Held, ms: number, watch: Watch): void {
  const one = held.unanswered!;
  watch.timers.clear(one.timer);
  one.timer = undefined;
  if (!onTrial(held)) return;
  const gen = held.gen;
  one.timer = watch.timers.set(() => { one.timer = undefined; if (onTrial(held)) watch.mute(gen); }, ms);
}

/** Every event of the voice: an answer proves it, a hand-over or a tool answers the person's words too, and their words arm the watch of a newer model. */
export function watchEvent(held: Held, name: string, text: string, watch: Watch): void {
  if (name === 'answerStarted' || name === 'said') { answered(held, watch.timers); return; }
  if (name === 'delegated' || name === 'toolCall') { watch.timers.clear(held.unanswered?.timer); held.unanswered = undefined; return; }
  const speaks = name === 'speechStarted' && held.unanswered !== undefined; // a sound alone asks nothing
  const words = (name === 'heard' || name === 'heardPartial') && /[\p{L}\p{N}]/u.test(text) && (held.unanswered !== undefined || onTrial(held));
  if (!speaks && !words) return;
  const one = asks(held, watch.now);
  if (speaks) one.speaking = true;
  else if (name === 'heardPartial') one.now = text; // all of this turn so far
  else { one.said = `${one.said} ${text}`.trim().slice(-WORDS_KEPT); one.now = ''; }
  late(held, speaks ? SPEECH_MS : Math.max(PAUSE_MS, LATE_MS - one.waited), watch);
}

/** The person goes, and a newer model left them without an answer as long as a mute one does: the next call must not begin with it. */
export const leftUnanswered = (held: Held, now: number): boolean => onTrial(held) && held.unanswered !== undefined && !held.unanswered.speaking && now - held.unanswered.at >= MUTE_MS;

/** The voice started an answer: it is not mute. */
export function answered(held: Held, timers: Timers): void {
  if (held.proven) return;
  held.proven = true;
  held.pending = [];
  unwatch(held, timers);
  held.unanswered = undefined;
}

export function unwatch(held: Held, timers: Timers): void {
  timers.clear(held.muteTimer);
  held.muteTimer = undefined;
  timers.clear(held.unanswered?.timer);
}

/** For a voice that hears of the person's words instead of the words themselves (tell). */
const stillAsked = (words: string): string => `The person said to me: "${words.replace(/"/g, "'")}" They got no answer yet. I answer them now, short.`;

/**
 * The voice moves onto `next` (generation `gen`): the old engine session closes, the new one gets the standing rules, quiet,
 * the keyed facts and the person's words that got no answer. Returns the tells nobody answered – the caller tells them again
 * through the voice's session, so the watchdog watches the new one too.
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
  const tells = held.pending.splice(0);
  const words = `${held.unanswered?.said ?? ''} ${held.unanswered?.now ?? ''}`.trim().slice(-WORDS_KEPT);
  held.unanswered = undefined;
  if (words && next.asked) next.asked(words); else if (words) tells.push(stillAsked(words));
  return tells;
}
