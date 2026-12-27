// The policy has already chosen the devices. These are the request the ringing
// PC receives and the result it returns. Never: decides who should ring.
import type { RingAlert, RingDevice } from '../../shared/model/call-live.ts';

export interface RingRequest {
  conversationId: string; agentId: string; why: string; say?: string; agents?: string[];
  /** The devices RingPolicy chose, each with its loudness (absent: every device, with sound). */
  devices?: RingDevice[];
  /** The agent's own wish (the row's ring.alert); each device's loudness is in `devices`. */
  alert?: RingAlert;
  /** chat.call volume (0–100) and vibrate (absent: full ring volume, vibrating). */
  volume?: number;
  vibrate?: boolean;
  colleague?: boolean;
  /** Another CEO's user number: their phones are pushed to, not this PC's CEO's. */
  user?: number;
  /** All phones: phones whose subscription names no device are rung too. */
  everyPhone?: boolean;
}
/** What a ring gave: the call, until when it rings, and how many of the person's PCs and phones it reaches now. */
export interface Rung { callId: string; rowId: string; until: number; online: { pcs: number; phones: number } }
