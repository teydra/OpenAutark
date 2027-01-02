// A room's holder answers for exactly the person on the authenticated PC. A private question
// can come back only along the link that showed it. No list, no relaying and no history.
// Owns: these mesh reads and replies. Never: grants, membership or a call seat.

import { callDevices, callHolder, callState, isNobodysLeg } from '../../../shared/model/call.ts';
import { accessOf, inMeeting } from '../../../shared/model/meeting.ts';
import { roomEntry, roomMatching, type RoomAnswer, type RoomReply, type RoomTopic } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { DeviceMesh } from '../../devices/mesh.ts';
import { EVERY_LINK } from '../../devices/mesh-methods.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { linkOf, ownPc } from '../../devices/sync/home.ts';
import { realId } from '../../people/perspective.ts';
import { callRecordOf, ownerPersonId, personOfPc } from '../call-row.ts';
import { isOver, legStay } from '../stay.ts';
import { callLogOf } from '../wiring.ts';
import { grantRoom, roomStarter } from './admission.ts';
import { replyFor, topicFor } from './room.ts';

const METHOD = 'calls.roomPeer';
const WAIT = 4_000;
const bounded = (x: unknown, limit = 256): x is string => typeof x === 'string' && x.length <= limit && !!x.trim();
const answers: RoomAnswer[] = ['approved', 'pending', 'denied'];
const states: RoomTopic['state'][] = [...answers, 'ready', 'inside'];

/** Both ends must see the same ongoing call, link owners, audience and policy. A member's
 * PC stores 'human' for that member, 'owner' for the first CEO (sync/employee.ts). */
function scope(s: RuntimeServices, conversationId: string, callId: string, from?: string) {
  const numbers = s.numbers, repo = new DevicesRepo(s.db);
  const local = repo.self(), chat = s.chats.get(conversationId);
  if (!numbers || !local?.user || local.kind !== 'pc' || !chat || chat.archivedAt !== undefined
    || chat.settings.temporary || chat.settings.direct || chat.settings.source) return;
  const access = accessOf(chat.settings);
  if (!access) return;
  const row = callRecordOf(s, conversationId, callId);
  if (!row?.pc || row.id !== callId || !Number.isSafeInteger(row.startedAt) || callState(row, s.clock.now()) !== 'running') return;
  if (from !== undefined && row.pc !== local.id) return;
  const peer = repo.get(from ?? row.pc), link = linkOf(peer);
  if (!peer?.user || !link || !s.devices.online(peer.id)) return;
  for (const device of [local, peer]) {
    const known = numbers.deviceByRef(device.id);
    if (!known || known.removedAt !== undefined || known.user !== device.user || device.revokedAt !== undefined
      || device.status === 'revoked' || device.status === 'pairing') return;
  }
  const users = numbers.users();
  const me = users.find(u => u.n === local.user), other = users.find(u => u.n === peer.user);
  if (me?.kind !== 'human' || me.status !== 'active' || other?.kind !== 'human' || other.status !== 'active'
    || (link.kind === 'employee' && link.personId !== other.ref)) return;
  if (access === 'restricted') {
    const ref = (id: string) => me.role === 'member' ? realId(me.ref, id) : id;
    const settings = { ownOf: chat.settings.ownOf && ref(chat.settings.ownOf) };
    const people = s.chats.members(conversationId).filter(m => m.kind === 'human')
      .map(m => ({ memberId: ref(m.memberId), leftAt: m.leftAt }));
    if (!inMeeting(me.ref, settings, people) || !inMeeting(other.ref, settings, people)) return;
  }
  const [host, viewer] = from === undefined ? [peer, local] : [local, peer];
  const person = personOfPc(viewer), entry = roomEntry(chat), matching = roomMatching(chat);
  const inside = callDevices(row).some(leg => leg.personId === person && !isNobodysLeg(leg) && !isOver(row, legStay(row, leg)));
  // A second PC may act for the starter only while that same PC is in the call.
  // The holder checks its admitted row; the guest also checks its own live connection.
  const leg = person === roomStarter(row) && host.user === viewer.user && ownPc(s.db, peer)
    ? callDevices(row).find(d => d.pc === viewer.id && d.personId === person && !isNobodysLeg(d)
      && d.participant.startsWith('device:') && !isOver(row, legStay(row, d))
      && (from !== undefined || callLogOf(s)?.live(conversationId, callId, d.participant.slice('device:'.length)))) : undefined;
  // A consistency check, never an identity from the wire. Recalculate it after the wait too.
  const stamp = JSON.stringify([conversationId, chat.chatRef, callId, row.startedAt, callHolder(row), legStay(row, row),
    host.user, viewer.id, viewer.user, from === undefined ? [other.ref, me.ref] : [me.ref, other.ref], access, entry, matching,
    leg && [leg.participant, legStay(row, leg)]]);
  return { conversationId, callId, pc: peer.id, person, entry, matching, inside, stamp, approver: !!leg };
}

type Scope = NonNullable<ReturnType<typeof scope>>;

/** Project both on send and receive. A second PC without a live host leg sees no requests. */
function view(room: Scope, topic?: RoomTopic): RoomTopic | undefined {
  const { conversationId, callId, entry } = room;
  if (!topic || topic.conversationId !== conversationId || topic.callId !== callId || topic.entry !== entry
    || !states.includes(topic.state)) return;
  const out: RoomTopic = { conversationId, callId, entry, state: topic.state, requests: [] };
  if (room.approver && topic.state === 'inside' && Array.isArray(topic.requests)) {
    for (const r of topic.requests.slice(0, 128)) {
      if (bounded(r?.requestId) && bounded(r.name) && (r.kind === 'agent' || r.kind === 'person')) {
        out.requests.push({ kind: r.kind, requestId: r.requestId, name: r.name });
      }
    }
  }
  if (room.matching && bounded(topic.offer, 2000)) out.offer = topic.offer;
  if (room.matching && room.inside && topic.canMatch === true) out.canMatch = true;
  const q = topic.question;
  if (room.inside && topic.state === 'inside' && q && bounded(q.id) && bounded(q.name) && bounded(q.text, 600)) {
    out.question = { id: q.id, name: q.name, text: q.text };
  }
  return out;
}

const decision = (action: RoomReply['action']) => action === 'allow' || action === 'deny';

function personal(input: unknown): RoomReply | undefined {
  const { action, requestId, text } = (input ?? {}) as RoomReply;
  if (action === 'request' || action === 'decline') return { action };
  if (!bounded(requestId)) return;
  if (action === 'busy' || decision(action)) return { action, requestId };
  if (action === 'answer' && bounded(text, 2000)) return { action, requestId, text };
}

type Response = { stamp: string; topic?: RoomTopic; answer?: RoomAnswer };

export function registerRoomPeer(s: RuntimeServices): void {
  const mesh = s.devices as Partial<DeviceMesh> | undefined;
  if (typeof mesh?.register !== 'function') return;
  const rates = new Map<string, { at: number; count: number }>();
  mesh.register(METHOD, async (params, from, signal): Promise<Response | null> => {
    try {
      if (!from || signal.aborted || whileHere(s.db).aborted) return null;
      const now = s.clock.now();
      let rate = rates.get(from);
      if (!rate || now - rate.at >= 1000 || now < rate.at) rates.set(from, rate = { at: now, count: 0 });
      if (++rate.count > 48) return null;
      const { conversationId, callId, stamp, op, reply } = (params ?? {}) as Record<string, unknown>;
      if (!bounded(conversationId) || !bounded(callId) || !bounded(stamp, 2048)) return null;
      const room = scope(s, conversationId, callId, from);
      if (!room || room.stamp !== stamp) return null;
      const args = [s, conversationId, callId, room.person] as const;
      const topic = view(room, topicFor(...args, from));
      if (!topic) return null;
      if (op === 'read') return { stamp, topic };
      const choice = op === 'reply' && personal(reply);
      if (!choice) return null;
      if (decision(choice.action)) {
        if (!topic.requests.some(r => r.requestId === choice.requestId)) return null;
      } else if (choice.requestId && choice.requestId !== topic.question?.id) return null;
      return { stamp, answer: replyFor(...args, choice, from) };
    } catch { return null; }
  }, EVERY_LINK);
}

// Keep no question text here. The exact card and call must still belong to the same holder
// before an answer goes on the wire, even when the row has moved to another PC since the read.
type Shown = { id: string; stamp: string; until: number };
const cards = new WeakMap<RuntimeServices, Map<string, Shown>>();
const reads = new WeakMap<RuntimeServices, Map<string, Scope>>();

async function exchange(s: RuntimeServices, conversationId: string, callId: string, choice?: RoomReply) {
  const key = JSON.stringify([conversationId, callId]);
  let pending = reads.get(s);
  if (!pending) reads.set(s, pending = new Map());
  let room: Scope | undefined;
  try {
    const here = whileHere(s.db);
    if (here.aborted) return;
    room = scope(s, conversationId, callId);
    if (!room) return;
    const { pc, stamp, person } = room;
    const now = s.clock.now();
    const seen = cards.get(s) ?? new Map<string, Shown>();
    cards.set(s, seen);
    if (choice && decision(choice.action)) {
      if (!room.approver) return;
    } else if (choice?.requestId) {
      const shown = seen.get(key);
      if (!room.inside || shown?.stamp !== stamp || shown.id !== choice.requestId || shown.until <= now) return;
    }
    // A reply supersedes any read already on its way back.
    if (choice) pending.delete(key);
    else pending.set(key, room);
    const params = { conversationId, callId, stamp, ...(choice ? { op: 'reply', reply: choice } : { op: 'read' }) };
    const result = await s.devices.call(pc, METHOD, params, here, WAIT) as Response | null;
    if (here.aborted || result?.stamp !== stamp || s.clock.now() - now >= WAIT || (!choice && pending.get(key) !== room)) return;
    const current = scope(s, conversationId, callId);
    if (current?.stamp !== stamp || current.person !== person || ownerPersonId(s) !== person) return;
    const topic = !choice ? view(current, result.topic) : undefined;
    const answer = choice && result.answer && answers.includes(result.answer) ? result.answer : undefined;
    if (current.entry === 'ask' && (topic?.state === 'approved' || (choice?.action === 'request' && answer === 'approved'))) {
      grantRoom(s, conversationId, callId, 'person', person);
    }
    if (topic?.question) {
      seen.set(key, { id: topic.question.id, stamp, until: s.clock.now() + 90_000 });
      if (seen.size > 64) seen.delete(seen.keys().next().value!);
    } else if (topic || (choice?.requestId && answer && seen.get(key)?.id === choice.requestId)) seen.delete(key);
    return { topic, answer };
  } catch { return; }
  finally { if (pending.get(key) === room) pending.delete(key); }
}

export async function peerTopic(s: RuntimeServices, conversationId: string, callId: string): Promise<RoomTopic | undefined> {
  return (await exchange(s, conversationId, callId))?.topic;
}

export async function peerReply(s: RuntimeServices, conversationId: string, callId: string, reply: RoomReply): Promise<RoomAnswer> {
  const choice = personal(reply);
  if (!choice) return 'denied';
  return (await exchange(s, conversationId, callId, choice))?.answer ?? 'denied';
}
