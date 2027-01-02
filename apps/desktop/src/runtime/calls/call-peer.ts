// A call between people on their own PCs goes over the mesh link of those PCs (devices/mesh.ts – the pinned channel, direct or through the meeting server). One peer method 'calls.peer':
//   ring   – pickup, decline or hangup on a member’s device, returned to the calling PC.
//   note   – a device of the sending PC joined or left a call this PC holds (call-log.ts note). The sync of an employee's
//            PC takes only the person's own lines back, so the join note travels this way; it is stored here as the same
//            quiet note, and the row's devices follow it (call-log.ts noted). A device's recording start and stop too.
//   signal – a WebRTC signal (shared/model/call.ts CallSignal) for one device of this PC, emitted as the event calls.signal.
// calls.peers names whom a device talks to. In a call (not a room): this PC's window and the PC windows of the other people
// – never another window of this person. In a meeting room: every joined device leg of the room
// – PC windows and phones, also another device of the same person (video goes to all of them; audio is one device per
// person, the handoff in call-log.ts – the page never plays audio between one person's own legs). An agent's picture
// (pictures.ts) is a leg of the PC the agent works on and is sent, in every kind of call, to every device of the people in it, phones
// too; two pictures never talk to each other. calls.signal goes only to the exact leg `to`. Each PC is the authority for its own legs (CallLog.live), the row copy for the others'. The
// receiving PC checks that the sending PC is the device's PC, the call runs here in that chat, and an employee is a member
// of that chat. Audio never passes here: it goes straight between the devices (ui/chat/call/people-audio.ts).
// On a phone call the AI's leg (the Audio Port's, app/owner-on-call.ts) is a peer too, for the devices of the person whose phone it is.
// calls.peers also says whose audio is live (`audio`, read from the row – shared/model/call-audio.ts): a device sends and
// plays audio only while its own `audio` is true, and plays a peer's only while that peer's `audio` is true (no page or app reads it yet).
// Owns: that method, the peers and who counts as another person. Never: audio or arbitrary employee row edits.

import { WorkforceError } from '../../shared/errors.ts';
import { callDevices, callHolder, callMember, callSignal, callState, isNobodysLeg, isPortLeg, type CallJoin, type CallPeer, type CallRecord, type CallSignal } from '../../shared/model/call.ts';
import { pictureAgent, pictureLegs } from '../../shared/model/picture-leg.ts';
import type { ConversationSettings, Message } from '../../shared/model/chat.ts';
import { parseStamp } from '../../shared/stamp.ts';
import type { OwnDeps } from '../chat/own-pair.ts';
import type { RuntimeServices } from '../contracts.ts';
import { EVERY_LINK } from '../devices/mesh-methods.ts';
import { ceoReads } from '../devices/sync/co-ceo.ts';
import { isSeat, links, onEmployeePc, ownRow, rowPerson, syncedFrom } from '../devices/sync/home.ts';
import { deviceRow } from '../numbers/store.ts';
import { membership } from '../people/access.ts';
import { invited } from '../chat/own-pair.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { inMeeting, isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { roomEntry } from '../../shared/model/room-topics.ts';
import { OWNER_ALIAS } from '../../shared/model/people.ts';
import { audioEpoch, audioLegs } from '../../shared/model/call-audio.ts';
import { ownerHere, ownLeg, type LegOwner } from './live/call-people.ts';
import { isRoomChat as isRoom, personMayJoin } from './live/calls-chat.ts';
import type { CallLog } from './call-log.ts';
import { admittedNote } from './topics/admission.ts';
import { writeCallRow, callRecordOf, callRowId, deviceNote, notedDevice, personOfPc, quiet, recordingNote, thisPc, type AudioHandoff, type RecordingNote } from './call-row.ts';

export const PEER_METHOD = 'calls.peer';
/** How long a note or signal may take to reach the other PC. */
const SEND_MS = 5_000;
/** At most this many device legs one linked PC adds to one call (a PC window, a phone, a second window …), and as many pictures of agents – each leg is a peer connection for everyone in the room. */
export const LEGS_PER_PC = 4;

/** The PC `pc` is another person's: an employee's PC here, or the employer's PC on an employee's seat (not one of my own PCs). */
export function otherPerson(s: Pick<RuntimeServices, 'db'>, pc: string): boolean {
  return quiet(() => links(s.db).some(({ record, link }) => record.id === pc && link.kind !== 'ceo'), false);
}

/**
 * Whether the person `ref` has a row in a restricted meeting. On a member's seat (`seat`) `human` is the member, so the
 * company's CEO has to be in by their own row ('owner' there).
 */
function invitedByRow(s: Pick<RuntimeServices, 'chats'>, conversationId: string, settings: ConversationSettings, ref: string, seat: boolean): boolean {
  const rows = quiet(() => s.chats.members(conversationId), []).filter((member) => member.leftAt === undefined);
  if (!seat) return inMeeting(ref, settings, rows);
  const them = ref !== HUMAN_ID ? ref : OWNER_ALIAS, owner = settings.ownOf ?? OWNER_ALIAS;
  return rows.some((member) => (member.memberId === OWNER_ALIAS ? owner : member.memberId) === them);
}

/** A restricted meeting this PC's person lost, or that was archived: nothing is sent or taken for it any more. */
export function lost(s: RuntimeServices, conversationId: string): boolean {
  const chat = quiet(() => s.chats.get(conversationId), undefined);
  return !!chat && isRestricted(chat.settings) && (chat.archivedAt !== undefined || !invited(s, chat.settings, s.chats.members(conversationId)));
}

/** The picture of an agent who is no longer in a restricted meeting, though the call's row still names it. */
function goneAgent(s: RuntimeServices, conversationId: string, agent: string | undefined): boolean {
  const chat = agent ? quiet(() => s.chats.get(conversationId), undefined) : undefined;
  return !!chat && isRestricted(chat.settings) && !s.chats.members(conversationId).some((member) => member.memberId === agent && member.leftAt === undefined);
}

/**
 * Whether the person of the PC `pc` may take part in a call of this chat: always this PC's own; a member of the company in their
 * chats and in a room (it adds them, calls-chat.ts personMayJoin); another CEO in the chats they read (co-ceo.ts) and in a room.
 * An invite-only meeting: invited people only, on their own PCs as on every other.
 */
export function takesPart(s: Pick<RuntimeServices, 'db' | 'chats'> & OwnDeps & Partial<Pick<RuntimeServices, 'people'>>, conversationId: string, pc: string | undefined, admittedJoin = false): boolean {
  if (!pc || pc === thisPc(s)) return true;
  const link = quiet(() => links(s.db).find(({ record }) => record.id === pc)?.link, undefined);
  if (link?.kind === 'employee' && s.people && s.people.get(link.personId)?.status !== 'active') return false;
  const chat = quiet(() => s.chats.get(conversationId), undefined);
  if (link?.kind === 'employee') {
    if (quiet(() => membership(s.db, link.personId, conversationId), undefined) !== undefined) return true;
    // personMayJoin adds a member. A signal, leave or agent picture is not admission.
    if (!admittedJoin && chat?.settings && roomEntry(chat) === 'ask') return false;
    return personMayJoin(s, conversationId, link.personId) === undefined;
  }
  const restricted = !!chat && isRestricted(chat.settings);
  // A colleague's or a removed PC has no link: only its own person's invitation counts, not ownRow's one-CEO answer.
  if (restricted && !link) {
    const person = rowPerson(s.db, pc);
    return person !== undefined && !pcLeft(s, pc) && invitedByRow(s, conversationId, chat.settings, person, isSeat(s.db));
  }
  if (link?.kind === 'employer') return !restricted || invitedByRow(s, conversationId, chat.settings, rowPerson(s.db, pc) ?? HUMAN_ID, true);
  if (ownRow(s.db, pc)) return !restricted || invited(s, chat.settings, quiet(() => s.chats.members(conversationId), []));
  const person = rowPerson(s.db, pc);
  return person !== undefined && (isRoom(s, conversationId) || ceoReads(s, person, conversationId));
}

/**
 * The join, leave or recording a stored line tells about a call that runs here, else undefined. A line that came by the sync
 * is history: it moves a call only for a leg its sender speaks for – its own, or one of the same person's other devices; my own
 * other PC also for an employee's linked here, who told it there while the call moved to this PC (servePeer): that line it
 * wrote itself –, and whose leg that is says the PC's own record, as with a note told directly. A line somebody else's PC
 * wrote is only passed on: its own PC brings it.
 */
export function notedHere(s: Pick<RuntimeServices, 'db'>, message: Message): ReturnType<typeof notedDevice> {
  const noted = notedDevice(message);
  const from = noted && syncedFrom.get(message);
  if (!noted || !from) return noted;
  const { pc } = noted.device, made = parseStamp(message.id), maker = made && deviceRow(s.db, 'n', made.device); // each PC stamps what it writes
  const mine = ownRow(s.db, from), ours = mine && maker !== undefined && ownRow(s.db, maker.id);
  if (maker?.user !== undefined && !ours && maker.user !== deviceRow(s.db, 'id', from)?.user) return undefined;
  if (mine && (!pc || pc === thisPc(s) || ownRow(s.db, pc))) return noted;
  const person = rowPerson(s.db, from);
  if (!pc || (pc !== from && !(ours && onEmployeePc(s.db, pc)) && (!person || rowPerson(s.db, pc) !== person))) return undefined;
  return { ...noted, device: { ...noted.device, personId: personOfPc({ id: pc, user: deviceRow(s.db, 'id', pc)?.user }) } };
}

/** The PC `pc` left the company (a PC without a link here did not). */
export const pcLeft = (s: Pick<RuntimeServices, 'db'>, pc: string | undefined): boolean => pc !== undefined && deviceRow(s.db, 'id', pc)?.removedAt !== undefined;

/** Whether a note does something to the call of `record`: a leave or a recording of a leg that is in it, a join of who may take part – by a PC of the company: a join from before its PC left can come here late (5.1.33). */
export function noteCounts(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, record: CallRecord | undefined, noted: NonNullable<ReturnType<typeof notedDevice>>): boolean {
  if (!record) return false;
  // CallLog.noted already checked admission for the synced join.
  return callMember(record, callHolder(noted.device)) || (!noted.left && !noted.recording && !pcLeft(s, noted.device.pc)
    && takesPart(s, conversationId, noted.device.pc, !isNobodysLeg(noted.device)));
}

/** The running call `callId` of the chat as this PC reads it, else undefined. */
export function runningHere(s: RuntimeServices, conversationId: string, callId: string): CallRecord | undefined {
  const record = callRecordOf(s, conversationId, callId);
  return record && callState(record, s.clock.now()) === 'running' ? record : undefined;
}

/** A join or leave of a device here for a call another person's PC (`pc`) holds goes there by the mesh; false: it is written here. */
export function noteByPeer(s: RuntimeServices, pc: string | undefined, conversationId: string, callId: string, device: CallJoin, left: boolean, hungUp = false, handoff?: AudioHandoff, recording?: RecordingNote): boolean {
  if (!pc || pc === thisPc(s) || !otherPerson(s, pc)) return false;
  void Promise.resolve().then(() => s.devices.call(pc, PEER_METHOD, { op: 'note', conversationId, callId, device, left, ...(hungUp ? { hungUp } : {}), ...(handoff ? { handoff } : {}), ...(recording ? { recording } : {}) }, undefined, SEND_MS))
    .catch((error: unknown) => s.log.warn('call note did not reach the PC holding the call', { callId, error: String(error) }));
  return true;
}

/** A recording's start or stop on a device here goes to the PC holding the call: by the mesh, else as a note in the chat (synced). */
export function recordingToHolder(s: RuntimeServices, pc: string | undefined, conversationId: string, callId: string, device: CallJoin, recording: RecordingNote): void {
  if (!noteByPeer(s, pc, conversationId, callId, device, false, false, undefined, recording)) s.chats.send(recordingNote(conversationId, callId, device, recording));
}

/** A device leg that can hold a room peer connection (not the Audio Port: only a phone call's answers WebRTC, lineAndOwner). */
export const roomLeg = (device: CallJoin): boolean => !!device.pc && device.participant.startsWith('device:') && device.participant !== 'device:' && !isPortLeg(device);

/** This PC's own legs, as its CallLog holds them; the RPC handlers and wiring.ts pass it. */
export type LiveLegs = Pick<CallLog, 'live'>;
/** The leg `who` of this PC is in the call by its own connection. */
function liveHere(log: LiveLegs, conversationId: string, callId: string, who: string): boolean {
  return log.live(conversationId, callId, who.slice(who.indexOf('/device:') + '/device:'.length));
}

/** A company room or a restricted meeting: every two legs in its call see and hear each other. */
const meets = (s: RuntimeServices, conversationId: string): boolean => quiet(() => isMeeting(s.chats.get(conversationId)?.settings ?? {}), false);

/**
 * Whether the leg `deviceKey` of this PC and `device` talk to each other: an agent's picture with every device that can show it, in any
 * kind of call; else in a room every two legs, in a call this PC's window and the PC windows of the other people.
 */
function linked(s: RuntimeServices, room: boolean, deviceKey: string, device: CallJoin): boolean {
  const pictures = [{ participant: `device:${deviceKey}` }, device].filter((leg) => pictureAgent(leg)).length;
  if (room || pictures) return pictures < 2 && roomLeg(device);
  return deviceKey === 'pc' && device.participant === 'device:pc' && !!device.pc && otherPerson(s, device.pc);
}

/** One of two legs is the Audio Port's: they talk only on a phone call, and only the devices of the person whose phone it is. */
function lineAndOwner(s: RuntimeServices, conversationId: string, one: CallJoin, two: CallJoin, owner: LegOwner): boolean {
  return !!quiet(() => s.chats.get(conversationId)?.settings.source, undefined) && roomLeg(isPortLeg(one) ? two : one) && ownLeg(one, owner) && ownLeg(two, owner);
}

/** Whom the device `deviceKey` of this PC hears and sees in its call (linked, lineAndOwner). */
export function callPeers(s: RuntimeServices, conversationId: string, callId: string, deviceKey: string, log: LiveLegs): { me: string; audio: boolean; epoch: number; peers: CallPeer[] } {
  const pc = thisPc(s);
  const me = callHolder({ ...(pc ? { pc } : {}), participant: `device:${deviceKey}` });
  const record = runningHere(s, conversationId, callId);
  if (!record || !callMember(record, me) || !liveHere(log, conversationId, callId, me)) return { me, audio: false, epoch: 0, peers: [] }; // no row, no sound: the device keeps its mic and playback off
  // A membership change can reach us before the running call's row changes. Do not reconnect
  // a former invitee's devices from that row, or keep playing on a device that lost the meeting.
  const chat = quiet(() => s.chats.get(conversationId), undefined);
  const restricted = !!chat && isRestricted(chat.settings);
  if (lost(s, conversationId) || goneAgent(s, conversationId, pictureAgent({ participant: `device:${deviceKey}` }))) return { me, audio: false, epoch: 0, peers: [] };
  const allowed = new Map<string, boolean>();
  const sound = new Set([...audioLegs(record), ...pictureLegs(record).map(callHolder)]); // what a picture plays is always heard
  const heard = { me, audio: sound.has(me), epoch: audioEpoch(record) };
  const room = !!chat && isMeeting(chat.settings);
  const owner = ownerHere(s), mine = callDevices(record).find((device) => callHolder(device) === me);
  const peers = new Map<string, CallPeer>();
  for (const device of [...callDevices(record), ...pictureLegs(record)]) {
    const id = callHolder(device), agent = pictureAgent(device), port = isPortLeg(device);
    if (id === me || !(mine && (port || isPortLeg(mine)) ? lineAndOwner(s, conversationId, mine, device, owner) : linked(s, room, deviceKey, device)) || goneAgent(s, conversationId, agent) || (device.pc === pc && !liveHere(log, conversationId, callId, id))) continue;
    if (restricted && device.pc && device.pc !== pc) {
      if (!allowed.has(device.pc)) allowed.set(device.pc, takesPart(s, conversationId, device.pc));
      if (!allowed.get(device.pc)) continue;
    }
    peers.set(id, { id, name: port ? device.name : device.person || device.name, ...(!port && ownLeg(device, owner) ? { own: true as const } : {}), audio: sound.has(id), ...(agent ? { agent } : {}) });
  }
  return { ...heard, peers: [...peers.values()] };
}

/** A signal of this PC's window to one of its peers; false when `to` is no peer now or its PC did not take it. */
export async function sendSignal(s: RuntimeServices, conversationId: string, callId: string, deviceKey: string, to: string, data: CallSignal, log: LiveLegs): Promise<boolean> {
  const { me, peers } = callPeers(s, conversationId, callId, deviceKey, log);
  if (!peers.some((peer) => peer.id === to)) return false;
  if (to.slice(0, to.indexOf('/')) === thisPc(s)) { // callPeers checked `to` is a live leg here
    s.bus.emit('calls.signal', { conversationId, callId, from: me, to, data });
    return true;
  }
  try {
    await s.devices.call(to.slice(0, to.indexOf('/')), PEER_METHOD, { op: 'signal', conversationId, callId, from: me, to, data }, undefined, SEND_MS);
    return true;
  } catch (error) {
    s.log.info('call signal not delivered', { callId, op: data.op, error: String(error).slice(0, 120) });
    return false;
  }
}

// An employee's system rows never sync back. Report only the call transition, not the row or its contents.
export function sendRingReply(s: RuntimeServices, conversationId: string, record: CallRecord, data: 'running' | 'ended' | 'declined'): void {
  const pc = record.ring?.callerPc;
  if (!pc || !otherPerson(s, pc)) return;
  void s.devices.call(pc, PEER_METHOD, { op: 'ring', conversationId, callId: record.id, data, device: record.participant.slice(7), signs: record.signs === callHolder(record) }, undefined, SEND_MS)
    .catch((error: unknown) => s.log.warn('call reply did not reach caller', { callId: record.id, error: String(error) }));
}

interface PeerParams { op?: unknown; conversationId?: unknown; callId?: unknown; device?: unknown; left?: unknown; hungUp?: unknown; handoff?: unknown; recording?: unknown; signs?: unknown; from?: unknown; to?: unknown; data?: unknown }

/** 'calls.peer' from the linked PC `from` (see the header). */
export function servePeer(s: RuntimeServices, params: unknown, from: string, log: LiveLegs): { ok: true } {
  const o = (params ?? {}) as PeerParams;
  if (typeof o.conversationId !== 'string' || typeof o.callId !== 'string') throw new WorkforceError('bad_request', 'A call and its chat are needed.');
  const record = o.op === 'ring' ? undefined : runningHere(s, o.conversationId, o.callId);
  if (!record && o.op !== 'ring') throw new WorkforceError('not_found', 'That call does not run here.');
  const peer = quiet(() => links(s.db).find(({ record }) => record.id === from), undefined);
  const link = peer?.link;
  if (o.op !== 'note' && !takesPart(s, o.conversationId, from)) throw new WorkforceError('forbidden', 'That person is not in this chat.');
  const pc = thisPc(s);
  if (o.op === 'ring') {
    const row = callRowId(s, o.conversationId, o.callId);
    if (!row || !pc || link?.kind !== 'employee' || !peer) throw new WorkforceError('forbidden', 'Not a call to this member.');
    const now = s.clock.now();
    const replied = writeCallRow(s, row, (call) => {
      const ring = call.ring;
      if (ring?.callerPc !== pc || !ring.devices) return call;
      const state = callState(call, now);
      if (state === 'running' && call.pc === from && o.data === 'ended') return { ...call, endedAt: now };
      if (state !== 'ringing') return call;
      const own = (id: string) => id === from || (peer.record.user !== undefined && s.numbers?.deviceByRef(id)?.user === peer.record.user);
      if (o.data === 'declined' && ring.devices.some(own)) return { ...call, endedAt: now, ring: { ...ring, declined: { at: now, name: peer.record.name } } };
      const device = o.device === 'pc' ? from : o.device;
      if ((o.data !== 'running' && o.data !== 'ended') || typeof device !== 'string' || !ring.devices.includes(device) || !own(device)) return call;
      return { ...call, pc: from, participant: `device:${o.device}`, name: peer.record.name, personId: personOfPc(peer.record), signs: o.signs === true ? callHolder({ pc: from, participant: `device:${o.device}` }) : undefined,
        ring: { ...ring, answeredAt: now }, ...(o.data === 'ended' ? { endedAt: now } : {}) };
    });
    if (!replied) throw new WorkforceError('not_found', 'That call does not run here.');
    return { ok: true };
  }
  if (!record) throw new WorkforceError('not_found', 'That call does not run here.');
  if (o.op === 'note') {
    const noted = notedDevice({ kind: 'status', meta: { status: { type: 'note', text: '', details: { callId: o.callId, device: o.device, left: o.left, hungUp: o.hungUp, handoff: o.handoff, recording: o.recording } } } } as unknown as Message);
    if (!noted || noted.device.pc !== from || record.pc !== pc) throw new WorkforceError('forbidden', 'Only the device\'s own PC tells its join, to the PC holding the call.');
    const agent = pictureAgent(noted.device), joins = !noted.left || (noted.hungUp && noted.device.next !== undefined); // a device that moved is in by its leave too
    if (agent && joins && ![...(record.present ?? []), ...(record.listening ?? [])].includes(agent)) throw new WorkforceError('forbidden', 'Only an agent in the call has a picture there.');
    const fromPc = (agent ? pictureLegs(record) : callDevices(record)).filter((device) => device.pc === from && device.participant.startsWith('device:'));
    if (joins && !fromPc.some((device) => callHolder(device) === callHolder(noted.device)) && fromPc.length >= LEGS_PER_PC) throw new WorkforceError('forbidden', `One PC adds at most ${LEGS_PER_PC} devices to a call.`);
    const device: CallJoin = { ...noted.device, personId: personOfPc(peer?.record ?? { id: from }) }; // the person comes from that PC's record (the id its own calls use), never from the note: a PC tells only its own people's legs
    if (isNobodysLeg(device)) delete device.personId;
    if (noted.recording && !callMember(record, callHolder(device))) throw new WorkforceError('forbidden', 'Only a device in the call records it.');
    if ((!noted.left || device.next) && !admittedNote(s, o.conversationId, o.callId, record, device)) throw new WorkforceError('forbidden', 'Ask to join this meeting first.');
    if (!takesPart(s, o.conversationId, from, joins && !noted.recording && !isNobodysLeg(device))) throw new WorkforceError('forbidden', 'That person is not in this chat.');
    s.chats.send(noted.recording ? recordingNote(o.conversationId, o.callId, device, noted.recording) : deviceNote(o.conversationId, o.callId, device, noted.left, noted.hungUp, noted.handoff));
    return { ok: true };
  }
  const data = o.op === 'signal' ? callSignal(o.data) : undefined;
  if (!data || typeof o.from !== 'string' || typeof o.to !== 'string' || !o.from.startsWith(`${from}/`)) throw new WorkforceError('bad_request', 'Not a call signal for this PC.');
  const chatId = o.conversationId;
  const agents = [o.from, o.to].map((id) => pictureAgent({ participant: id.slice(id.indexOf('/') + 1) }));
  if (lost(s, chatId) || agents.some((agent) => goneAgent(s, chatId, agent))) throw new WorkforceError('forbidden', 'This meeting is closed to one of the two.');
  const pictures = agents.filter(Boolean).length;
  if (pictures || meets(s, o.conversationId)) {
    const legs = [...callDevices(record), ...pictureLegs(record)];
    const one = legs.find((leg) => callHolder(leg) === o.from), two = legs.find((leg) => callHolder(leg) === o.to);
    const talk = one && two && (isPortLeg(one) || isPortLeg(two) ? lineAndOwner(s, o.conversationId, one, two, ownerHere(s)) : roomLeg(one) && roomLeg(two));
    if (!pc || pictures > 1 || !o.to.startsWith(`${pc}/`) || o.from === o.to || !talk || !liveHere(log, o.conversationId, o.callId, o.to)) throw new WorkforceError('forbidden', 'Both devices must be in the running call.');
  } else if (o.to !== callHolder({ ...(pc ? { pc } : {}), participant: 'device:pc' })) {
    throw new WorkforceError('bad_request', 'Not a call signal for this PC.');
  }
  s.bus.emit('calls.signal', { conversationId: o.conversationId, callId: o.callId, from: o.from, to: o.to, data });
  return { ok: true };
}

/** Opens 'calls.peer' to every link kind on the mesh (a fake without a registry: nothing). */
export function registerCallPeer(s: RuntimeServices, log: LiveLegs): void {
  const mesh = s.devices as unknown as { register?: (method: string, handler: (params: unknown, from: string) => Promise<unknown>, kinds?: readonly string[]) => void } | undefined;
  if (typeof mesh?.register !== 'function') return;
  mesh.register(PEER_METHOD, async (params, from) => servePeer(s, params, from, log), EVERY_LINK);
}
