// Which way the call's shared voice runs while it looks at a video. ChatGPT's plan takes a video line and sees nothing in it; the
// public API sees, and bills by the minute. So with the person's explicit video choice (settings voice.apiVideo, engine-choice.ts)
// a call talks on the plan and opens the API only while the voice looks at a shared screen or camera (CallLiveState.voiceFocus).
// Without that choice, or without a plan voice, nothing here ever changes a voice.
//   – the look begins → the leg offers again (VOICE_RENEW) and the API's session takes the voice's place (voice-again.ts); it opens
//     on the call's text of now, so the conversation so far is in it. The tells of that moment wait for its first picture.
//   – the look ends → the same way back, in a pause.
//   – the API refuses, takes no video, goes or may not bill any more → the plan speaks on or comes back, and says that it cannot
//     see right now. That look is not tried again; the next one is.
// The old voice speaks until the new one opened; a change that fails leaves it as it was.
// Owns: when the voice changes its way, and what is told around it. Never: who may bill (engine-choice.ts), what it looks at
// (live/voice-focus.ts), or opening a session (voice-again.ts).

import { SHARED_VOICE, VOICE_RENEW, type CallLiveHub, type CallLiveState, type VoiceEngineId } from '../../../shared/model/call-live.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { AUDIO_PORT_LEG } from '../../../shared/model/call.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { quiet } from '../call-row.ts';
import type { EngineCandidate } from './engine-choice.ts';
import { offersVideo, takesVideo } from './video-line.ts';
import type { VoiceAgain } from './voice-again.ts';
import type { Held } from './voice-held.ts';
import { stillAsked, unwatch } from './voice-renew.ts';
import { standingConfig } from './voice-setup.ts';

/** The leg is asked for its offer again after this long – one that was just renewing took no notice – and this often. */
export const ASK_MS = 2_500;
export const ASKS = 4;
/** The new session's first picture is waited for this long before it hears what the look is for. */
export const SIGHT_MS = 3_000;
/** The way back after a look waits this long at most for a pause in the talk. */
export const CALM_MS = 10_000;
const PAUSE_MS = 1_200;
const LISTEN_MS = 500;
/** Tries to reach the plan again once the API's session is gone or may not go on; then the voice ends as any lost one. */
export const HOME_TRIES = 3;
const AGAIN_MS = 1_000;

export const CANT_SEE = 'The live video is not available right now, so I can\'t see the shared picture. I say that in one short sentence and we go on talking. I describe nothing from it.';

/** An API that takes no more money may only say so, and stay open. */
const SPENT = /insufficient_quota|billing|credit|quota/i;

/** A change under way: where to, for which look (none: back to the plan), since when, and how often the leg was asked. */
interface Change { candidate: EngineCandidate; look?: string; from: number; asks: number; timer?: unknown; opening?: true }

/** Where a voice stands between the plan and the API (Held.route). */
export interface Route {
  /** The look of now (voiceFocus.revision). */
  look?: string;
  /** The plan voice it left for a look. */
  home?: EngineCandidate;
  next?: Change;
  /** The look the API did not carry: not tried again. */
  spent?: string;
  /** Why the API's session cannot go on, and whether the person can act on that. */
  dead?: { reason: string; act: boolean };
  /** Ways back that failed. */
  fails: number;
  /** No way back was left: the voice ends. */
  over?: true;
  /** The leg was asked for an offer nobody needs any more. */
  stale?: true;
  /** Tells wait here while the voice changes and until it has its first picture. */
  holds?: true;
  tells: string[];
  wait?: unknown;
  /** What the person said to the old session meanwhile and nobody answered. */
  said: string;
}

export interface RouteDeps {
  services(): RuntimeServices;
  hub?: () => CallLiveHub | undefined;
  timers: Timers;
  again: VoiceAgain;
  voice(callId: string): Held | undefined;
  candidates(): EngineCandidate[];
  /** The call's paid time is used up (call-limits.ts). */
  paidOver(callId: string): boolean;
  control(held: Held, event: unknown): void;
  guard(held: Held, candidate: EngineCandidate): void;
  drop(held: Held, reason: string, act: boolean): void;
}

export class VoiceRoute {
  private readonly deps: RouteDeps;

  constructor(deps: RouteDeps) { this.deps = deps; }

  private get now(): number { return this.deps.services().clock.now(); }

  /** The call's shared voice stands on a device of the person: its looks are followed from now on. */
  watch(held: Held): void {
    if (!changes(held)) return;
    const hub = this.deps.hub?.();
    const off = hub?.onChange?.((state) => { if (state.callId === held.callId) this.follow(held, state); });
    held.off.push(() => { off?.(); this.deps.timers.clear(held.route?.next?.timer); this.deps.timers.clear(held.route?.wait); });
    const state = hub?.state?.(held.callId);
    if (state) this.follow(held, state); // a new leg in the middle of a look
  }

  private follow(held: Held, state: CallLiveState): void {
    const { tile, revision } = state.voiceFocus ?? {};
    if (!tile && !held.route) return;
    const route = (held.route ??= fresh());
    route.look = tile ? revision : undefined;
    if (state.voiceVideo && !route.next) this.release(held);
    this.settle(held);
  }

  /** The way the voice should run now, when no change is under way or the one that waits has lost its reason. */
  private settle(held: Held): void {
    const route = held.route;
    if (!route || held.closed || held.leaving) return;
    const wanted = route.look !== route.spent ? route.look : undefined;
    if (route.next) {
      if (route.next.opening || route.dead || !!route.next.look === !!wanted) return;
      this.deps.timers.clear(route.next.timer);
      if (route.next.asks) route.stale = true;
      route.next = undefined;
      this.release(held);
    }
    const sees = held.candidate?.apiVideo === true;
    if (wanted && !sees && held.engine === 'codex-live') {
      const eye = this.deps.candidates().find((one) => one.apiVideo && one.offer.available);
      if (!eye) return; // no choice for paid video, or the cost lock: the plan's voice, as ever
      if (this.deps.paidOver(held.callId)) { route.spent = wanted; this.release(held, CANT_SEE); return; }
      this.change(held, eye, wanted);
    } else if (!route.look && sees && route.home) this.change(held, this.plan() ?? route.home);
  }

  private plan(): EngineCandidate | undefined { return this.deps.candidates().find((one) => one.offer.id === 'codex-live' && one.offer.available); }

  private change(held: Held, candidate: EngineCandidate, look?: string, after = 0): void {
    const next: Change = { candidate, look, from: this.now, asks: 0 };
    held.route!.next = next;
    if (after) next.timer = this.deps.timers.set(() => { next.from = this.now; this.ask(held, next); }, after);
    else this.ask(held, next);
  }

  /** The leg makes its offer (media-leg.ts renew); the way back waits for a pause while the API's session still carries the talk. */
  private ask(held: Held, next: Change): void {
    const route = held.route!;
    if (route.next !== next || next.opening || held.closed || held.leaving) return;
    if (!next.look && !route.dead && !next.asks && this.now - next.from < CALM_MS && !this.pause(held)) {
      next.timer = this.deps.timers.set(() => this.ask(held, next), LISTEN_MS);
      return;
    }
    if (next.asks >= ASKS) { route.stale = true; this.failed(held, next, 'the device made no offer'); return; }
    if (!next.asks) { next.from = this.now; route.said = ''; route.stale = undefined; route.holds = true; this.deps.timers.clear(route.wait); }
    next.asks++;
    next.timer = this.deps.timers.set(() => this.ask(held, next), ASK_MS);
    this.deps.control(held, { type: VOICE_RENEW });
  }

  private pause(held: Held): boolean {
    return this.now - (held.heardAt ?? 0) >= PAUSE_MS && !held.talk?.on && !(held.speaking && !held.speaking.over);
  }

  /** The leg's new offer (calls.voiceOffer {renew}): for a change that waits, else for a mute voice. */
  async renew(callId: string, legKey: string, offer: string): Promise<{ sdp: string; engine: VoiceEngineId }> {
    const { again, hub, services, timers } = this.deps;
    const held = this.deps.voice(callId);
    const route = held?.leg === legKey ? held.route : undefined;
    const next = route?.next;
    if (route?.stale && !next?.asks) {
      route.stale = undefined;
      if (held!.muteTimer === undefined) throw new WorkforceError('conflict', 'The voice stays as it is.'); // the look ended before the offer came: the leg keeps its connection
    }
    if (!held?.config || !next?.asks || next.opening) return again.renew(callId, legKey, offer);
    timers.clear(next.timer);
    next.opening = true;
    const from = held.candidate;
    const { config: before, rules, sections } = held;
    try {
      if (next.look && !offersVideo(offer)) throw new WorkforceError('unavailable', 'This device sends no video.');
      const config = standingConfig(services(), hub?.(), held, next.candidate, { ...before, engine: next.candidate.offer.id, model: next.candidate.model });
      if (config.instructions !== before.instructions) held.rules = undefined; // the call's text of now is in it, an earlier one would undo it
      const answer = await again.renew(callId, legKey, offer, { candidate: next.candidate, config, fits: (sdp) => !next.look || takesVideo(sdp) });
      this.stands(held, next, from);
      return answer;
    } catch (error) {
      held.rules ??= rules;
      held.sections = sections;
      this.failed(held, next, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  private stands(held: Held, next: Change, from: EngineCandidate | undefined): void {
    const route = held.route!;
    const blind = route.dead !== undefined && route.look !== undefined;
    Object.assign(route, { next: undefined, dead: undefined, fails: 0, home: next.look ? from : undefined });
    quiet(() => this.deps.services().log.info('call voice changed its way', { callId: held.callId, engine: held.engine, model: held.model, look: !!next.look, asks: next.asks, ms: this.now - next.from }), undefined);
    this.deps.guard(held, held.candidate!);
    if (next.look && route.look) route.wait = this.deps.timers.set(() => this.release(held), SIGHT_MS);
    else this.release(held, blind ? CANT_SEE : undefined);
    this.settle(held); // the look may have ended or begun meanwhile
  }

  private failed(held: Held, next: Change, why: string): void {
    const route = held.route;
    if (!route || route.next !== next) return;
    this.deps.timers.clear(next.timer);
    route.next = undefined;
    if (held.closed || held.leaving) return;
    quiet(() => this.deps.services().log.warn('call voice did not change its way', { callId: held.callId, to: next.candidate.offer.id, look: !!next.look, why }), undefined);
    if (!route.dead) route.said = ''; // the voice that heard it goes on
    if (next.look) {
      const same = next.look === route.look;
      const mute = held.muteTimer !== undefined; // before the tell below, which arms the same watch
      if (same) route.spent = next.look;
      this.release(held, same ? CANT_SEE : undefined);
      if (mute) this.deps.control(held, { type: VOICE_RENEW }); // it was mute besides, and its own renewal was this offer
      this.settle(held);
      return;
    }
    route.fails++;
    if (route.dead) {
      if (route.fails < HOME_TRIES) { this.change(held, this.plan() ?? next.candidate, undefined, AGAIN_MS); return; }
      route.over = true;
      this.deps.drop(held, route.dead.reason, route.dead.act);
      return;
    }
    this.release(held); // the API's voice talks on meanwhile
    if (!route.look) this.change(held, this.plan() ?? next.candidate, undefined, ASK_MS * ASKS * Math.min(route.fails, 6));
  }

  /** The API's session is gone or may not go on: the voice goes back to the plan instead of ending. False: there is no way back. */
  back(held: Held, reason: string, act = false): boolean {
    if (!held.candidate?.apiVideo || !changes(held) || held.closed || held.leaving || held.route?.over) return false;
    const home = this.plan() ?? held.route?.home;
    if (!home) return false;
    const route = (held.route ??= fresh());
    if (route.dead) return true; // on its way
    quiet(() => this.deps.services().log.warn('call voice leaves the API', { callId: held.callId, why: reason }), undefined);
    route.dead = { reason, act };
    route.spent = route.look;
    unwatch(held, this.deps.timers);
    if (route.next?.opening) return true;
    this.deps.timers.clear(route.next?.timer);
    route.fails = 0;
    this.change(held, home);
    return true;
  }

  /** Every event of the voice, after the watchdog took it (voice-calls.ts events). */
  event(held: Held, name: string, text: string): void {
    const route = held.route;
    if (!route) return;
    if (name === 'error' && SPENT.test(text)) this.back(held, text);
    else if (!route.next?.asks) return;
    else if (name === 'heard') { if (!held.unanswered) route.said = `${route.said} ${text}`.trim(); } // what the watchdog keeps goes over with the swap
    else if (name === 'said' || name === 'delegated') route.said = '';
  }

  /** What waited is told now, in one piece: the voice answers once. */
  private release(held: Held, last?: string): void {
    const route = held.route!;
    this.deps.timers.clear(route.wait);
    route.wait = undefined;
    route.holds = undefined;
    const tells = [...route.tells.splice(0), ...(route.said ? [stillAsked(route.said)] : []), ...(last ? [last] : [])];
    route.said = '';
    if (tells.length) quiet(() => held.session?.tell(tells.join('\n')), undefined);
  }
}

const fresh = (): Route => ({ fails: 0, tells: [], said: '' });

/** Only the person's own call on a device changes its way: a mouth is a plan voice, and the Audio Port's leg sends no video. */
const changes = (held: Held): boolean => held.key === SHARED_VOICE && !held.own && !held.seat && held.leg !== AUDIO_PORT_LEG && held.source === 'person-mic';
