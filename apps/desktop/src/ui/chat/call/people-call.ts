// The browser side of people-audio.ts, run from the shell (watchPeopleAudio, once per app start) – for
// every running call this window talks in (calls.live + the window's voice/realtime sessions), whatever view is open, it asks the runtime whom it hears (calls.peers, again whenever the call's devices change), hands the
// event calls.signal in and sends with calls.signal. The peer connection is Chromium's own, with the settings' STUN
// servers (settings.devices.stun; none while the direct way is off – then only the same network or VPN works); the
// microphone is lib/microphone.ts (echo cancellation, noise suppression, auto gain, the desktop's media gate armed), and
// each peer plays in its own audio element. Mute follows mute.ts.
// The first read of the peers is right at the start; refresh() follows every change of the call's devices.
// The same connections carry this window's camera or screen (call-view.ts's one share, only in a
// room or group chat) and the agents' live voice it plays (voice-out.ts); what comes back is for the meeting screen:
// peopleVideo, peopleSpeaking, peopleHeard (whose sound plays here – the screen shows each of them), and tileKey that names
// a roster member the way they all do.
// Owns: that glue and its lifetime, and those signals. Never: negotiation (people-audio.ts) or who is in the call (the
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
import { soundArrived } from './call-sound.ts';
import { callShare } from './call-view.ts';
import { callMuted } from './mute.ts';
import { PeopleAudio, type PeerLike, type PeopleAudioDeps } from './people-audio.ts';
import type { Outgoing, PeerMedia } from './people-media.ts';
import { analyserMeter, METER_MS, Speaking } from './speaking.ts';
import { peerVoiced, voiceOut } from './voice-out.ts';

export { SPEAKING_HOLD_MS } from './speaking.ts';

/** One person's camera or screen as it arrives here. `personId`: as tileKey names them. */
export interface PersonVideo { callId: string; personId: string; kind: CallShareKind; stream: MediaStream }

/** A person whose sound plays in this window. `personId`: as tileKey names them; `name`: '' when none came with it. */
export interface PersonHeard { callId: string; conversationId: string; personId: string; name: string; guest?: true }

const videos = signal<ReadonlyArray<PersonVideo>>([]);
const heard = signal<ReadonlyArray<PersonHeard>>([]);
const speaking = signal<ReadonlySet<string>>(new Set());
const mutedPeople = signal<ReadonlySet<string>>(new Set());
/** The cameras and screens the other people in this window's calls show now. */
export const peopleVideo: ReadonlySignal<ReadonlyArray<PersonVideo>> = videos;
/** The other people whose received microphone is above speech level now (personId as tileKey names them). */
export const peopleSpeaking: ReadonlySignal<ReadonlySet<string>> = speaking;
/** Everybody whose sound plays in this window now, in any of its calls, speaking or not. */
export const peopleHeard: ReadonlySignal<ReadonlyArray<PersonHeard>> = heard;
/** The other people whose microphone is muted, as their own window says (personId as tileKey names them). */
export const peopleMuted: ReadonlySignal<ReadonlySet<string>> = mutedPeople;

/**
 * The key peopleVideo and peopleSpeaking use for a member of calls.live's roster, as this PC reads it: its own person is
 * HUMAN_ID, every other person `leg:<name>` (the ids of the call's live state on the PC that holds it); an agent its id.
 * The roster names this PC's owner by the profile name, "You" without one (runtime/calls/ring.ts).
 */
export function tileKey(member: CallMember, ownName: string = ownPerson()): string {
  if (member.kind === 'agent') return member.id ?? member.name;
  return member.name === ownName ? HUMAN_ID : personKey(member.name);
}

/**
 * The same key for a peer of calls.peers: another device of this window's own person – one at the same PC (a peer's id
 * starts with its PC) or with their name – is HUMAN_ID, so a phone's camera shows in its owner's own tile.
 */
export function peerKey(me: string, peer: { id: string; name: string }, ownName: string = ownPerson()): string {
  const pc = (id: string) => id.slice(0, id.indexOf('/') + 1);
  return peer.name === ownName || (pc(me) !== '' && pc(me) === pc(peer.id)) ? HUMAN_ID : personKey(peer.name);
}

const ownPerson = (): string => settings.value?.profile.name?.trim() || 'You';
const personKey = (name: string): string => `${LEG_PERSON}${name}`;

/** What the page's calls receive, by call and peer: the signals are made of it. */
export class PeopleSeen {
  private readonly video = new Map<string, PersonVideo>();
  private readonly voiced = new Map<string, string>();
  private readonly mute = new Map<string, string>();
  private readonly playing = new Map<string, PersonHeard>();
  private readonly speech = new Speaking();
  private timer: ReturnType<typeof setInterval> | undefined;

  /** What the peer `key` of `callId` sends now (null: gone). */
  media(key: string, callId: string, conversationId: string, personId: string, media: PeerMedia | null): void {
    const before = this.video.get(key);
    const video = media?.video;
    if (!video) this.video.delete(key);
    else if (before?.stream !== video.stream || before.kind !== video.kind || before.personId !== personId) this.video.set(key, { callId, personId, kind: video.kind, stream: video.stream });
    if (this.video.get(key) !== before) videos.value = [...this.video.values()];
    if (media?.muted ? this.mute.get(key) !== personId : this.mute.has(key)) {
      if (media?.muted) this.mute.set(key, personId); else this.mute.delete(key);
      mutedPeople.value = new Set(this.mute.values());
    }
    if (media?.voiced) this.voiced.set(key, conversationId); else this.voiced.delete(key);
    const chats = new Set(this.voiced.values());
    const now = peerVoiced.peek();
    if (chats.size !== now.size || [...chats].some((chat) => !now.has(chat))) peerVoiced.value = chats;
  }

  /** The sound of the peer `key` plays here as `person` from now (null: no longer). */
  plays(key: string, person: PersonHeard | null): void {
    const before = this.playing.get(key);
    if (person ? before?.personId === person.personId && before.name === person.name : !before) return;
    if (person) this.playing.set(key, person); else this.playing.delete(key);
    heard.value = [...this.playing.values()];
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

/** One circle of people this window hears and is heard by: the members' PCs of a call, or its guests. */
export interface CircleInput {
  conversationId: string;
  callId: string;
  /** Who a peer is, as tileKey names them. */
  person(peerId: string): string;
  /** The name to show for a peer, '' without one. */
  name(peerId: string): string;
  send: PeopleAudioDeps['send'];
  side?: PeopleAudioDeps['side'];
  /** Guests: whatever one of them claims, nothing of theirs counts as the agents' voice. */
  guests?: true;
}

/** The connections of a circle with this window's microphone, camera or screen and the agents' voice on them, and their sound played here. */
export function peopleCircle(input: CircleInput): { audio: PeopleAudio; stop(): void } {
  const { conversationId, callId, person } = input;
  const players = new Map<string, HTMLAudioElement>();
  let mic: Microphone | undefined;
  let stopped = false;
  const key = (peerId: string) => `${callId} ${peerId}`;
  const play = (id: string, stream: MediaStream | null) => {
    const player = players.get(id) ?? new Audio();
    players.set(id, player);
    player.autoplay = true;
    if (player.srcObject !== stream) player.srcObject = stream;
    if (stream) void player.play().catch(() => undefined); else players.delete(id);
  };
  const audio = new PeopleAudio({
    peer: () => new RTCPeerConnection({ iceServers: iceServers(), bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
    mic: async () => {
      const opened = await openMicrophone();
      if (stopped) opened.close(); else mic = opened;
      return opened.stream;
    },
    play: (peerId, stream) => {
      play(peerId, stream);
      soundArrived(key(peerId), stream && { callId, person: person(peerId), stream });
      seen.plays(key(peerId), stream && { callId, conversationId, personId: person(peerId), name: input.name(peerId), ...(input.guests ? { guest: true as const } : {}) });
      seen.hear(key(peerId), person(peerId), stream && meterOf(stream));
    },
    media: (peerId, sent) => {
      const media = sent && input.guests ? { ...sent, voice: undefined, voiced: false } : sent;
      play(`${peerId} voice`, media?.voice ?? null); // the agents' voice, in its own element: never part of this person's level
      soundArrived(`${key(peerId)} voice`, media?.voice ? { callId, stream: media.voice } : null);
      seen.media(key(peerId), callId, conversationId, person(peerId), media);
    },
    videoCodecs,
    send: input.send,
    ...(input.side ? { side: input.side } : {}),
  });
  const offs = [
    effect(() => audio.setMuted(callMuted.value)),
    effect(() => audio.setVideo(videoFor(conversationId))),
    effect(() => audio.setVoice(voiceOut.value?.conversationId === conversationId ? voiceOut.value.track : null)),
  ];
  return {
    audio,
    stop() {
      stopped = true;
      for (const off of offs) off();
      audio.close();
      mic?.close();
      for (const player of players.values()) player.srcObject = null;
      players.clear();
    },
  };
}

/** A member's window in the same call whose app knows guests too. */
export interface MemberLine { conversationId: string; callId: string; peerId: string; name: string }
export interface MemberLines {
  /** The text line to it is open (`send`) or gone (null). */
  open(line: MemberLine, send: ((text: string) => boolean) | null): void;
  message(line: MemberLine, text: string): void;
}
let memberLines: MemberLines | undefined;
/** Who takes the members' lines (meeting/guest-host.ts, once at the app's start). */
export function onMemberLines(to: MemberLines): void { memberLines = to; }

/** This window's people audio and video in a call; refresh() reads its peers again, stop() leaves. */
function startPeopleAudio(conversationId: string, callId: string): { refresh(): void; stop(): void } {
  const names = new Map<string, string>();
  let own = '';
  const line = (peerId: string): MemberLine => ({ conversationId, callId, peerId, name: names.get(peerId) ?? '' });
  const { audio, stop } = peopleCircle({
    conversationId, callId,
    person: (peerId) => peerKey(own, { id: peerId, name: names.get(peerId) ?? '' }),
    name: (peerId) => names.get(peerId) ?? '',
    send: (to, data) => rpc.call('calls.signal', { conversationId, callId, to, data }).then((answer) => answer.sent, () => false),
    side: { open: (peerId, send) => memberLines?.open(line(peerId), send), message: (peerId, text) => memberLines?.message(line(peerId), text) },
  });
  const off = rpc.on('calls.signal', (event) => { if (event.callId === callId && event.conversationId === conversationId) audio.receive(event.from, event.data); });
  const refresh = (relinked = false) => {
    if (!can('calls.peers')) return;
    rpc.call('calls.peers', { conversationId, callId }).then(({ me, peers }) => {
      own = me;
      for (const peer of peers) names.set(peer.id, peer.name);
      audio.update(me, peers, relinked);
    }, () => undefined);
  };
  const reopened = rpc.onOpen(() => refresh(true));
  refresh();
  return { refresh, stop: () => { off(); reopened(); stop(); } };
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
