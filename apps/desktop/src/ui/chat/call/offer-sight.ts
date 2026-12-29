// Owns: the two signals needed before attaching a video track, and how a lost line of a looking voice ends. Never: reads transcripts
// or chooses a source.
import { liveStates } from '../../calls/call-live-store.ts';
import type { LegChannel, LegPeer } from './leg-peer.ts';
import type { VoiceSight } from './voice-sight.ts';

/** A voice that only looks over the API can still go back to the plan (runtime voice-route.ts): it has this long to offer again. */
export const LOST_MS = 15_000;

/** The leg's connection is lost. The API's: the runtime hears it and the call goes on over the plan; `end` only if nothing came. */
export function lineLost(callId: string | undefined, call: (method: 'calls.voiceEvents', params: { callId: string; events: Array<Record<string, unknown>> }) => Promise<unknown>, end: () => void): void {
  const voice = callId ? liveStates.peek().find((one) => one.callId === callId)?.voice : undefined;
  if (!callId || voice?.engine !== 'gpt-live' || !voice.apiVideo) { end(); return; }
  void call('calls.voiceEvents', { callId, events: [{ type: 'session.closed', reason: 'The connection was lost' }] }).catch(() => undefined);
  setTimeout(end, LOST_MS);
}

/** Register before setting the answer: session.started may arrive while setRemoteDescription is pending.
 * Audio never waits on the video. An event on a replaced or closed connection cannot restart capture. */
export function offerSight(sight: VoiceSight | undefined, pc: LegPeer, channel: LegChannel, current: () => boolean): (sdp: string) => void {
  const sender = sight?.line(pc);
  if (!sender || !sight) return (answer) => sight?.use(undefined, answer);
  let started = false;
  let answer = '';
  const attach = () => {
    if (!started || !answer) return;
    channel.onmessage = null;
    if (current()) sight.use(sender, answer);
  };
  channel.onmessage = ({ data }) => {
    if (typeof data !== 'string') return;
    try { if (JSON.parse(data)?.type !== 'session.started') return; } catch { return; }
    started = true;
    attach();
  };
  return (sdp) => { answer = sdp; attach(); };
}
