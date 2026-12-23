// An agent's own picture in a call is a leg of the call's row, beside the people's devices (runtime/calls/pictures.ts opens it).
// Owns: how such a leg is named and found. Never: what a picture shows (call-picture.ts), or who may join (call-log.ts).

import type { CallJoin, CallRecord } from './call.ts';

/** The device key of an agent's own picture in a call, followed by the agent's id (runtime/calls/pictures.ts): what it shows there, sent like anyone's video. */
export const PICTURE_LEG = 'picture-';
/** The agent whose picture a leg is, else undefined. */
export const pictureAgent = (leg: Pick<CallJoin, 'participant'>): string | undefined =>
  (leg.participant.startsWith(`device:${PICTURE_LEG}`) && leg.participant.slice(`device:${PICTURE_LEG}`.length)) || undefined;

/** The agents' pictures in the call now, each one leg. */
export const pictureLegs = (record: Pick<CallRecord, 'joined'>): CallJoin[] => (record.joined ?? []).filter((leg) => pictureAgent(leg) !== undefined);
