// Team-Call 21.11.2026: the browser side of people-audio.ts, run from the shell (watchPeopleAudio, once per app start) – for
// every running call this window talks in (calls.live + the window's voice/realtime sessions), whatever view is open, it asks the runtime whom it hears (calls.peers, again whenever the call's devices change), hands the
// event calls.signal in and sends with calls.signal. The peer connection is Chromium's own, with the settings' STUN
// servers (settings.devices.stun; none while the direct way is off – then only the same network or VPN works); the
// microphone is lib/microphone.ts (echo cancellation, noise suppression, auto gain, the desktop's media gate armed), and
// each peer plays in its own audio element. Mute follows mute.ts.
// The first read of the peers is right at the start; refresh() follows every change of the call's devices.
// Meetings v2 (10.12.2026): the same connections carry this window's camera or screen (call-view.ts's one share, only in a
// room or group chat) and the agents' live voice it plays (voice-out.ts); what comes back is for the meeting screen:
// peopleVideo, peopleSpeaking, and tileKey that names a roster member the way both do.
// Owns: that glue and its lifetime, and those two signals. Never: negotiation (people-audio.ts) or who is in the call (the
// runtime).

import { effect, signal, type ReadonlySignal } from '@preact/signals';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { LEG_PERSON, type CallMember, type LiveCall } from '../../../shared/model/call.ts';
import type { CallShareKind } from '../../../shared/model/call-share.ts';
import { DEFAULT_STUN } from '../../../shared/model/relay.ts';
import { joinsDirectly } from '../../calls/calls-list-model.ts';
import { openMicrophone, type Microphone } from '../../lib/microphone.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { conversationMap, settings } from '../../lib/store.ts';
import { callShare } from './call-view.ts';
import { analyserMeter, METER_MS } from './media-leg.ts';
import { callMuted } from './mute.ts';
import { SPEAKER_FLOOR } from './levels.ts';
import { PeopleAudio, type PeerLike } from './people-audio.ts';
import type { Outgoing, PeerMedia } from './people-media.ts';
import { peerVoiced, voiceOut } from './voice-out.ts';

// Who of the people heard is speaking now – the ring on their tile: from the first reading above SPEAKER_FLOOR until
// SPEAKING_HOLD_MS after the last one.
/** A person stays "speaking" this long after their last loud reading: the gaps between words do not flicker. */
export const SPEAKING_HOLD_MS = 200;

interface Heard { personId: string; read: () => number; loudAt?: number }

class Speaking {
  private readonly heard = new Map<string, Heard>();

  /** `key`: one received stream (a person may have two). */
  add(key: string, personId: string, read: () => number): void {
    this.heard.set(key, { personId, read });
  }

  remove(key: string): void { this.heard.delete(key); }

  get size(): number { return this.heard.size; }

  /** The persons speaking at `now`. */
  at(now: number): Set<string> {
    const speaking = new Set<string>();
    for (const one of this.heard.values()) {
      if (one.read() >= SPEAKER_FLOOR) one.loudAt = now;
      if (one.loudAt !== undefined && now - one.loudAt <= SPEAKING_HOLD_MS) speaking.add(one.personId);
    }
    return speaking;
  }
}

/** One person's camera or screen as it arrives here. `personId`: as tileKey names them. */
export interface PersonVideo { callId: string; personId: string; kind: CallShareKind; stream: MediaStream }

const videos = signal<ReadonlyArray<PersonVideo>>([]);
const speaking = signal<ReadonlySet<string>>(new Set());
/** The cameras and screens the other people in this window's calls show now. */
export const peopleVideo: ReadonlySignal<ReadonlyArray<PersonVideo>> = videos;
/** The other people whose received microphone is above speech level now (personId as tileKey names them). */
export const peopleSpeaking: ReadonlySignal<ReadonlySet<string>> = speaking;

/**
 * The key peopleVideo and peopleSpeaking use for a member of calls.live's roster, as this PC reads it: its own person is
 * HUMAN_ID, every other person `leg:<name>` (the ids of the call's live state on the PC that holds it); an agent its id.
 * The roster names this PC's owner by the profile name, "You" without one (runtime/calls/ring.ts).
 */
export function tileKey(member: CallMember, ownName: string = settings.value?.profile.name?.trim() || 'You'): string {
  if (member.kind === 'agent') return member.id ?? member.name;
  return member.name === ownName ? HUMAN_ID : personKey(member.name);
}

const personKey = (name: string): string => `${LEG_PERSON}${name}`;

/** What the page's calls receive, by call and peer: the two signals are made of it. */
export class PeopleSeen {
  private readonly video = new Map<string, PersonVideo>();
  private readonly voiced = new Map<string, string>();
  private readonly speech = new Speaking();
  private timer: ReturnType<typeof setInterval> | undefined;

  /** What the peer `key` of `callId` sends now (null: gone). */
  media(key: string, callId: string, conversationId: string, personId: string, media: PeerMedia | null): void {
    const before = this.video.get(key);
    const video = media?.video;
    if (!video) this.video.delete(key);
    else if (before?.stream !== video.stream || before.kind !== video.kind || before.personId !== personId) this.video.set(key, { callId, personId, kind: video.kind, stream: video.stream });
    if (this.video.get(key) !== before) videos.value = [...this.video.values()];
    if (media?.voiced) this.voiced.set(key, conversationId); else this.voiced.delete(key);
    const chats = new Set(this.voiced.values());
    const now = peerVoiced.peek();
    if (chats.size !== now.size || [...chats].some((chat) => !now.has(chat))) peerVoiced.value = chats;
  }

  /** The peer's microphone is heard through `read` from now (null: no longer). */
  hear(key: string, personId: string, read: (() => number) | null): void {
    if (read) this.speech.add(key, personId, read); else this.speech.remove(key);
    if (this.speech.size) this.timer ??= setInterval(() => this.listen(performance.now()), METER_MS);
    else { clearInterval(this.timer); this.timer = undefined; this.listen(performance.now()); }
  }

  /** Reads the levels at `now` into peopleSpeaking. */
  listen(now: number): void {
    const next = this.speech.at(now);
    const last = speaking.peek();
    if (next.size !== last.size || [...next].some((person) => !last.has(person))) speaking.value = next;
  }
}

const seen = new PeopleSeen();
let ears: AudioContext | null = null;

/** A level reader on a received stream (one context for all of them; none where audio cannot be read). */
function meterOf(stream: MediaStream): (() => number) | null {
  try { ears ??= new AudioContext(); } catch { return null; }
  void ears.resume().catch(() => undefined);
  return analyserMeter(ears, stream);
}

function iceServers(): RTCIceServer[] {
  const devices = settings.peek()?.devices;
  const stun = devices?.rtc === false ? [] : devices?.stun ?? DEFAULT_STUN;
  return stun.length ? [{ urls: [...stun] }] : [];
}

/** VP8 alone (with its retransmission): the SDP stays small enough for a signal. */
const videoCodecs = (): unknown[] => RTCRtpReceiver.getCapabilities?.('video')?.codecs.filter((codec) => /\/(vp8|rtx)$/i.test(codec.mimeType)) ?? [];

/**
 * What of this window's one share goes to the people of `conversationId`'s call: its camera or screen, only when it shows
 * on that call and the chat is a room or a group – the chats with a meeting screen, which shows it. A call in a one-to-one
 * chat has no place for a picture (v2), so its share stays for the agent alone and is not sent to anyone unseen.
 */
export function videoFor(conversationId: string): Outgoing['video'] {
  const share = callShare.value;
  const chat = conversationMap.value.get(conversationId);
  if (share?.conversationId !== conversationId || !chat || !joinsDirectly(chat)) return null;
  const track = share.stream.getVideoTracks()[0];
  return track ? { kind: share.kind, track } : null;
}

/** This window's people audio and video in a call; refresh() reads its peers again, stop() leaves. */
function startPeopleAudio(conversationId: string, callId: string): { refresh(): void; stop(): void } {
  const players = new Map<string, HTMLAudioElement>();
  const names = new Map<string, string>();
  let mic: Microphone | undefined;
  const key = (peerId: string) => `${callId} ${peerId}`;
  const person = (peerId: string) => personKey(names.get(peerId) ?? '');
  const play = (id: string, stream: MediaStream | null) => {
    const player = players.get(id) ?? new Audio();
    players.set(id, player);
    player.autoplay = true;
    if (player.srcObject !== stream) player.srcObject = stream;
    if (stream) void player.play().catch(() => undefined); else players.delete(id);
  };
  const audio = new PeopleAudio({
    peer: () => new RTCPeerConnection({ iceServers: iceServers(), bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
    mic: async () => { mic = await openMicrophone(); return mic.stream; },
    play: (peerId, stream) => {
      play(peerId, stream);
      seen.hear(key(peerId), person(peerId), stream && meterOf(stream));
    },
    media: (peerId, media) => {
      play(`${peerId} voice`, media?.voice ?? null); // the agents' voice, in its own element: never part of this person's level
      seen.media(key(peerId), callId, conversationId, person(peerId), media);
    },
    videoCodecs,
    send: (to, data) => rpc.call('calls.signal', { conversationId, callId, to, data }).then((answer) => answer.sent, () => false),
  });
  const off = rpc.on('calls.signal', (event) => { if (event.callId === callId && event.conversationId === conversationId) audio.receive(event.from, event.data); });
  const unmute = effect(() => audio.setMuted(callMuted.value));
  const unshow = effect(() => audio.setVideo(videoFor(conversationId)));
  const unvoice = effect(() => audio.setVoice(voiceOut.value?.conversationId === conversationId ? voiceOut.value.track : null));
  const refresh = () => {
    if (!can('calls.peers')) return;
    rpc.call('calls.peers', { conversationId, callId }).then(({ me, peers }) => {
      for (const peer of peers) names.set(peer.id, peer.name);
      audio.update(me, peers);
    }, () => undefined);
  };
  const reopened = rpc.onOpen(refresh);
  refresh();
  return {
    refresh,
    stop: () => {
      off();
      unmute();
      unshow();
      unvoice();
      reopened();
      audio.close();
      mic?.close();
      for (const player of players.values()) player.srcObject = null;
      players.clear();
    },
  };
}

/** Team-Call: the running calls this window talks in (voice conversation or realtime, in any chat – wherever the window shows), each with a key that changes when its devices change. */
export function peopleCalls(calls: readonly LiveCall[], talking: (conversationId: string) => boolean): Array<{ callId: string; conversationId: string; key: string }> {
  return calls.filter((call) => call.state === 'running' && talking(call.conversationId)).map((call) => ({ callId: call.callId, conversationId: call.conversationId, key: [call.holder ?? '', call.device ?? ''].join(' ') }));
}

const running = new Map<string, { key: string; people: { refresh(): void; stop(): void } }>();

/** Shell-level, once per app start (call-notices.ts registerCallNotices): people audio runs for every call this window talks in, whatever view is open; it stops when the window leaves that call. */
export function watchPeopleAudio(calls: ReadonlySignal<readonly LiveCall[]>, talking: (conversationId: string) => boolean): () => void {
  if (typeof RTCPeerConnection === 'undefined') return () => undefined;
  const off = effect(() => {
    const now = peopleCalls(calls.value, talking);
    for (const [callId, entry] of [...running]) if (!now.some((call) => call.callId === callId)) { running.delete(callId); entry.people.stop(); }
    for (const call of now) {
      const entry = running.get(call.callId);
      if (!entry) running.set(call.callId, { key: call.key, people: startPeopleAudio(call.conversationId, call.callId) });
      else if (entry.key !== call.key) { entry.key = call.key; entry.people.refresh(); }
    }
  });
  return () => { off(); for (const entry of running.values()) entry.people.stop(); running.clear(); };
}
