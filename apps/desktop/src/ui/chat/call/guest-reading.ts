// When an agent is read aloud by the device there is no audio track to send. Only guests already listening
// to this call get that utterance, to read locally. Never subscribe to chat messages or replay on connection.
// Owns: the outgoing side channel of GuestCircle. Never: picking lines, admitting guests or playing audio.

import { effect } from '@preact/signals';
import type { PeopleAudioDeps } from './people-audio.ts';
import { peerVoiced, voiceOut } from './voice-out.ts';

interface Call { conversationId: string; callId: string }
interface Listener { call: Call; send(text: string): boolean }
const listening = new Set<Listener>();

/** One per GuestCircle. PeopleAudio opens only for admitted peers and calls open(id, null) on every drop. */
export function guestReadingSide(call: Call): NonNullable<PeopleAudioDeps['side']> {
  const peers = new Map<string, Listener>();
  return {
    open(id, send) {
      const was = peers.get(id);
      if (was) { listening.delete(was); peers.delete(id); }
      if (!send) return;
      const listener = { call, send };
      peers.set(id, listener);
      listening.add(listener);
    },
    message() {}, // a guest cannot speak as an agent
  };
}

/** Every member reading the same row names it alike; no internal ids go onto the guest connection. */
async function tokenFor(callId: string, row: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(['guest-reading', callId, row]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('');
}

/** Begins when device speech actually starts, not when a row first appears or enters the queue. */
export function beginGuestReading({ conversationId, callId, row, text }: Call & { row: string; text: string }): (interrupted: boolean) => void {
  if (!callId || !conversationId || !row || !text.trim() || text.length > 4096) return () => {};
  const here = [...listening].filter(({ call }) => call.callId === callId && call.conversationId === conversationId);
  if (!here.length) return () => {};
  const heard: Listener[] = [];
  let stop: string | undefined;
  let ended = false;
  let cancelled = false;
  const finish = (interrupted: boolean) => {
    if (cancelled) return;
    cancelled = interrupted;
    if (stop && interrupted) for (const peer of heard) if (listening.has(peer)) peer.send(stop);
  };
  const off = effect(() => {
    if (voiceOut.value?.conversationId === conversationId || peerVoiced.value.has(conversationId)) finish(true);
  });
  if (cancelled) { off(); return () => {}; }
  void tokenFor(callId, row).then((token) => {
    if (cancelled) return;
    const start = JSON.stringify({ read: 'start', token, text });
    stop = JSON.stringify({ read: 'stop', token });
    for (const peer of here) if (listening.has(peer) && peer.send(start)) heard.push(peer);
  }).catch(() => undefined).finally(() => { if (ended || !stop) off(); }); // WebCrypto unavailable: the local reading still works
  // A device without a voice can finish synchronously. Still let guests hear it unless interrupted.
  return (interrupted) => {
    if (ended) return;
    ended = true;
    if (interrupted || stop) off();
    finish(interrupted);
  };
}
