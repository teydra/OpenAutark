// What a call does with a voice that stays mute (voice-renew.ts finds it) or whose sound never arrived (arrival.ts). An agent's own
// mouth closes, never renewed (08.12.2026). The shared voice opens again: a socket right here; a WebRTC voice once its leg offers
// again (a runtime leg through onRenew, a device on VOICE_RENEW → calls.voiceOffer {renew}). Hub, listeners and lines keep the same
// session object. A newer model that never answered goes on with the tested one and is left out for a day (engine-choice.ts afterMute).
// Nothing new in RENEW_MS, or renewals used up: the voice ends with one line.
// Owns: when a voice is given up or opened again, and the opening itself. Never: finding that it is mute, or how a voice ends (voice-calls.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { VOICE_RENEW, type CallLiveHub, type LiveVoiceConfig, type LiveVoiceEngine, type LiveVoiceEvents, type VoiceEngineId } from '../../../shared/model/call-live.ts';
import { AUDIO_PORT_LEG } from '../../../shared/model/call.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { whileHere } from '../../devices/removed-here.ts';
import type { Timers } from '../../flow/timers.ts';
import { quiet } from '../call-row.ts';
import type { RefusedModels } from '../realtime/newest.ts';
import { afterMute, openedAs, type EngineCandidate } from './engine-choice.ts';
import type { EngineLegs } from './voice-engines.ts';
import { addTo, type Held } from './voice-held.ts';
import { MUTE_RENEWS, RENEW_MS, leftUnanswered, swapIn, type Watch } from './voice-renew.ts';
import { voiceState } from './voice-setup.ts';

export interface AgainDeps {
  services(): RuntimeServices;
  hub?: () => CallLiveHub | undefined;
  timers: Timers;
  refused: RefusedModels;
  voice(callId: string, key?: string): Held | undefined;
  engineOf(candidate: EngineCandidate, legs: EngineLegs): LiveVoiceEngine;
  events(held: Held, candidate: EngineCandidate, gen: number): LiveVoiceEvents;
  /** A word to a device's leg (calls.voiceControl). */
  control(held: Held, event: unknown): void;
  /** The voice ends while nobody hung up. */
  drop(held: Held, reason: string): void;
}

/** Another engine for the voice than the one it runs on (voice-route.ts); an answer that does not fit leaves the old one speaking. */
export interface Onto { candidate: EngineCandidate; config: LiveVoiceConfig; fits(answer: string): boolean }

export class VoiceAgain {
  private readonly deps: AgainDeps;
  private readonly renewers = new Map<string, Set<() => void>>();

  constructor(deps: AgainDeps) { this.deps = deps; }

  private get s(): RuntimeServices { return this.deps.services(); }

  /** A runtime leg's renewal (the Audio Port): the call's voice is mute – offer again with connect {renew}. Returns its removal. */
  onRenew(callId: string, listener: () => void): () => void { return addTo(this.renewers, callId, listener); }

  /** The mute watchdog of a voice (voice-renew.ts), as things are now. */
  watching(held: Held): Watch { return { now: this.s.clock.now(), timers: this.deps.timers, mute: (gen) => this.mute(held, gen) }; }

  /** The voice goes now: a newer model that left the person without an answer is no choice for the next call. */
  judge(held: Held): void { if (leftUnanswered(held, this.s.clock.now())) afterMute(held.candidate, this.deps.refused); }

  /** No answer, or none that arrived. `silent`: the model never answered. */
  mute(held: Held, gen: number, silent = true): void {
    if (held.proven || held.closed || held.leaving || held.gen !== gen || this.deps.voice(held.callId, held.key) !== held) return;
    if (held.mouth) { this.deps.drop(held, 'it stayed mute'); return; }
    const log = { callId: held.callId, engine: held.engine, model: held.model, renews: held.renews };
    if (held.renews >= MUTE_RENEWS) { quiet(() => this.s.log.warn('call voice stays mute', log), undefined); this.giveUp(held); return; }
    held.renews++;
    held.muteTimer = this.deps.timers.set(() => this.giveUp(held), RENEW_MS); // now it waits for the new session
    if (silent) held.candidate = afterMute(held.candidate, this.deps.refused);
    quiet(() => this.s.log.info('call voice mute: renewing its session', log), undefined);
    if (held.raw?.transport === 'socket') {
      void this.reopen(held, {}).catch((error: Error) => { quiet(() => this.s.log.warn('call voice not renewed', { ...log, why: error.message }), undefined); if (!held.proven) this.giveUp(held); });
    } else if (held.leg === AUDIO_PORT_LEG) {
      for (const listener of this.renewers.get(held.callId) ?? []) { try { listener(); } catch { /* its own */ } }
    } else this.deps.control(held, { type: VOICE_RENEW });
  }

  /** No working shared voice to be had: the call's voice ends with one line (drop). A runtime leg keeps what it has. */
  private giveUp(held: Held): void {
    held.muteTimer = undefined;
    if (held.leg !== AUDIO_PORT_LEG) this.deps.drop(held, 'it stayed mute');
  }

  /** The leg's new offer: for a mute voice, or for one that goes `onto` another engine. */
  async renew(callId: string, legKey: string, offer: string, onto?: Onto): Promise<{ sdp: string; engine: VoiceEngineId }> {
    const held = this.deps.voice(callId);
    if (!held || held.closed || held.leaving || !held.raw || !held.candidate || !held.config || !held.legs) throw new WorkforceError('not_found', 'No live voice runs in this call.', { details: { callId } });
    if (held.leg !== legKey) throw new WorkforceError('forbidden', 'Another device holds this call\'s audio.');
    return { sdp: await this.reopen(held, { offer }, onto) ?? '', engine: held.engine };
  }

  /** The same engine opens again (or the one it goes `onto`), takes the voice's standing rules, quiet mode, keyed facts and what got no answer, and the old session
   *  closes. The hub keeps its session object; only its model may be another (mute). */
  private async reopen(held: Held, media: { offer?: string }, onto?: Onto): Promise<string | undefined> {
    const gen = held.gen + 1;
    const candidate = onto?.candidate ?? held.candidate!;
    const opened = await this.deps.engineOf(candidate, held.legs!).open(onto?.config ?? held.config!, this.deps.events(held, candidate, gen), { ...media, source: held.source }, whileHere(this.s.db));
    const gone = held.closed || held.leaving || this.deps.voice(held.callId, held.key) !== held;
    const late = media.offer === undefined && held.proven; // the old one speaks after all; a leg that offered is on the new one already
    const unfit = onto !== undefined && !onto.fits(opened.answer ?? '');
    if (gone || late || unfit) { try { opened.session.close(); } catch { /* closed */ } }
    if (gone) throw new WorkforceError('conflict', 'The call ended while its voice opened.');
    if (late) return undefined;
    if (unfit) throw new WorkforceError('unavailable', 'The provider takes no video in this call.');
    if (held.unanswered?.now) this.deps.events(held, candidate, held.gen).heard(held.unanswered.now, held.source); // the turn it broke off becomes the person's line
    if (onto) {
      held.candidate = openedAs(candidate, opened.model);
      Object.assign(held, { engine: candidate.offer.id, model: held.candidate.model, accountId: candidate.account?.id, config: onto.config, renews: 0 });
      quiet(() => this.deps.hub?.()?.setVoiceModel(held.callId, held.model, voiceState(held, held.candidate!)), undefined);
    } else if (candidate.model !== held.model) { held.model = candidate.model; this.deps.hub?.()?.setVoiceModel(held.callId, held.model); }
    for (const text of swapIn(held, opened.session, gen, this.deps.timers)) held.session?.tell(text); // through the session: the watchdog watches the new one too
    return opened.answer;
  }
}
