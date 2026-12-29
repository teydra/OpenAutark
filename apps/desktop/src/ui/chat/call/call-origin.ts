// What started a call on this device, and what just ended one. 3.1.63: three calls began within eight minutes and no log said
// whether a tap, "Hey Autark" or a link had started them; the last began 1.4 s after the one before had ended, on the button that
// had been End a moment earlier.
// Owns: the origin of a start, told to the PC once for its log, and the short pause after End. Never: starts or ends a call.

import { CALL_FROM } from '../../../shared/model/call-voice-keys.ts';
import type { rpc } from '../../lib/rpc.ts';

/** bubble: the to-do button's Call (phone and PC), spoken: "Hey Autark", page: a button in Autark, answer: a call that ran or rang already. */
export type StartedBy = 'bubble' | 'spoken' | 'page' | 'answer';

/** A start belongs to the request before it for this long: opening the microphone and the line takes seconds. */
const ASKED_MS = 30_000;
/** A tap on Call this soon after End was meant for End: both stand in the same place. The same on the bubble: DotCall.AGAIN_MS. */
export const AGAIN_MS = 2_000;

const asked = new Map<string, { by: StartedBy; at: number }>();
const hungUp = new Map<string, number>();

/** This chat's next start comes from outside the page. */
export function cameFrom(conversationId: string, by: StartedBy): void { asked.set(conversationId, { by, at: Date.now() }); }

/** Tells the PC what started the call that now has a voice here. `joined`: the call it answered or joined. */
export function tellOrigin(call: typeof rpc.call, conversationId: string, joined: string | undefined, callId: string): void {
  const from = asked.get(conversationId);
  asked.delete(conversationId);
  const by: StartedBy = from && Date.now() - from.at < ASKED_MS ? from.by : joined ? 'answer' : 'page';
  void call('calls.voiceEvents', { callId, events: [{ type: CALL_FROM, by }] }).catch(() => undefined); // only a line in a log
}

/** The person ended this chat's call here. */
export function hungUpNow(conversationId: string): void { hungUp.set(conversationId, Date.now()); }

/** They ended it only a moment ago. */
export function justHungUp(conversationId: string): boolean { return Date.now() - (hungUp.get(conversationId) ?? -AGAIN_MS) < AGAIN_MS; }
