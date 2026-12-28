// Owns: the two signals needed before attaching a video track. Never: reads transcripts or chooses a source.
import type { LegChannel, LegPeer } from './leg-peer.ts';
import type { VoiceSight } from './voice-sight.ts';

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
