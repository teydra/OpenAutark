// The browser side of people-audio.ts, run from the shell (watchPeopleAudio, once per app start) – for
// every running call this window talks in (calls.live + the window's voice/realtime sessions), whatever view is open, it asks the runtime whom it hears (calls.peers, again whenever the call's devices change), hands the
// event calls.signal in and sends with calls.signal. The peer connection is Chromium's own, with media-relay.ts's servers; the
// microphone is the one chosen for calls (chosen-microphone.ts: echo cancellation, noise suppression, auto gain), and
// each peer plays in its own audio element. Mute follows mute.ts. While the person's sound is on another device of theirs
// (quiet-here.ts) the same connections go on with no microphone and nothing heard here.
// The first read of the peers is right at the start; refresh() follows changes of devices and restricted meeting invitations.
// The same connections carry this window's camera and screen (call-view.ts, only in a
// room or group chat) and the agents' live voice it plays (voice-out.ts); what comes back is for the meeting screen:
// peopleVideo, peopleWatching (which agents see this window's video, as another's window says), peopleSpeaking, peopleHeard
// (whose sound plays here – the screen shows each of them), peopleUnlinked (whom this window has no connection to yet) and
// tileKey that names a roster member the way they all do.
// Owns: that glue and its lifetime, and those signals. Never: negotiation (people-audio.ts) or who is in the call (the
// runtime).

import { effect, signal, untracked, type ReadonlySignal } from '@preact/signals';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { LEG_PERSON, type CallMember, type CallPeer, type LiveCall } from '../../../shared/model/call.ts';
import type { CallShareKind } from '../../../shared/model/call-share.ts';
import { isRestricted } from '../../../shared/model/meeting.ts';
import { joinsDirectly } from '../../calls/calls-list-model.ts';
import { pictureTurns } from '../../camera/camera-picture.ts';
import { rpc } from '../../lib/rpc.ts';
import { can, session } from '../../lib/session.ts';
import { conversationMap, settings } from '../../lib/store.ts';
import { choiceNow, devices, goneFrom } from './audio-devices.ts';
import { soundArrived, soundsAway, tabPlaying } from './call-sound.ts';
import { ChosenMicrophone } from './chosen-microphone.ts';
import { leaveGoneDevices } from './gone-devices.ts';
import { setInput, setOutput } from './media-leg.ts';
import { callShare, callShares, showingToPeople } from './call-view.ts';
import { checkingSeat, leaveSeat } from './member-camera.ts';
import { askMediaRelay, iceServers, mediaRelayServers, withMediaRelay } from './media-relay.ts';
import { callMuted } from './mute.ts';
import { PeopleAudio, type LinkState, type PeerLike, type PeopleAudioDeps } from './people-audio.ts';
import { handheld, vp8Codecs, type Outgoing, type PeerMedia } from './people-media.ts';
import { Players } from './players.ts';
import { pictureCircle } from './agent-pictures.ts';
import { quietHere } from './quiet-state.ts';
import { analyserMeter, METER_MS, Speaking } from './speaking.ts';
import { peerVoiced, voiceOut } from './voice-out.ts';

export { SPEAKING_HOLD_MS } from './speaking.ts';

/** One person's camera or screen as it arrives here. `personId`: as tileKey names them; `from`, `name`: whose end it comes from (CallVideo). */
export interface PersonVideo { callId: string; personId: string; kind: CallShareKind; stream: MediaStream; from: string; name: string }

/** A person whose sound plays in this window. `personId`: as tileKey names them; `name`: '' when none came with it. */
export interface PersonHeard { callId: string; conversationId: string; personId: string; name: string; guest?: true }

const videos = signal<ReadonlyArray<PersonVideo>>([]);
const heard = signal<ReadonlyArray<PersonHeard>>([]);
const speaking = signal<ReadonlySet<string>>(new Set());
const mutedPeople = signal<ReadonlySet<string>>(new Set());
const watching = signal<ReadonlyMap<string, readonly string[]>>(new Map());
const unlinked = signal<ReadonlyMap<string, Unlinked>>(new Map());
const ofTwo = signal<ReadonlySet<string>>(new Set());
/** The cameras and screens the other people in this window's calls show now. */
export const peopleVideo: ReadonlySignal<ReadonlyArray<PersonVideo>> = videos;
/** The agents that see this window's video on another person's side, by name, for each chat with such a call. */
export const peopleWatching: ReadonlySignal<ReadonlyMap<string, readonly string[]>> = watching;
/** The agents that see a person's video on this side, by name; key `<callId> <PersonVideo.from>` (seen-video.ts writes it). */
export const seenPeers = signal<ReadonlyMap<string, readonly string[]>>(new Map());
/** The other people whose received microphone is above speech level now (personId as tileKey names them). */
export const peopleSpeaking: ReadonlySignal<ReadonlySet<string>> = speaking;
/** Everybody whose sound plays in this window now, in any of its calls, speaking or not. */
export const peopleHeard: ReadonlySignal<ReadonlyArray<PersonHeard>> = heard;
/** The other people whose microphone is muted, as their own window says (personId as tileKey names them). */
export const peopleMuted: ReadonlySignal<ReadonlySet<string>> = mutedPeople;
/** A person this window can neither hear nor see yet: the connection is being made, or none came about so far. */
export type Unlinked = Exclude<LinkState, 'connected'>;
/** Everybody of this window's calls it has no connection to (personId as tileKey names them); one standing device of theirs is enough. */
export const peopleUnlinked: ReadonlySignal<ReadonlyMap<string, Unlinked>> = unlinked;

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
 * The same key for a peer of calls.peers: another device of this PC's own person (`own`, as the runtime proves it) is
 * HUMAN_ID, so a phone's camera shows in its owner's own tile; the call's seat in an outside meeting is not theirs.
 */
export function peerKey(peer: Pick<CallPeer, 'name' | 'own'>): string {
  return peer.own ? HUMAN_ID : personKey(peer.name);
}

const ownPerson = (): string => settings.value?.profile.name?.trim() || 'You';
const personKey = (name: string): string => `${LEG_PERSON}${name}`;

/** What the page's calls receive, by call and peer: the signals are made of it. */
export class PeopleSeen {
  private readonly video = new Map<string, PersonVideo[]>();
  private readonly voiced = new Map<string, string>();
  private readonly mute = new Map<string, string>();
  private readonly playing = new Map<string, PersonHeard>();
  private readonly watch = new Map<string, { conversationId: string; names: readonly string[] }>();
  private readonly links = new Map<string, { personId: string; state: LinkState }>();
  private readonly speech = new Speaking();
  private timer: ReturnType<typeof setInterval> | undefined;

  /** What the peer `key` of `callId` sends now (null: gone). */
  media(key: string, callId: string, conversationId: string, personId: string, media: PeerMedia | null, source: Pick<PersonVideo, 'from' | 'name'>): void {
    const before = this.video.get(key) ?? [];
    const next: PersonVideo[] = [media?.video, media?.extraCamera].flatMap((one) => one
      ? [{ callId, personId, kind: one.kind, stream: one.stream, ...source }] : []);
    if (before.length !== next.length || next.some((one, i) => before[i].stream !== one.stream || before[i].kind !== one.kind
      || before[i].personId !== personId || before[i].from !== one.from || before[i].name !== one.name)) {
      if (next.length) this.video.set(key, next); else this.video.delete(key);
      videos.value = [...this.video.values()].flat();
    }
    if (media?.muted ? this.mute.get(key) !== personId : this.mute.has(key)) {
      if (media?.muted) this.mute.set(key, personId); else this.mute.delete(key);
      mutedPeople.value = new Set(this.mute.values());
    }
    if ((this.watch.get(key)?.names ?? []).join() !== (media?.seenBy ?? []).join()) {
      if (media?.seenBy) this.watch.set(key, { conversationId, names: media.seenBy }); else this.watch.delete(key);
      const all = [...this.watch.values()];
      watching.value = new Map(all.map((one) => [one.conversationId, [...new Set(all.filter((other) => other.conversationId === one.conversationId).flatMap((other) => other.names))]]));
    }
    if (media?.voiced) this.voiced.set(key, conversationId); else this.voiced.delete(key);
    const chats = new Set(this.voiced.values());
    const now = peerVoiced.peek();
    if (chats.size !== now.size || [...chats].some((chat) => !now.has(chat))) peerVoiced.value = chats;
  }

  /** How the link to the peer `key` of a person stands (null: it left). */
  link(key: string, personId: string, state: LinkState | null): void {
    if (state) this.links.set(key, { personId, state }); else this.links.delete(key);
    unlinked.value = unlinkedOf(this.links.values());
    const pairs = callsOfTwo(this.links);
    if ([...pairs].join() !== [...ofTwo.peek()].join()) ofTwo.value = pairs;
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

/** Whom none of these links reaches, with the best of their states. */
export function unlinkedOf(links: Iterable<{ personId: string; state: LinkState }>): Map<string, Unlinked> {
  const out = new Map<string, Unlinked>();
  const reached = new Set<string>();
  for (const { personId, state } of links) {
    if (state === 'connected') reached.add(personId);
    else if (state === 'connecting' || !out.has(personId)) out.set(personId, state);
  }
  for (const personId of reached) out.delete(personId);
  return out;
}

/** The calls in which this window has one device at the other end, members and guests counted alike; one that cannot be reached is sent nothing and does not count. */
export function callsOfTwo(links: Iterable<readonly [key: string, link: { state: LinkState }]>): Set<string> {
  const ends = new Map<string, number>();
  for (const [key, { state }] of links) {
    const callId = key.slice(0, key.indexOf(' '));
    if (state !== 'failed') ends.set(callId, (ends.get(callId) ?? 0) + 1);
  }
  return new Set([...ends].filter(([, count]) => count === 1).map(([callId]) => callId));
}

const seen = new PeopleSeen();
let ears: AudioContext | null = null;

/** A level reader on a received stream (one context for all of them; none where audio cannot be read). */
function meterOf(stream: MediaStream, player?: HTMLAudioElement): (() => number) | null {
  try { ears ??= new AudioContext(); } catch { return null; }
  void ears.resume().catch(() => undefined);
  return analyserMeter(ears, stream, player);
}

/**
 * What of this window's one share goes to the people of `conversationId`'s call: its camera or screen, only when it shows
 * on that call and the chat is a room or a group – the chats with a meeting screen, which shows it. A call in a one-to-one
 * chat has no place for a picture (v2), so its share stays for the agent alone and is not sent to anyone unseen.
 */
export function videoFor(conversationId: string, callId: string, share = callShare.value): Outgoing['video'] {
  const chat = conversationMap.value.get(conversationId);
  if (share?.conversationId !== conversationId || !chat || !joinsDirectly(chat) || !showingToPeople(share, callId)) return null;
  void pictureTurns.value; // the camera's picture was set anew: another track or size in the same stream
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
  /** Guests: whatever one of them claims, nothing of theirs counts as the agents' voice or eyes. */
  guests?: true;
}

/** The connections of a circle with this window's microphone, camera or screen and the agents' voice on them, and their sound played here. */
export function peopleCircle(input: CircleInput): { audio: PeopleAudio; stop(): void } {
  const { conversationId, callId, person } = input;
  const players = new Players(callId);
  const tabs = new Map<string, MediaStream>();
  const phone = handheld();
  let microphone: ChosenMicrophone | undefined;
  let wanted = false; // a connection asked for it: with nobody else there none opens
  const openMicrophone = (): Promise<MediaStream> => {
    microphone = new ChosenMicrophone((stream) => audio.setMic(stream));
    return microphone.open();
  };
  /** The microphone comes and goes with the person's sound. */
  const hearHere = (quiet: boolean) => {
    if (quiet) { microphone?.close(); microphone = undefined; return; }
    if (!wanted || microphone) return;
    const opening = openMicrophone();
    const mine = microphone;
    void opening.then((stream) => { if (microphone === mine) return audio.setMic(stream); }, () => undefined);
  };
  const key = (peerId: string) => `${callId} ${peerId}`;
  const from = (peerId: string) => (input.guests ? person(peerId) : peerId); // as call-share.ts CallVideo names an end
  const audio: PeopleAudio = new PeopleAudio({
    peer: () => new RTCPeerConnection({ iceServers: iceServers(), bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
    relayed: () => mediaRelayServers().length > 0,
    state: (peerId, state) => {
      seen.link(key(peerId), person(peerId), state);
      if (state === 'connecting' && !input.guests) void askMediaRelay(); // a login that ran out is there again for the next try
    },
    mic: () => { wanted = true; return quietHere(conversationId) ? Promise.reject(new Error('This person talks on another device.')) : openMicrophone(); },
    play: (peerId, stream) => {
      const player = players.play(peerId, stream);
      soundArrived(key(peerId), stream && { callId, person: person(peerId), stream });
      seen.plays(key(peerId), stream && { callId, conversationId, personId: person(peerId), name: input.name(peerId), ...(input.guests ? { guest: true as const } : {}) });
      seen.hear(key(peerId), person(peerId), stream && meterOf(stream, player));
    },
    media: (peerId, sent) => {
      const media = sent && input.guests ? { ...sent, voice: undefined, voiced: false, seenBy: undefined } : sent;
      // A guest's tab is a player only: neither speaker detection nor the person's recording/transcript.
      const tab = input.guests ? sent?.tabSound : undefined;
      const previous = tabs.get(peerId);
      if (previous !== tab) {
        if (tab) tabPlaying(tab, true); // revoke permission to use this microphone's words before playback
        players.play(`${peerId} tab`, tab ?? null);
        if (previous) tabPlaying(previous, false);
        if (tab) tabs.set(peerId, tab); else tabs.delete(peerId);
      }
      players.play(`${peerId} voice`, media?.voice ?? null); // the agents' voice, in its own element: never part of this person's level
      soundArrived(`${key(peerId)} voice`, media?.voice ? { callId, stream: media.voice } : null);
      seen.media(key(peerId), callId, conversationId, person(peerId), media, { from: from(peerId), name: input.name(peerId) });
    },
    videoCodecs: vp8Codecs,
    large: !phone, both: true,
    takesTab: () => !!input.guests,
    send: input.send,
    ...(input.side ? { side: input.side } : {}),
  });
  const offs = [
    effect(() => {
      const quiet = quietHere(conversationId);
      players.silence(quiet);
      untracked(() => hearHere(quiet)); // before the mute: a muted microphone closes muted
      audio.setMuted(!quiet && callMuted.value); // a quiet device says nothing of the person: their other one does
    }),
    effect(() => {
      const primary = videoFor(conversationId, callId);
      const extra = callShares.value[1];
      audio.setVideo(primary, primary?.kind === 'screen' && extra ? videoFor(conversationId, callId, extra) : null);
    }),
    effect(() => audio.setAlone(!phone && ofTwo.value.has(callId))), // each copy costs upload and CPU: with more people everyone gets the small one
    effect(() => { const now = seenPeers.value; audio.setSeen((peerId) => now.get(`${callId} ${from(peerId)}`) ?? []); }),
    effect(() => audio.setVoice(voiceOut.value?.conversationId === conversationId ? voiceOut.value.track : null)),
  ];
  return {
    audio,
    stop() {
      for (const off of offs) off();
      audio.close();
      microphone?.close();
      players.stop();
    },
  };
}

/** A member's window in the same call whose app knows guests too. */
export interface MemberLine { conversationId: string; callId: string; peerId: string; name: string; /** The line to this agent's picture (agent-pictures.ts). */ agent?: string; /** To another device of this window's own person. */ own?: true }
export interface MemberLines {
  /** The text line to it is open (`send`) or gone (null). */
  open(line: MemberLine, send: ((text: string) => boolean) | null): void;
  message(line: MemberLine, text: string): void;
}
let memberLines: MemberLines | undefined;
/** Who takes the members' lines (meeting/guest-host.ts, once at the app's start). */
export function onMemberLines(to: MemberLines): void { memberLines = to; }

/** This window's people audio and video in a call; refresh() reads its peers again, stop() leaves. */
function startPeopleAudio(conversationId: string, callId: string, restricted: () => boolean): { refresh(): void; stop(): void } {
  const known = new Map<string, CallPeer>();
  const name = (peerId: string) => known.get(peerId)?.name ?? '';
  const line = (peerId: string): MemberLine => { const { agent, own } = known.get(peerId) ?? {}; return { conversationId, callId, peerId, name: name(peerId), ...(agent ? { agent } : {}), ...(own ? { own } : {}) }; };
  const wire: Pick<Required<CircleInput>, 'conversationId' | 'callId' | 'send' | 'side'> = {
    conversationId, callId,
    send: (to, data) => rpc.call('calls.signal', { conversationId, callId, to, data }).then((answer) => answer.sent, () => false),
    side: { open: (peerId, send) => memberLines?.open(line(peerId), send), message: (peerId, text) => memberLines?.message(line(peerId), text) },
  };
  const people = peopleCircle({ ...wire, person: (peerId) => peerKey(known.get(peerId) ?? { name: '' }), name });
  const pictures = pictureCircle({ ...wire, peer: (peerId) => known.get(peerId) }); // what the agents show
  const off = rpc.on('calls.signal', (event) => { if (event.callId === callId && event.conversationId === conversationId) for (const { audio } of [people, pictures]) audio.receive(event.from, event.data); });
  let asked = 0;
  let stopped = false;
  let again = false;
  const apply = (me: string, peers: CallPeer[], retry = false) => {
    for (const peer of peers) known.set(peer.id, peer);
    soundsAway(callId, peers.filter((peer) => peer.away).map((peer) => peer.id)); // first: a new one is silent from its first sound
    people.audio.update(me, peers.filter((peer) => !peer.agent), retry);
    pictures.audio.update(me, peers.filter((peer) => peer.agent), retry);
    // Keep names through drop (including the side line's open(null)), not into the next refresh.
    const active = new Set(peers.map((peer) => peer.id));
    for (const id of known.keys()) if (!active.has(id)) known.delete(id);
  };
  const refresh = (relinked = false) => {
    const round = ++asked;
    if (!can('calls.peers')) { leaveSeat(callId); return; }
    const answer = checkingSeat(conversationId, callId);
    // A newer list must win even if an older list is still waiting for the relay.
    const stale = () => stopped || round !== asked;
    again ||= relinked;
    rpc.call('calls.peers', { conversationId, callId }).then(({ me, peers, audio }) => {
      if (stale()) return;
      if (known.size) {
        const kept = peers.filter((peer) => known.has(peer.id));
        if (kept.length < known.size) apply(me, kept); // drop removed legs without waiting for a relay login
      }
      answer(me, peers, audio); // only after any old camera recipients have gone
      const update = (late: boolean) => {
        if (stale()) return;
        apply(me, peers, again || late);
        again = false;
      };
      if (peers.some((peer) => peer.id !== me)) void withMediaRelay(update); else update(false);
    }, () => {
      if (stale()) return;
      leaveSeat(callId);
      if (restricted()) apply('', []);
    });
  };
  const reopened = rpc.onOpen(() => refresh(true));
  refresh();
  return { refresh, stop: () => { stopped = true; leaveSeat(callId); off(); reopened(); people.stop(); pictures.stop(); soundsAway(callId, []); } };
}

/** Team-Call: the running calls this window talks in (voice conversation or realtime, in any chat – wherever the window shows), each with a key that changes when its devices change. */
export function peopleCalls(calls: readonly LiveCall[], talking: (conversationId: string) => boolean): Array<{ callId: string; conversationId: string; key: string }> {
  return calls.filter((call) => call.state === 'running' && talking(call.conversationId)).map((call) => ({ callId: call.callId, conversationId: call.conversationId, key: [call.holder ?? '', call.device ?? '', ...(call.legs ?? []), ...(call.pictures ?? [])].join(' ') }));
}

const running = new Map<string, { key: string; people: { refresh(): void; stop(): void } }>();

/** Shell-level, once per app start (call-notices.ts registerCallNotices): people audio runs for every call this window talks in, whatever view is open; it stops when the window leaves that call. */
export function watchPeopleAudio(calls: ReadonlySignal<readonly LiveCall[]>, talking: (conversationId: string) => boolean): () => void {
  if (typeof RTCPeerConnection === 'undefined') return () => undefined;
  // A removed meeting can disappear from the chat list before calls.live changes. Never restart it as an ordinary call.
  const restricted = new Map<string, { owner: string | undefined; active: string[] }>();
  const off = effect(() => {
    for (const id of restricted.keys()) if (!calls.value.some((call) => call.callId === id)) restricted.delete(id);
    const now = peopleCalls(calls.value, talking).filter((call) => {
      const chat = conversationMap.value.get(call.conversationId);
      if (!chat || !isRestricted(chat.settings)) return !restricted.has(call.callId);
      const before = restricted.get(call.callId);
      const owner = chat.settings.ownOf;
      const active = chat.members.filter((member) => member.leftAt === undefined).map((member) => member.memberId).sort();
      restricted.set(call.callId, { owner, active });
      const who = session.value;
      if (chat.archivedAt !== undefined || !who || !can('calls.peers')) return false;
      // Only a person session maps self to human. A co-CEO may be invited by their own id; the runtime checks that.
      if (who.kind === 'person' && !active.includes(HUMAN_ID)) return false;
      // An owner/device session cannot identify its own row for every CEO. End any linked
      // camera consent when invitations narrow, even if the removed row comes right back.
      if (!before || owner !== before.owner || before.active.some((id) => !active.includes(id))) leaveSeat(call.callId);
      call.key += JSON.stringify([owner, active]);
      return true;
    });
    for (const [callId, entry] of [...running]) if (!now.some((call) => call.callId === callId)) { running.delete(callId); entry.people.stop(); }
    for (const call of now) {
      const entry = running.get(call.callId);
      if (!entry) running.set(call.callId, { key: call.key, people: startPeopleAudio(call.conversationId, call.callId, () => restricted.has(call.callId)) });
      else if (entry.key !== call.key) { entry.key = call.key; entry.people.refresh(); }
    }
  });
  const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  const changed = () => {
    void leaveGoneDevices({
      talking: () => running.size > 0,
      gone: async () => goneFrom(await devices(), choiceNow()),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      usualInput: () => setInput(undefined),
      usualOutput: () => setOutput(undefined),
    });
  };
  media?.addEventListener?.('devicechange', changed);
  return () => { off(); media?.removeEventListener?.('devicechange', changed); for (const entry of running.values()) entry.people.stop(); running.clear(); };
}
