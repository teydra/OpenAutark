// This person's microphone in a recorded meeting. A call that has its microphone open is listened to along with it, through a copy
// of its track: a second microphone beside the call's is one more device to keep going, and on a phone it can break off while the
// call hears on. Only where the call has none open (nobody else is there yet) one is opened for the recording; it gives way as soon
// as the call has its own, and a microphone chosen during the call is followed. A call that lets its microphone go while the
// recording runs leaves the copy open, so nothing of the person is lost.
// Owns: that one source and its nodes. Never: the call's own tracks (only copies are stopped), who is muted (chat/call/mute.ts).

import { effect } from '@preact/signals';
import { callMicrophone } from '../chat/call/call-sound.ts';
import { callMuted } from '../chat/call/mute.ts';
import { openMicrophone, type MicrophoneOptions, type SampleListener } from '../lib/microphone.ts';

export interface OwnMicrophone { close(): void }

/** Lets this person into `into` (silent while muted) and to `listen` (nothing while muted); throws when no microphone opens. */
export async function openOwnMicrophone(context: AudioContext, into: AudioNode, listen: SampleListener, options: Pick<MicrophoneOptions, 'sampleRate' | 'blockMs'>): Promise<OwnMicrophone> {
  const gain = context.createGain();
  gain.connect(into);
  let now: { from: MediaStream | null; close(): void } | undefined;
  let round = 0;
  let closed = false;

  const take = async (from: MediaStream | null): Promise<void> => {
    const mine = ++round;
    const copies = from?.getAudioTracks().map((track) => track.clone());
    for (const copy of copies ?? []) copy.enabled = true; // a mute is the gain's here: the copy may come from a muted call
    const letGo = () => { for (const copy of copies ?? []) copy.stop(); };
    try {
      const mic = await openMicrophone((samples, rate) => { if (now?.from === from && !callMuted.peek()) listen(samples, rate); }, { ...options, sinkless: true, ...(copies ? { stream: new MediaStream(copies) } : {}) });
      if (closed || mine !== round) { mic.close(); letGo(); return; }
      const node = context.createMediaStreamSource(mic.stream);
      node.connect(gain);
      now?.close();
      now = { from, close: () => { node.disconnect(); mic.close(); letGo(); } };
    } catch (error) { letGo(); throw error; }
  };

  const offMute = effect(() => { gain.gain.value = callMuted.value ? 0 : 1; });
  const close = () => { closed = true; offFollow(); offMute(); now?.close(); now = undefined; gain.disconnect(); };
  let offFollow = (): void => undefined;
  try { await take(callMicrophone.peek()); } catch (error) { close(); throw error; }
  offFollow = effect(() => {
    const from = callMicrophone.value;
    if (from && from === now?.from) round += 1; // back to the one that runs: another still opening is dropped
    else if (from) void take(from).catch(() => undefined); // the one that runs goes on
  });
  return { close };
}
