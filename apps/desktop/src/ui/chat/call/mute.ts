// B-085: Mute of this device's call (the floating call card, CallCard.tsx). One signal; a capture path that honours it
// sends the same length of silence while it is on, so the provider's stream and turn timing go on and the other side
// hears nothing. Realtime voice sends silence of the same length (realtime-call.ts); the voice conversation drops muted
// blocks and a take in progress (composer/conversation-audio.ts). A new call starts unmuted (startRealtime/stopRealtime,
// voice.ts startVoice). 3.4.59: on a computer without a microphone the call is joined listening only (composer/
// pwa-conversation.ts) – Mute stays on, and both the join and a tap on Unmute say why in one line.
// Owns: the muted flag, that listening-only state and the silence a muted block becomes. Never: opens or closes a microphone.

import { signal } from '@preact/signals';
import { realtimeChat } from '../../lib/shell-state.ts';
import { NOTICE_ONLY_MS, pushToast } from '../../lib/toasts.ts';

/** This device's call microphone is muted. */
export const callMuted = signal(false);

export function setCallMuted(on: boolean): void {
  if (!on && listenOnly) { sayListenOnly(); return; }
  callMuted.value = on;
}

export const LISTEN_ONLY_LINE = "No microphone found – you're listening only.";
let listenOnly = false;
const sayListenOnly = () => pushToast({ title: LISTEN_ONLY_LINE, tone: 'info' }, NOTICE_ONLY_MS);

/** This device's call has no microphone to open (`on`), or that call is over. */
export function setListenOnly(on: boolean): void {
  if (on && listenOnly) return; // final teardown also clears a manual mute while the join was pending
  listenOnly = on;
  if (on || !realtimeChat.peek()) callMuted.value = on;
  if (on) sayListenOnly();
}

/** What a capture sends for `samples`: the block itself, or silence of the same length while muted. */
export function heardSamples(samples: Float32Array, muted = callMuted.peek()): Float32Array {
  return muted ? new Float32Array(samples.length) : samples;
}
