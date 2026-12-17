// The agents' voice crosses to the other people in a call: the device that plays the live voice (media-leg.ts, realtime-call.ts)
// mixes what it plays into one more audio stream, whose track people-call.ts sends to the people it hears. The mix is never
// played here and never goes into a microphone path. On the receiving side `peerVoiced` names the chats whose voice arrives
// this way, so this device's own reading voice stays quiet there.
// Owns: this device's one outgoing voice track and the chats voiced from outside. Never: playback, a peer connection or a
// microphone.

import { signal } from '@preact/signals';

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
export function openVoiceOut(conversationId: string, context: AudioContext | null): VoiceOut | null {
  open?.close();
  if (!context) return null;
  let destination: MediaStreamAudioDestinationNode;
  try { destination = context.createMediaStreamDestination(); } catch { return null; }
  const track = destination.stream.getAudioTracks()[0];
  if (!track) return null;
  const mix: VoiceOut = {
    tap: (stream) => {
      try {
        const source = context.createMediaStreamSource(stream);
        const gain = context.createGain();
        source.connect(gain);
        gain.connect(destination);
        return { mute: (on) => { gain.gain.value = on ? 0 : 1; }, off: () => { source.disconnect(); gain.disconnect(); } };
      } catch { return null; }
    },
    into: (node) => { node.connect(destination); },
    close: () => {
      if (open !== mix) return;
      open = null;
      voiceOut.value = null;
      track.stop();
    },
  };
  open = mix;
  voiceOut.value = { conversationId, track };
  return mix;
}
