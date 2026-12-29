// What stands over a running voice (split out of voice-calls.ts, its size limit): the forgotten call's end (call-limits.ts), the
// chat lines of a call without a hub, and the cost lock of a paid engine. A voice that moves to another engine (voice-route.ts)
// gets these anew: a plan voice has no paid end, an API voice has one.
// Owns: these guards and when they start over. Never: ending a voice itself.

import { SHARED_VOICE, type CallLiveHub } from '../../../shared/model/call-live.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { isPrivatePhoneCall } from '../../../shared/text/chat-names.ts';
import { withinPlan } from '../../accounts/paid-lock.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CallLimits } from './call-limits.ts';
import type { EngineCandidate } from './engine-choice.ts';
import type { Held } from './voice-held.ts';
import { chatLine } from './voice-setup.ts';

export interface GuardDeps {
  services(): RuntimeServices;
  hub?: () => CallLiveHub | undefined;
  limits: CallLimits;
  /** The voice ends while nobody hung up. */
  drop(held: Held, reason: string, act: boolean): void;
  /** The call itself ends. */
  hangUp(held: Held, why: string): void;
  /** The paid voice goes back to the plan instead of ending (voice-route.ts); false: it cannot. */
  back(held: Held, reason: string): boolean;
}

/** The guards of `held` as it runs on `candidate`; those it had before end. */
export function guardVoice(deps: GuardDeps, held: Held, candidate: EngineCandidate): void {
  const s = deps.services();
  const off: Array<() => void> = [];
  if (held.unguard) held.unguard(); else held.off.push(() => held.unguard?.());
  held.unguard = () => { for (const one of off.splice(0)) { try { one(); } catch { /* released */ } } };
  // the call's limits and its chat lines belong to its shared voice; a mouth has only its cost lock
  if (held.key === SHARED_VOICE) {
    const limits = deps.limits.watch(held.callId, {
      paid: candidate.offer.paid === 'api', seat: held.seat, leaves: isPrivatePhoneCall(s.chats.get(held.conversationId)?.settings),
      say: (line) => { try { if (!held.leaving) held.raw?.tell(line); } catch { /* the session went */ } }, // past the mute watchdog: unanswered, the call just ends
      end: (why, limit) => { if (limit !== 'paid' || !deps.back(held, why)) deps.hangUp(held, why); },
    });
    held.heard = () => limits.heard();
    off.push(() => limits.stop());
    if (!deps.hub?.()) {
      const line = (message: Message) => chatLine(s, held, message, held.session);
      off.push(s.bus.on('message.created', line), s.bus.on('message.updated', line));
    }
  }
  if (candidate.offer.paid === 'api' && candidate.account) {
    const account = candidate.account;
    off.push(s.bus.on('settings.updated', () => {
      const locked = !withinPlan(s.settings, [s.accounts.get(account.id) ?? account], s.clock.now()).length;
      // a look is paid for by the person's explicit choice alone: once that is gone, the voice goes back to the plan at once
      if (locked || (held.route?.home && !s.settings.get().voice?.apiVideo)) deps.drop(held, 'Paid use was switched off', true);
    }));
  }
}
