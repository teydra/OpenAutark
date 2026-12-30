// The mute watchdog of a voice session (PROBE-A1, 07.12.2026: about 1 in 5 fresh codex-live sessions confirms a tell and
// never starts a turn, retries in the same session do not help, and an open session is billed for its whole open time).
// The session the hub holds (renewable) forwards to the engine's session of now and keeps what a successor must stand on;
// a WebRTC session that took a tell and started no answer MUTE_MS later is mute – voice-again.ts then has its leg offer
// again, and swapIn moves the voice onto the new engine session: the standing rules, quiet, the keyed facts, and the
// tells nobody answered. For a tested model only a tell arms it; nothing is opened ahead of need. While a new offer is asked
// for, the same timer waits for it (RENEW_MS), so no second one is asked.
// A newer model (candidate.last: the tested one behind it) is one no test of ours ever heard. Until its first answer it is on
// trial on every engine, sockets too, and a person's words arm the watch as well as a tell (LATE_MS): opening proves little, for
// one opened on 25.12.2026 and never said a word. The tested one then takes over and gets what was asked.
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
/** A newer model has this long in all to answer, however often it is asked again. Longer than MUTE_MS: people think aloud, and one false alarm costs the new model a day. */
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
    otherPicture: () => now().otherPicture?.(),
    inform: (text, key) => {
      if (key) {
        held.informs.delete(key);
        held.informs.set(key, text);
        if (held.informs.size > INFORMS_KEPT) held.informs.delete(held.informs.keys().next().value!);
      }
      send(key ? key.split(':')[0] : 'note', text, () => now().inform(text, key));
    },
    tell: (text) => {
      if (held.route?.holds) { held.route.tells.push(text); return; } // the voice changes its way: the next session hears it (voice-route.ts)
      send('tell', text, () => now().tell(text));
      told(text);
    },
    redirect: (text) => { held.rules = text; send('instructions', text, () => now().redirect(text)); },
    setQuiet: (quiet) => { held.quiet = quiet; now().setQuiet(quiet); },
    ...(raw.drain ? { drain: (maxMs: number, ask?: LastAsk) => now().drain?.(maxMs, ask) ?? Promise.resolve() } : {}),
    close: () => now().close(),
    feed: (event) => now().feed?.(event),
  };
}

/** What the watch works with. `mute` runs with the generation it was armed in. */
export interface Watch { now: number; timers: Timers; mute(gen: number): void }

/** What the voice was asked and has not answered: the person's finished words and those of now, when the last came, and how long they waited in vain before they spoke again. A tell alone has no words here (Held.pending). */
export interface Unanswered { said: string; now: string; at: number; waited: number; timer?: unknown }

/** Whether the person talks right now, as the engine tells it. `ends`: it tells the end too; without that, their words are the end. */
export interface Talk { on: boolean; ends: boolean }

/** A tell before the voice's first answer: without one MUTE_MS later (a newer model: LATE_MS) it is mute. */
export function watchMute(held: Held, text: string, watch: Watch): void {
  const webrtc = held.raw?.transport === 'webrtc';
  if (held.proven || held.closed || !(webrtc || held.candidate?.last || held.muteTimer !== undefined)) return;
  held.pending.push(text);
  if (held.pending.length > PENDING_TELLS) held.pending.splice(0, held.pending.length - PENDING_TELLS);
  if (onTrial(held)) { // one more tell is no new wait
    held.unanswered ??= { said: '', now: '', at: watch.now, waited: 0 };
    if (held.unanswered.timer === undefined) late(held, watch);
    return;
  }
  if (!webrtc || held.muteTimer !== undefined) return;
  const gen = held.gen;
  held.muteTimer = watch.timers.set(() => { held.muteTimer = undefined; watch.mute(gen); }, MUTE_MS);
}

/** A voice that never answered, where the person is due an answer: not while it is to be quiet, in an outside meeting, or to somebody else on the line. */
const owes = (held: Held): boolean => !held.proven && !held.closed && !held.leaving && !held.seat && personSource(held.source) && !(held.quiet ?? held.config?.quiet);

/** A newer model that owes an answer, while no other watch and no renewal runs. */
const onTrial = (held: Held): boolean => held.candidate?.last !== undefined && held.muteTimer === undefined && owes(held);

/** The person speaks, or ends: what went before without a word of theirs was waiting. */
function asks(held: Held, now: number): Unanswered {
  const one = (held.unanswered ??= { said: '', now: '', at: now, waited: 0 });
  if (!held.talk?.on && now - one.at >= PAUSE_MS) one.waited += now - one.at;
  one.at = now;
  return one;
}

function late(held: Held, watch: Watch): void {
  const one = held.unanswered!;
  watch.timers.clear(one.timer);
  one.timer = undefined;
  if (!onTrial(held)) return;
  const gen = held.gen;
  one.timer = watch.timers.set(() => { one.timer = undefined; if (onTrial(held)) watch.mute(gen); }, held.talk?.on ? SPEECH_MS : Math.max(PAUSE_MS, LATE_MS - one.waited));
}

/** What shows that the voice works. A socket's sound passes through here, so only sound counts: an answer it announces may hold none. A WebRTC voice speaks to the device itself; there a mute one starts no turn (PROBE-A1). */
const proves = (held: Held, name: string): boolean => name === 'answerDelta' || (held.raw?.transport === 'webrtc' && (name === 'answerStarted' || name === 'said'));

/** Every event of the voice: an answer proves it, a hand-over or a tool answers the person's words too, and their words arm the watch of a newer model. */
export function watchEvent(held: Held, name: string, text: string, watch: Watch): void {
  if (!held.proven && proves(held, name)) { held.proven = true; unwatch(held, watch.timers); }
  if (name === 'said' || name === 'answerDone') {
    if (held.proven) { held.pending = []; held.unanswered = undefined; } // not when it begins: a renewal under way still cuts it, and the next model has to give it
  } else if (name === 'delegated' || name === 'toolCall') {
    watch.timers.clear(held.unanswered?.timer);
    held.unanswered = undefined;
    held.handedAt = watch.now;
  } else if (name === 'speechStarted' || name === 'speechEnded') { // a sound alone asks nothing
    if (held.unanswered) asks(held, watch.now);
    held.talk = { on: name === 'speechStarted', ends: name === 'speechEnded' || held.talk?.ends === true };
    if (held.unanswered) late(held, watch);
  } else if ((name === 'heard' || name === 'heardPartial') && /[\p{L}\p{N}]/u.test(text) && (held.unanswered || asksAnew(held, watch.now))) {
    const one = asks(held, watch.now);
    if (held.talk && !held.talk.ends) held.talk.on = false;
    if (name === 'heardPartial') one.now = text; // all of this turn so far
    else { one.said = `${one.said} ${text}`.trim().slice(-WORDS_KEPT); one.now = ''; }
    late(held, watch);
  }
}

/** Words that begin a wait: to a newer model, or to any voice while it is watched or renewed, for the next session has to answer them. Right after a hand-over they are the ones it handed on: OpenAI writes them down later than it acts on them. */
const asksAnew = (held: Held, now: number): boolean => owes(held) && (held.candidate?.last !== undefined || held.muteTimer !== undefined) && !(held.handedAt !== undefined && now - held.handedAt < PAUSE_MS);

/** The person goes, and a newer model left them without an answer as long as a mute one does: the next call must not begin with it. */
export const leftUnanswered = (held: Held, now: number): boolean => onTrial(held) && held.unanswered !== undefined && held.unanswered.waited + (held.talk?.on ? 0 : now - held.unanswered.at) >= MUTE_MS;

export function unwatch(held: Held, timers: Timers): void {
  timers.clear(held.muteTimer);
  held.muteTimer = undefined;
  timers.clear(held.unanswered?.timer);
}

/** For a voice that hears of the person's words instead of the words themselves (tell). */
export const stillAsked = (words: string): string => `The person said to me: "${words.replace(/"/g, "'")}" They got no answer yet. I answer them now, short.`;

/**
 * The voice moves onto `next` (generation `gen`): the old engine session closes, the new one gets the standing rules, quiet,
 * the keyed facts and the person's words that got no answer. Returns the tells nobody answered – the caller tells them again
 * through the voice's session, so the watchdog watches the new one too.
 */
export function swapIn(held: Held, next: LiveVoiceSession, gen: number, timers: Timers): string[] {
  const old = held.raw;
  held.gen = gen;
  held.raw = next;
  held.proven = false; // the old one may have begun to speak after all: that says nothing about this one
  held.talk = undefined;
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
