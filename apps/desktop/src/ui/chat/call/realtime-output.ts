// The browser's audio devices for realtime voice. The output must start inside the tap on mobile.
// Owns: creating the audio context and freeing an unused one. Never: connects to a provider.

import { REALTIME_RATE } from '../../../shared/model/call.ts';
import { openMicrophone } from '../../lib/microphone.ts';
import { rpc } from '../../lib/rpc.ts';
import type { RealtimeDeps } from './realtime-call.ts';

export const browserDeps: RealtimeDeps = {
  call: rpc.call,
  // Without a loudspeaker behind it: the graph's worklet restarts its output right after it opened, Android may refuse that, and the whole call was deaf (25.12.2026).
  openMicrophone: (onSamples) => openMicrophone(onSamples, { sinkless: true, watched: true, call: true }),
  newOutput: () => new AudioContext({ sampleRate: REALTIME_RATE }),
};

/** The answer audio's output, made and resumed synchronously inside the tap; null where audio cannot play. */
export function prepareRealtimeOutput(): AudioContext | null {
  try {
    const output = browserDeps.newOutput();
    void output.resume?.().catch(() => undefined);
    return output;
  } catch { return null; }
}

/** A prepared output no session took. */
export function discardRealtimeOutput(output: unknown): void {
  if (output && typeof (output as AudioContext).close === 'function') void (output as AudioContext).close().catch(() => undefined);
}
