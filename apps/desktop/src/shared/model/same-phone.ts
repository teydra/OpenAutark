// 7.1.7: which legs of a call are one phone. A phone has a channel to every PC of the company and its page sits on one of
// them; when that channel breaks for a moment the page goes on at another PC. One call then names the phone by the PC it
// began on, by the PC it speaks on now, or by both – it is still one phone. A PC's own window and its Audio Port have the
// same key on every PC: those are never one device.
// Owns: that question. Never: what follows from it (runtime/calls/leave-rule.ts, shared/voice/conversation-parts.ts).

import { AUDIO_PORT_LEG, isNobodysLeg, type CallJoin } from './call.ts';

type Leg = Pick<CallJoin, 'participant'>;
const ON_EVERY_PC: readonly string[] = ['device:pc', `device:${AUDIO_PORT_LEG}`];

/** Both legs are the same phone (or paired browser), whichever PC each one is on. */
export const samePhone = (one: Leg, other: Leg): boolean =>
  one.participant === other.participant && one.participant.startsWith('device:') && !ON_EVERY_PC.includes(one.participant) && !isNobodysLeg(one);
