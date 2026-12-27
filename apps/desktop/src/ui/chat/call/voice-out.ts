// The agents' voice crosses to the other people in a call: the device that plays the live voice (media-leg.ts, realtime-call.ts)
// mixes what it plays into one more audio stream, whose track people-call.ts sends to the people it hears. The mix is never
// played here and never goes into a microphone path. On the receiving side `peerVoiced` names the chats whose voice arrives
// this way, so this device's own reading voice stays quiet there.
// A context that does not run feeds the mix nothing, and no packet goes out, while the voice still plays here on its own audio
// element. So the mix keeps its context running (again on every state change, on a tap and when the page shows), and until it
// runs the remote voice itself goes out. `told` hears the context's state at the start and at each change, and that there is
// no mix at all: the caller writes it into the PC's log (calls.voiceSound), where a call nobody heard can be read afterwards.
// Owns: this device's one outgoing voice track and the chats voiced from outside. Never: playback, a peer connection or a
// microphone.

import { signal } from '@preact/signals';
import type { rpc } from '../../lib/rpc.ts';
import type { VoiceSound } from '../../../shared/model/voice-sound.ts';

/** Writes how this device's audio for the other people stands into the PC's log. */
export function soundLog(call: typeof rpc.call, conversationId: string, callId?: string): (state: VoiceSound) => void {
  return (state) => {
    void (async () => call('calls.voiceSound', { conversationId, state, ...(callId ? { callId } : {}) }))().catch(() => undefined); // an older PC has no such line
  };
}

/** The agents' voice this device plays now, as one track, and the chat whose call it is. */
export const voiceOut = signal<{ conversationId: string; track: MediaStreamTrack } | null>(null);

/** The chats whose live voice this device hears from another person's PC (people-call.ts writes it). */
export const peerVoiced = signal<ReadonlySet<string>>(new Set());

/** One remote voice in the mix: a stop mutes it there as it does here. */
export interface VoiceTap { mute(on: boolean): void; off(): void }

export interface VoiceOut {
  /** A remote voice that plays here (a peer connection's stream) also goes out. */
  tap(stream: MediaStream): VoiceTap | null;
  /** A source on the same context (the realtime voice's buffers) also goes out. */
  into(node: AudioNode): void;
  close(): void;
}

let open: VoiceOut | null = null;

/** The mix for the voice of `conversationId`'s call, on `context` (the one that opened before closes); null: not possible here. */
export function openVoiceOut(conversationId: string, context: AudioContext | null, told: (state: VoiceSound) => void = () => undefined): VoiceOut | null {
  open?.close();
  if (!context) { told('no-context'); return null; }
  let destination: MediaStreamAudioDestinationNode;
  try { destination = context.createMediaStreamDestination(); } catch { told('no-mix'); return null; }
  const track = destination.stream.getAudioTracks()[0];
  if (!track) { told('no-mix'); return null; }
  const direct = new Set<MediaStreamTrack>();
  let state: VoiceSound | undefined;
  /** What goes out now: the mix, or a remote voice itself while the context does not run. */
  const route = () => {
    if (open !== mix) return;
    if (context.state !== undefined && context.state !== state) told(state = context.state as VoiceSound);
    const stands = context.state !== undefined && context.state !== 'running';
    const next = (stands ? [...direct].at(-1) : undefined) ?? track;
    if (voiceOut.peek()?.track !== next) voiceOut.value = { conversationId, track: next };
  };
  const wake = () => {
    if (open !== mix) return;
    route();
    if (context.state !== 'running' && context.state !== 'closed') void context.resume?.().then(route, () => undefined);
  };
  const page = typeof document === 'undefined' ? undefined : document;
  const mix: VoiceOut = {
    tap: (stream) => {
      try {
        const source = context.createMediaStreamSource(stream);
        const gain = context.createGain();
        source.connect(gain);
        gain.connect(destination);
        const own = stream.getAudioTracks?.()[0]?.clone(); // a stop mutes the copy, never the voice that plays here
        if (own) direct.add(own);
        wake();
        return {
          mute: (on) => { gain.gain.value = on ? 0 : 1; if (own) own.enabled = !on; },
          off: () => {
            source.disconnect();
            gain.disconnect();
            if (!own) return;
            direct.delete(own);
            route();
            own.stop();
          },
        };
      } catch { return null; }
    },
    into: (node) => { node.connect(destination); },
    close: () => {
      if (open !== mix) return;
      open = null;
      voiceOut.value = null;
      context.removeEventListener?.('statechange', wake);
      page?.removeEventListener('pointerdown', wake);
      page?.removeEventListener('visibilitychange', wake);
      track.stop();
      for (const own of direct) own.stop();
      direct.clear();
    },
  };
  open = mix;
  voiceOut.value = { conversationId, track };
  context.addEventListener?.('statechange', wake);
  page?.addEventListener('pointerdown', wake);
  page?.addEventListener('visibilitychange', wake);
  wake();
  return mix;
}
