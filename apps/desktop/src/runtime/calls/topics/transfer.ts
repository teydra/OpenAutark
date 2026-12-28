// The new PC opens with no implicit grants. Once the old PC sees the take,
// it sends the seats it still holds, before its log closes them. A stale copy
// of the roster, a call line or the nonce alone can never approve anyone.
// Owns: a single-use notice between two PCs of one person. Never: joins a chat.

import { randomUUID } from 'node:crypto';
import { SYSTEM_ID } from '../../../shared/ids.ts';
import { callHolder, callState, type CallRecord } from '../../../shared/model/call.ts';
import type { Message } from '../../../shared/model/chat.ts';
import { canMatchRoom, roomEntry } from '../../../shared/model/room-topics.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { DeviceMesh } from '../../devices/mesh.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { ownPc, syncedFrom } from '../../devices/sync/home.ts';
import type { CallLog } from '../call-log.ts';
import { personOfPc, quiet, thisPc } from '../call-row.ts';
import { callHub } from '../live/hub-of.ts';
import { granted, grantRoom, roomStarter } from './admission.ts';
import { alreadyOffered, holdOffers, skipPriorOffers } from './offers.ts';
import { roomRoster } from './roster.ts';

const METHOD = 'calls.roomTransfer';
type Take = { chat: string; ref: string; from: string; person: string; nonce: string; holder: string; at: number; until: number };
type Seat = { id: string; role: 'in' | 'listening' };
const waiting = new WeakMap<RuntimeServices, Map<string, Take>>();

function sameOwner(s: RuntimeServices, pc: string, person: string) {
  const repo = new DevicesRepo(s.db), self = repo.self(), other = repo.get(pc);
  return !!self?.user && self.kind === 'pc' && self.revokedAt === undefined && self.status !== 'revoked'
    && ownPc(s.db, other) && other.user === self.user && personOfPc(self) === person;
}

const system = (row: Message) => row.authorKind === 'system' && row.authorId === SYSTEM_ID && row.kind === 'status' && row.silent;
const active = (s: RuntimeServices, record: CallRecord) => !record.holderOut && callState(record, s.clock.now()) === 'running';

/** Only the explicit take path can create a receiver. Answering a ring and
 * switching microphones on one PC don't need a new copy of the grants. */
export function prepareTransfer(s: RuntimeServices, row: Message, prior: CallRecord, next: CallRecord): void {
  delete next.roomTake;
  const takes = waiting.get(s);
  if (!takes) return;
  takes.delete(prior.id);
  quiet(() => {
    const from = prior.pc, person = roomStarter(prior), chat = row.conversationId;
    if (!from || !person || from === next.pc || !system(row) || !active(s, prior)
      || roomStarter(next) !== person || next.pc !== thisPc(s) || !sameOwner(s, from, person)) return;
    const room = s.chats.get(chat);
    if (!room?.chatRef || (roomEntry(room) !== 'ask' && !canMatchRoom(room.settings))) return;
    const nonce = randomUUID(), until = s.clock.now() + 15_000;
    if (canMatchRoom(room.settings)) holdOffers(s, prior.id);
    takes.set(prior.id, { chat, ref: room.chatRef, from, person, nonce, holder: callHolder(next),
      at: prior.startedAt, until });
    next.roomTake = nonce;
  }, undefined);
}

/** Snapshot the outgoing hub, not the incoming row (its roster may already be empty). */
export function sendTransfer(s: RuntimeServices, row: Message, next: CallRecord, person?: string): void {
  if (!next.roomTake || !person) return;
  quiet(() => {
    const to = next.pc, chat = row.conversationId, call = next.id;
    if (!to || syncedFrom.get(row) !== to || !system(row) || !active(s, next) || roomStarter(next) !== person
      || !sameOwner(s, to, person) || typeof next.roomTake !== 'string' || next.roomTake.length !== 36) return;
    const room = s.chats.get(chat), live = callHub(s)?.state(call);
    if (!room?.chatRef || live?.conversationId !== chat || live.state !== 'running'
      || live.startedAt !== next.startedAt) return;
    const roster = roomRoster(s, chat, undefined, { admission: true });
    if (!roster.some(r => r.kind === 'person' && r.id === person)) return;
    const allowed = new Set(roster.filter(r => r.kind === 'agent').map(r => r.id));
    const seats: Seat[] = [];
    for (const { agentId: id, role } of live.agents) {
      if ((role === 'in' || role === 'listening') && allowed.has(id) && granted(s, chat, call, 'agent', id)) seats.push({ id, role });
    }
    if (roomEntry(room) !== 'ask') seats.length = 0;
    // An empty history is an acknowledgement too. A missing one must stay missing.
    const seen = canMatchRoom(room.settings) ? alreadyOffered(s, call, roster) : undefined;
    if (!seats.length && !seen) return;
    seats.sort((a, b) => Number(b.id === live.lead) - Number(a.id === live.lead));
    const note = { call, ref: room.chatRef, nonce: next.roomTake, seats, ...(seen ? { seen } : {}) };
    void s.devices.call(to, METHOD, note, AbortSignal.timeout(4_000), 4_000).catch(() => undefined);
  }, undefined);
}

export function registerTransferPeer(s: RuntimeServices, log: CallLog): void {
  const mesh = s.devices as Partial<DeviceMesh> | undefined;
  if (typeof mesh?.register !== 'function') return;
  const takes = new Map<string, Take>();
  waiting.set(s, takes);
  log.onEnd((_, call) => takes.delete(call));
  mesh.register(METHOD, async (params, from, signal) => {
    try {
      const { call, ref, nonce, seats, seen } = (params ?? {}) as Record<string, unknown>;
      if (signal.aborted || typeof call !== 'string' || !Array.isArray(seats) || seats.length > 256) return null;
      const take = takes.get(call);
      if (!take || take.from !== from || take.nonce !== nonce || take.ref !== ref) return null;
      takes.delete(call);
      const { chat, person, holder, at, until } = take;
      const row = log.record(chat, call), room = s.chats.get(chat), hub = callHub(s), live = hub?.state(call);
      if (!row || row.roomTake !== nonce || row.id !== call || !active(s, row) || row.startedAt !== at
        || roomStarter(row) !== person || row.pc !== thisPc(s) || !sameOwner(s, from, person)
        || log.holder(call) !== holder || callHolder(row) !== holder || s.clock.now() >= until
        || !log.live(chat, call, row.participant.slice('device:'.length))
        || !room || room.chatRef !== ref || !hub
        || live?.conversationId !== chat || live.startedAt !== at || live.state !== 'running') return null;
      const roster = roomRoster(s, chat, undefined, { admission: true });
      if (!roster.some(r => r.kind === 'person' && r.id === person)) return null;
      if (canMatchRoom(room.settings)) skipPriorOffers(s, call, roster, seen);
      if (roomEntry(room) !== 'ask') return null;
      const allowed = new Set(roster.filter(r => r.kind === 'agent').map(r => r.id));
      for (const seat of seats) {
        const { id, role } = seat ?? {};
        if ((role !== 'in' && role !== 'listening') || !allowed.has(id) || granted(s, chat, call, 'agent', id)) continue;
        const now = hub.state(call)?.agents.find(a => a.agentId === id);
        if (!now || now.role !== 'out' || now.by !== 'start' || log.holder(call) !== holder) continue;
        grantRoom(s, chat, call, 'agent', id);
        hub.setRole(call, id, role, 'start');
      }
    } catch { /* an old or disconnected peer cannot convey approval */ }
    return null;
  }, ['ceo']);
}
