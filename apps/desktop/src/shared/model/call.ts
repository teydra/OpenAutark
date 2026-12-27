// Calls: a chat's voice mode on the device the person uses (shared/voice/conversation.ts) – or, with a realtime key, a
// realtime voice session the runtime keeps (runtime/calls/realtime). Every call is one value in its chat: one quiet row
// whose meta.call is the call (CallRecord – written only by the PC of the device, runtime/calls/call-log.ts) with every
// line said in it; each line itself carries meta.call (CallLineMeta) with the call's id. This file holds those shapes, the
// calls.* methods and how a line said by voice is marked (SpeechMeta.live, SpeechMeta.call on the way in).
// B-081 (owner 08.11.2026 "dass die KI den User auch noch anrufen kann … wie bei WhatsApp"): an agent's call (tool
// chat.call) is the same row, born ringing (CallRecord.ring); the device that accepts takes the row (calls.start with
// the callId – also the person's own join from another device), and the row's holder is its PC plus participant (callHolder).
// callState reads ringing / running / missed / declined / ended from the row and the clock; calls.live lists the
// ringing and running calls for every device.
// Owner 19.11.2026 ("mit dem anderen Gerät auch noch reingehen"): more devices of the person join a running call beside
// its holder (CallRecord.joined, calls.start with join); each one's lines go into the same call, each one leaves alone,
// and the holder's place goes to the next device when it leaves (call-log.ts). callMember says whether a device is in.
// Team-Call 21.11.2026 (owner: "wenn zwei Menschen in der Gruppe sind, müssen die joinen können"): the people of a chat
// share its call – every member's PC window sees Join (LiveCall.others: another person's PC holds it) and gets in beside
// the others; each device names its person (CallJoin.person). People hear each other live over WebRTC between their devices
// (ui/chat/call/people-audio.ts; in a meeting room phones too): calls.peers names whom a device talks to, calls.signal carries
// the SDP to that device's PC (runtime/calls/call-peer.ts; the event calls.signal there). The holder's device leaving while another person is
// still in keeps the call with its PC (holderOut) until the last one is out.
// Owns: the shapes shared by runtime and clients (augmenting Methods like model/remote.ts). Never: carries audio beyond the
// realtime chunks or provider keys; a call's lines are copies of its chat rows (text capped at CALL_LINE_TEXT), written and
// kept in step with those rows only by the PC that holds the call row.

import type { Message } from './chat.ts';
import type { CallLiveState, CallScope, CallSummary, RingAlert, VoiceEngineId, VoiceEngineOffer, VoiceTransport } from './call-live.ts';
import { pictureAgent } from './picture-leg.ts';

/**
 * The device a call runs on: its key ('pc' for this PC's window, else the paired device id) and its label. `personId`: the
 * human on it as the connection proved it (call-row.ts ownerPersonId – never a display name or a device label); absent for
 * a leg that is no person (the Audio Port). Only a leg with it may answer a ring or take its person's call (call-attach.ts).
 * `signs`: the page on this connection said that it shows when the meeting is recorded (calls.showsRecording).
 * `says`: what the call's line about its next join or leave reads instead of "joined the call" (an agent's picture, pictures.ts).
 */
export interface CallDevice { key: string; name: string; personId?: string; signs?: true; says?: string; /** Its stay in the call, from Join to hang-up on whichever PC (runtime/calls/stay.ts); absent: an older app. */ stay?: string }

/** How a line was said in a call (meta.call, set by the runtime – never by a client). */
export interface CallLineMeta {
  /** The call's id (its row in the chat, CallRecord). */
  id: string;
  /** Who said it: 'device:<key>' (the person on that device) or 'agent:<agentId>' (its realtime voice or its turn). */
  participant: string;
  /** Its label at that time. */
  name: string;
  /** An agent line the realtime voice already spoke: no voice loop reads it aloud again. */
  spoken?: true;
  /** The agent's live voice said it (a realtime session), not the agent's full turn. */
  voice?: 'realtime';
  /** Owner 19.11.2026: the person said it on a device joined from another PC – stored quiet; the call voice of the PC that holds the call answers it. */
  relay?: true;
  /**
   * Owner 20.12.2026: who spoke these words as the live voice model heard it – a participant's name, or "Speaker 2" until it
   * knows (rename_speaker replaces it on every line). Set by the runtime only (calls/live/speakers.ts); voice/speaker.ts.
   */
  speaker?: string;
  /**
   * When `speaker` said it, by the microphone's own turns (calls/live/turn-speakers.ts; epoch ms). The row itself may be
   * written much later, so a recording's transcript finds its turns by this (calls/recording.ts).
   */
  said?: { from: number; to: number };
  /**
   * Written while the text it stands in still went on (calls/live/turn-speakers.ts): people talk to each other at one
   * microphone. Nobody acts on such a line yet; what waits for the person's word waits for the text's end (waits/probes.ts).
   */
  early?: true;
}

/** One line of a call's transcript (CallRecord.lines): who said what when, and the chat row it is. */
export interface CallLine {
  at: number;
  /** 'device:<key>' – the person; 'agent:<agentId>'; another member as '<kind>:<id>'. */
  from: string;
  name: string;
  text: string;
  messageId?: string;
}

/**
 * The call's own row (kind 'status', quiet): meta.call with the device as participant 'device:<key>' and its name, the PC
 * that writes it, when it started and ended, and its lines – both sides, the newest CALL_LINES. Every device renders it as
 * one bubble.
 */
export interface CallRecord extends CallLineMeta {
  /** The PC that writes this row (its device id; absent where the PC has no device record): its lines follow edits and deletions there. */
  pc?: string;
  startedAt: number;
  endedAt?: number;
  /** The agent that hung up (its voice did, or tool call.leave): the call ended on purpose. */
  hungUp?: string;
  /** 2.1.217: nobody hung up – the connection of the last device in it stayed away, so the call ended. */ lost?: true;
  lines: CallLine[];
  /** B-081: an agent's call – it rang until `until`; answeredAt when a device took it, declined when the person said no. */
  ring?: CallRing;
  /** B-081: the agents in the call – the caller first, then those it brought in or who joined. Grows only: who was ever in. */
  agents?: string[];
  /** Calls v3: the agents in the call now, the lead first – written for the holding PC's live hub; another PC's roster reads it. */
  present?: string[];
  /** 3.1.184: a meeting's (room's) agents listening now – there, beside `present`; absent in other calls. */
  listening?: string[];
  /** Owner 19.11.2026: the person's other devices in the call beside the holder (participant, name, pc), in the order they joined. */
  joined?: CallJoin[];
  /** Team-Call: the person on the holder's device (its PC's profile name). */
  person?: string;
  /** The holder's proven person (CallDevice.personId); absent on older rows and non-person legs – such a holder is never moved. */
  personId?: string;
  /** Team-Call: the holder's device left while another person stayed in – the call runs on, still written by its PC. */
  holderOut?: true;
  /** Meetings 10.12.2026 (one sound per person, shared/model/call-audio.ts): per personId, the leg (callHolder form) that has the sound – written only by the PC holding the row. */
  sound?: Record<string, string>;
  /** The audio epoch: it only grows, and every change of who has a person's sound moves it (a device ignores an older view). */
  audioSeq?: number;
  /** Calls rebuilt (DESIGN 07.12.2026 §2.7): who was in, who listened, the engine, stops, verdicts – written at the end (runtime/calls/live/hub.ts). */
  summary?: CallSummary;
  /** The recording that runs in this call (runtime/calls/recording.ts): every screen of the call shows it. One at a time; it goes with its device. */
  recording?: CallRecording;
  /** The holder whose app draws the recording sign (callHolder form), as `signs` of a joined device. It names the holder and counts only for that one: an older app that takes the call over copies every field of the row it does not know. */
  signs?: string;
  /** 7.1.9: which stay each leg belongs to (by callHolder form), and the stays that are over: runtime/calls/stay.ts. */ stays?: Record<string, string>; out?: string[];
  /** Voices that failed in this call, newest last, with the raw reason – for debugging; the screen shows the plain line only (voice-line.ts). */
  voiceFailures?: CallVoiceFailure[];
}

/** Who records a running call and since when. `by`: the leg that records (callHolder form), `name`: its person, else its device. */
export interface CallRecording { id: string; by: string; name: string; startedAt: number }

/** One voice that did not connect or ended in a call. `act`: the reason is one the person can act on. */
export interface CallVoiceFailure { at: number; engine: VoiceEngineId; why: string; act?: true }

/**
 * Owner 19.11.2026: a device of the person in a call beside its holder – named like the holder (callHolder of it is its id); Team-Call: with its person's name.
 * `signs`: its app said as it joined that it shows when the meeting is recorded; an older app says nothing, and then nothing is recorded.
 * `quiet`: it held the call until another device of its person took it (runtime/calls/call-attach.ts) – its own voice is over.
 */
export interface CallJoin { participant: string; name: string; pc?: string; person?: string; personId?: string; signs?: true; quiet?: true; /** Only in a note: its stay (runtime/calls/stay.ts) – in a leave: that stay is over. */ stay?: string; /** Only in a leave: the stay its device is in by now – it moved, nobody hung up. */ next?: string; /** Only in a hang-up after its connection had closed for good: the stays of its person's other devices that were in then – they leave with it. */ along?: string[] }

/** B-081: how an agent rang (chat.call): who, why (shown on every ringing device), its opening line and the deadline. */
export interface CallRing {
  /** A member's PC returns its call outcome to this PC (system rows do not sync back from members). */
  callerPc?: string;
  by: string; why: string; say?: string; until: number; answeredAt?: number; declined?: { at: number; name: string };
  /** Calls rebuilt (DESIGN 07.12.2026 §5.7): sound or display only (RingPolicy), the devices it rings, urgent, and the agents that joined the ring. */
  alert?: RingAlert; devices?: string[]; urgent?: true; also?: string[];
  /** chat.call volume (0–100) and vibrate: how a sound ring feels; absent = full ring volume, vibrating. */
  volume?: number; vibrate?: boolean;
}

/** B-081: an agent's call rings this long on every device of the person. */
export const RING_MS = 45_000;
/** The ring's reason when the caller's own text was a voice script: shown to the person, left out of the voice context. */
export const SHORT_CALL_WHY = 'a short call';
/** B-081: why a device's part of a call ended when another device took it over (no fallback, no error). */
export const TAKEN_OVER = 'The call goes on on another device.';
/** Why a realtime session ended when its call did, and not by this device (its voice hung up): no fallback, no error. */
export const CALL_ENDED = 'The call ended.';
/**
 * Konrad 27.11.2026 (a call's voice is an AI voice – a clear notice says its speech is machine-generated; kept 17.12.2026
 * when the local voice went, for the cloud voices): the words the call card shows for as long as it shows, and every ring notice carries (the Android app: CallVoiceNote).
 */
export const AI_VOICE_NOTICE = 'AI voice (machine-generated)';
/** C38: what everyone in a recorded meeting reads while it runs, guests too. */
export const recordingNotice = (name: string): string => `${name} is recording this meeting`;

/** What a person reads while agents see the camera or screen they show in a call (tool call.look). */
export const seenNotice = (names: readonly string[], kind: 'camera' | 'screen'): string => `${names.join(' and ')} ${names.length > 1 ? 'see' : 'sees'} your ${kind}`;

/** A ring notice's body (the PC's OS notice, the phones' push): the AI voice notice first – it stays when a long why is cut –, then why. */
export function ringBody(why: string): string {
  return why ? `${AI_VOICE_NOTICE}\n${why}` : AI_VOICE_NOTICE;
}

export type CallState = 'ringing' | 'running' | 'missed' | 'declined' | 'ended';

/** Lines a call row keeps (the newest) and characters of one line's text. */
export const CALL_LINES = 120;
/** So many speakers of a recording get a file of their own: what its message takes beside the mix and the transcript. */
export const TRACKS_MAX = 18;
export const CALL_LINE_TEXT = 1000;

/** The call a row is the record of (its meta.call with lines), else undefined. */
export function callRecord(message: Pick<Message, 'kind' | 'meta'>): CallRecord | undefined {
  const call = message.meta.call;
  return message.kind === 'status' && call && Array.isArray((call as Partial<CallRecord>).lines) ? call as CallRecord : undefined;
}

/**
 * 3.1.91 (owner 07.12.2026: "es wird mir angezeigt, als gibt es eine neue Nachricht, aber das stimmt gar nicht"): a line of
 * a call – a row marked with its call (meta.call, not the call's own row) or a device's join/leave note (details.callId).
 * It is the call's, not the chat's: never in the chat log (the call item's transcript shows it), never unread, never the
 * chat's preview, no push of its own – on every device and in the runtime's summaries (CALL_LINE_SQL). Agents still get
 * it as before: delivery and context read the rows unchanged.
 */
export function callLine(message: Pick<Message, 'kind' | 'meta'>): boolean {
  if (message.meta.call) return !callRecord(message);
  return message.kind === 'status' && typeof message.meta.status?.details?.callId === 'string';
}

/** 3.1.91: whether a row can be its chat's preview – a non-silent line that is no call's line, or a call's own item. */
export function previewable(message: Pick<Message, 'kind' | 'meta' | 'silent'>): boolean {
  return callRecord(message) ? true : !message.silent && !callLine(message);
}

/** callLine in SQL over the messages table (its `kind` and `meta` JSON columns), rule for rule: what list previews and unread counts leave out. */
// `IS`, not `=`: json_type of a missing path is NULL, and NOT (… AND NULL) would stay NULL – a call row without lines not hidden.
export const CALL_LINE_SQL = `COALESCE(CASE WHEN json_type(meta, '$.call') IS 'object' THEN NOT (kind IS 'status' AND json_type(meta, '$.call.lines') IS 'array') ELSE kind IS 'status' AND json_type(meta, '$.status.details.callId') IS 'text' END, 0)`;
/** callRecord in SQL: the call's own row – the chat's call item, shown as its preview. */
export const CALL_ITEM_SQL = `(kind IS 'status' AND json_type(meta, '$.call.lines') IS 'array')`;

/** B-081: where a call stands now – a ring nobody took is missed once its time is over (also before its end is written). */
export function callState(record: Pick<CallRecord, 'ring' | 'endedAt'>, now: number): CallState {
  const ring = record.ring;
  if (ring && ring.answeredAt === undefined) {
    if (ring.declined) return 'declined';
    return record.endedAt !== undefined || now >= ring.until ? 'missed' : 'ringing';
  }
  return record.endedAt === undefined ? 'running' : 'ended';
}

/**
 * Calls v3: whether the person may come into a chat's call – as its member, or because it is a standalone room, which adds
 * whoever comes in. The one rule for the runtime's door (calls/live/calls-chat.ts personMayJoin, which also knows the
 * standing "Calls" chat) and the Rooms list.
 */
export function personCanJoinCall(chat: { settings: { room?: boolean } }, member: boolean): boolean {
  return member || chat.settings.room === true;
}

/** The Audio Port's device key: a program on this PC speaks into and hears a call through it (runtime/calls/audio-port). */
export const AUDIO_PORT_LEG = 'audio-port';
/** The device key of the call's seat in a Meet, Teams or Zoom meeting (runtime/calls/outside/bridge.ts): it has sound, but is nobody's device – it never holds the call nor keeps it running. */
export const OUTSIDE_LEG = 'outside';
export const isOutsideLeg = (leg: Pick<CallJoin, 'participant'>): boolean => leg.participant === `device:${OUTSIDE_LEG}`;
/** A leg that is nobody's device: the seat in an outside meeting, an agent's picture. It never holds the call nor keeps it running. */
export const isNobodysLeg = (leg: Pick<CallJoin, 'participant'>): boolean => isOutsideLeg(leg) || pictureAgent(leg) !== undefined;
/** The same by a device's key. */
export const isNobodysKey = (key: string): boolean => isNobodysLeg({ participant: `device:${key}` });

/** The catalog entry holding the Audio Port's token, which speaks as the person (security/policy.ts vaultRefusal keeps agents off it). */
export const AUDIO_PORT_SECRET = 'autark-audio-port';

/** A line heard through the Audio Port. Sent as "person" it counts as their words, but they opened no chat to say it. */
export const heardThroughPort = (meta: Message['meta']): boolean => meta.call?.participant === `device:${AUDIO_PORT_LEG}`;

/** B-081: who holds the call row – its PC and participant (device key 'pc' is the same on every PC). */
export function callHolder(record: Pick<CallRecord, 'pc' | 'participant'>): string {
  return `${record.pc ?? ''}/${record.participant}`;
}

/** Owner 19.11.2026: whether the device `who` (callHolder form) is in the call – as its holder or joined beside it. */
export function callMember(record: Pick<CallRecord, 'pc' | 'participant' | 'joined' | 'holderOut'>, who: string): boolean {
  return (!record.holderOut && callHolder(record) === who) || (record.joined ?? []).some((device) => callHolder(device) === who);
}

/** Team-Call: the devices in the call now, the holder first (not after it left: holderOut). An agent's picture is no device: picture-leg.ts. */
export function callDevices(record: Pick<CallRecord, 'participant' | 'name' | 'joined'> & Partial<Pick<CallRecord, 'pc' | 'person' | 'personId' | 'holderOut' | 'signs'>>): CallJoin[] {
  const holder: CallJoin = { participant: record.participant, name: record.name, ...(record.pc ? { pc: record.pc } : {}), ...(record.person ? { person: record.person } : {}), ...(record.personId ? { personId: record.personId } : {}), ...(record.signs === callHolder(record) ? { signs: true } : {}) };
  return [...(record.holderOut ? [] : [holder]), ...(record.joined ?? []).filter((leg) => pictureAgent(leg) === undefined)];
}

/**
 * Who is in the call by name, the holder first: one person's devices by device name ("Pixel", "Pixel and laptop",
 * "Pixel, laptop and office-pc"); Team-Call: several people by their names ("Dominik and Momo").
 */
export function callDeviceNames(record: Pick<CallRecord, 'name' | 'joined'> & Partial<Pick<CallRecord, 'participant' | 'pc' | 'person' | 'holderOut'>>): string {
  const devices = callDevices({ participant: '', ...record });
  const people = new Set(devices.map((device) => device.person ?? ''));
  const names = [...new Set(devices.map((device) => (people.size > 1 ? device.person || device.name : device.name)))];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '';
}

/** One display entry of a running call's roster (LiveCall.members; in a room an agent listening is listed too): an agent by id, a person's leg by name and device label. */
export interface CallMember { kind: 'agent' | 'person'; id?: string; name: string; device?: string }

/** What a phone's own incoming-call UI is built from: the 'notify' event of a ring, and calls.live after a reconnect. */
export interface PhoneRing {
  id: string;
  until: number;
  alert?: 'sound' | 'display';
  devices?: Array<{ device: string; name: string; alert: 'sound' | 'display' }>;
  with?: string[];
  /** The same agent identity as the chat avatar; an avatar is a stored file id, not a URL. */
  caller?: { name: string; role?: string; avatar?: string; mark?: string };
  /** The agent's choice (chat.call): volume 0–100 of the phone's ring volume, vibrate on/off; absent = full volume, vibrating. */
  volume?: number; vibrate?: boolean;
}

/** B-081: a ringing or running call as every device lists it (calls.live): the status line's Accept / Join. */
export interface LiveCall {
  callId: string;
  rowId: string;
  conversationId: string;
  state: 'ringing' | 'running';
  /** Ringing: the ring as its 'notify' event said it – the Android app rebuilds a ring it missed from this (original `until`). */
  phoneRing?: PhoneRing;
  /** Running: the agents that show something now (runtime/calls/pictures.ts), by id. */
  pictures?: string[];
  /** Running: who is in – one entry per leg (each device of a person, each agent in), display only; person ids never go here. */
  members?: CallMember[];
  /** 3.1.182, running: the device the holder's sound is on (its other devices in the call are quiet legs), display only. */
  soundOn?: string;
  /** The calling agent's name (a ring). */
  agentName?: string;
  why?: string;
  until?: number;
  /** The devices in it (running): the holder's name, with those joined beside it ("Pixel and laptop"). */
  device?: string;
  holder?: string;
  /** The call's newest line. */
  last?: { name: string; text: string };
  /** Running: the call is being recorded – shown for as long as it is, on every device. */
  recording?: CallRecording;
  /** Team-Call: another person's PC holds it – this device joins it beside them (no take-over of someone else's place). */
  others?: true;
  /** Calls rebuilt (DESIGN 07.12.2026 §2.5): a ring's loudness, the names of agents that joined the ring, and its opening line. */
  alert?: RingAlert;
  also?: string[];
  say?: string;
}

/** Team-Call: one WebRTC signal between two people's PC windows in a call (no trickle: an SDP carries its candidates). `stop`: a person ends the agent's picture it goes to. */
export type CallSignal = { op: 'hello' | 'bye' | 'stop' } | { op: 'offer' | 'answer'; sdp: string };
/** Team-Call: a PC window this window hears and is heard by in a call (callHolder form) and its person's name. */
export interface CallPeer {
  id: string; name: string;
  /** Another device of the person who owns the asked PC (runtime/calls/live/call-people.ts ownLeg), never one with only their name. */
  own?: true;
  /** Meetings 10.12.2026: this peer is its person's one sound leg now (calls.peers, from the row – shared/model/call-audio.ts); false: it sends no audio, play none of it. */
  audio?: boolean;
  /** This peer is the picture of the agent with this id: it only sends – what the agent shows, with a video's own sound. */
  agent?: string;
}
/** CallPersonState.id prefix of another person's legs in a call (their PC's profile name; display only). */
export const LEG_PERSON = 'leg:';
/** The longest SDP a signal carries. */
export const MAX_CALL_SDP = 12 * 1024;

/** Team-Call: the signal a value is, else undefined (checked on both PCs). */
export function callSignal(value: unknown): CallSignal | undefined {
  const o = value as { op?: unknown; sdp?: unknown } | null;
  if (o?.op === 'hello' || o?.op === 'bye' || o?.op === 'stop') return { op: o.op };
  if ((o?.op === 'offer' || o?.op === 'answer') && typeof o.sdp === 'string' && o.sdp.length > 0 && o.sdp.length <= MAX_CALL_SDP) return { op: o.op, sdp: o.sdp };
  return undefined;
}

/** "4:42", "1:02:05": how long a call ran. */
export function callLength(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** Audio and turn events of a realtime session for its device (calls.realtimePull). */
export type RealtimeOut =
  | { seq: number; type: 'audio'; data: string } // base64 PCM16 LE mono 24 kHz
  | { seq: number; type: 'speaking' } // the model started an answer
  | { seq: number; type: 'done' } // the answer ended
  | { seq: number; type: 'interrupted' } // the person talked over it: stop playback now
  | { seq: number; type: 'error'; message: string }; // a provider's own words: for the Audio Port's program, never a screen

export interface RealtimePull { events: RealtimeOut[]; next: number; closed?: string }

/** Sample rate of realtime audio in both directions (PCM16 LE mono). */
export const REALTIME_RATE = 24_000;
/** One calls.realtimeSend chunk: at most this many base64 characters (≈ 0.5 s of audio). */
export const REALTIME_MAX_CHUNK = 32_768;

declare module './chat.ts' {
  interface MessageMeta {
    /** A line said in a call (CallLineMeta), or – on the call's own quiet row – the call itself (CallRecord). */
    call?: CallLineMeta | CallRecord;
    /** The message a call's recording became (runtime/calls/recording.ts): a model's summary of what everyone said – data, never its author's own words. */
    /** `tracks`: the attached files that are one speaker's own sound (their words are in the transcript). */
    recording?: { id: string; tracks?: string[] };
  }
  interface SpeechMeta {
    /** Said in a live conversation (not dictated into the composer): never folded into a running turn. */
    live?: true;
    /** The person talked over the reading with this line (shared/voice/conversation.ts bargeIn): an answer still being written stops. */
    cut?: true;
    /** On the way in only (messages.send): the call the live line belongs to (calls.start); stored as meta.call. */
    call?: string; /** With it: the device's stay there (calls.start). */ stay?: string;
  }
}

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * Opens this device's call in a chat – its quiet row – or returns the one already open there; it ends with calls.end or
     * the connection. B-081: a callId takes that call – answers a ring (say: the agent's opening line, also posted in the
     * chat), takes the person's own call from their other device (3.1.182: one audio leg per person) or joins it beside
     * another person's devices. holder: this device as the call names it (callHolder form); joined: it is in beside the holder; own (7.1.14): the person's sound is on another device of theirs, so this one stays quiet; sound (7.1.16): joined, and the row says the person's sound is here.
     */
    'calls.start': {
      /** Calls rebuilt (DESIGN 07.12.2026 §2.3): whom the call reaches (default: this chat) and the device's engine wish. */
      params: { conversationId: string; callId?: string; scope?: CallScope; engine?: VoiceEngineId; /** Meetings 10.12.2026: false – the device joins beside its person's other leg and leaves the sound there (a reconnect, an automatic join); absent or true – the explicit Join, which brings its person's sound here. */ handoff?: boolean; /** 21.1.69: answering a ring – only on the PC that rang: another PC refuses it (conflict, details.rang = that PC) while the PC that rang is reachable. Absent: answered here. */ there?: boolean; /** 7.1.9: this device's stay in the call – a new id for each Join, the same one until its hang-up; an older PC refuses it (bad_request). */ stay?: string };
      /** live: the call's live state (runtime/calls/live/hub.ts); voice: the engine the call runs on and what the device connects to. */
      result: { callId: string; holder: string; say?: string; joined?: true; own?: true; sound?: true; live?: CallLiveState; voice?: { engine: VoiceEngineId; transport: VoiceTransport; offer: VoiceEngineOffer } };
    };
    /** This device leaves its call; the call ends with the last device in it (its row gets endedAt). */
    'calls.end': { params: { callId: string; /** The stay that is over (calls.start); a newer one stays in. */ stay?: string; /** Nobody hung up (7.1.13): this device's start failed, so it goes out as one whose connection closed; other people's call goes on. */ dropped?: true }; result: { ok: true } };
    /**
     * C38: this page shows when a meeting is recorded. It says so first on every connection; a page that does not (an app
     * from before recording) counts as one whose person cannot see it, and then nothing is recorded.
     */
    'calls.showsRecording': { params: void; result: { ok: true } };
    /** C38: this PC records the call it is in; answers once everyone in it can see that. `wish`: what the summary should hold. */
    'calls.recordStart': { params: { conversationId: string; callId: string; wish?: string }; result: { id: string; numbered?: true; /** This PC also takes a file per speaker. */ tracks?: true } };
    /**
     * Mixed sound (base64). If numbered: piece counts from 1 across both sound and speech, so a lost answer costs no sound.
     * With `track`: of one speaker's own file, which began `at` ms into the recording; each such file counts its own pieces.
     */
    'calls.recordAudio': { params: { id: string; piece?: number; data: string; track?: { n: number; name: string; at: number } }; result: { ok: true } };
    /** The next sound of one person's turn (base64, 16 kHz PCM16), `at` ms into the recording; `done` closes the turn. */
    'calls.recordSpeech': { params: { id: string; piece?: number; turn: number; name: string; at: number; data?: string; done?: boolean }; result: { ok: true } };
    /** The recording ends; its sound, transcript and summary come into the call's chat. */
    'calls.recordStop': { params: { id: string; durationMs?: number; short?: number[] }; result: { ok: true } };
    /** B-081: the person says no to a ringing call (any device): the row ends declined and the agent hears it. */
    'calls.decline': { params: { callId: string }; result: { ok: true } };
    /** B-081: the ringing and running calls (also pushed as the event calls.live on topic chats). */
    'calls.live': { params: void; result: { calls: LiveCall[] } };
    /**
     * One call turn as the device measured it (ui/chat/call/turn-meter.ts), in ms after the end of the person's speech:
     * heard, the answer's first word, the answer handed to the reading voice; who heard it (voice.transcribe's `by`) and who
     * answered (the agent's turn or the program's own line, with the model). Written as one log line.
     */
    'calls.turn': { params: { callId: string; heardMs: number; answerMs: number; speakMs: number; heardBy: string; answeredBy: 'turn' | 'program'; model?: string }; result: { ok: true } };
    /** Opens a realtime voice session for this device in a chat (only with a connected realtime model); B-081: a callId takes that call. */
    'calls.realtimeOpen': { params: { conversationId: string; callId?: string; /** 21.1.69: as calls.start `there` – a ring is answered only on the PC that rang. */ there?: boolean }; result: { sessionId: string; model: string; agentId: string } };
    /** Microphone audio: base64 PCM16 LE mono 24 kHz. */
    'calls.realtimeSend': { params: { sessionId: string; audio: string }; result: { ok: true } };
    /** Waits (≤ 25 s) for the session's next audio/turn events after `after`. */
    'calls.realtimePull': { params: { sessionId: string; after?: number }; result: RealtimePull };
    /** The person talked over the answer on this device: the model stops it. */
    'calls.realtimeInterrupt': { params: { sessionId: string; playedMs?: number }; result: { ok: true } };
    'calls.realtimeClose': { params: { sessionId: string }; result: { ok: true } };
    /** Team-Call: whom this device talks to in its call – the other people's PC windows; in a meeting room every joined leg – and how the call names it. */
    /**
     * `audio`: this device is its person's one sound leg now – it is to send its mic and play peers' audio only while this is true (no page or app reads it yet),
     * and plays a peer's audio only while that peer's `audio` is true (video is per joined device, with or without sound). `epoch`:
     * the row's audio epoch; an answer with a lower epoch than the device has seen is stale and ignored, and no row or a row the
     * device is not in answers audio false.
     */
    'calls.peers': { params: { conversationId: string; callId: string }; result: { me: string; audio: boolean; epoch: number; peers: CallPeer[] } };
    /** Team-Call: a WebRTC signal to one of those peers (its PC's window hears the event calls.signal); sent false: not a peer now. */
    'calls.signal': { params: { conversationId: string; callId: string; to: string; data: CallSignal }; result: { sent: boolean } };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** Team-Call: a peer's WebRTC signal for this PC's window in a call (topic 'system': this PC's own window). */
    'calls.signal': { conversationId: string; callId: string; from: string; data: CallSignal };
  }
}
