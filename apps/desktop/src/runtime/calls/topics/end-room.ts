// A voice or an agent can ask, never confirm. The PC with the open call asks its current
// holder, and only if that person is the meeting creator or a CEO. A synced row alone
// cannot host a meeting. An end, including a handoff to another PC, loses the question.
// Owns: the pending question and the decision on that one call. Never: changes the room.

import { randomUUID } from 'node:crypto';
import { callHolder, callState, isNobodysLeg } from '../../../shared/model/call.ts';
import { inMeeting, isMeeting, isRestricted } from '../../../shared/model/meeting.ts';
import type { RoomEndChoice, RoomEndResult } from '../../../shared/model/room-end.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { LiveEntry } from '../live/hub.ts';
import { liveOf } from '../live/live-wiring.ts';
import { isOver, legStay } from '../stay.ts';
import { callLogOf, ringsOf } from '../wiring.ts';
import { agentAdmitted } from './admission.ts';

const LIFETIME = 30_000;
const COOLDOWN = 60_000;
interface Question {
  at: number;
  requestId: string;
  agentId: string;
  seat: number;
  key: string;
  stay: string | undefined;
  ref: string;
  person: string;
}
const questions = new WeakMap<LiveEntry, Question>();

/** Re-read at the click, not just at the request. A transport handoff grants no authority. */
function host(s: RuntimeServices, entry: LiveEntry, agentId: string) {
  const { conversationId, callId, agents, state } = entry.state;
  const agent = agents.find(a => a.agentId === agentId);
  if (entry.closing || state !== 'running' || !agent || (agent.role !== 'in' && agent.role !== 'listening')) return;
  const log = callLogOf(s), holder = log?.holder(callId);
  const current = ringsOf(s)?.current(conversationId);
  if (!log || !holder || current?.callId !== callId || current.state !== 'running') return;
  const row = log.record(conversationId, callId);
  if (!row || row.id !== callId || callState(row, s.clock.now()) !== 'running' || row.holderOut
    || callHolder(row) !== holder || isNobodysLeg(row) || !row.participant.startsWith('device:')) return;
  const key = row.participant.slice('device:'.length), stay = legStay(row, row);
  if (!key || isOver(row, stay) || !log.live(conversationId, callId, key)) return;

  const numbers = s.numbers, self = numbers?.self();
  if (!numbers || !self || row.personId !== 'user:' + self.user) return;
  const user = numbers.user(self.user), device = key === 'pc' ? numbers.device(self.device) : numbers.deviceByRef(key);
  if (!device || device.removedAt !== undefined || device.user !== self.user || user?.kind !== 'human' || user.status !== 'active') return;
  const chat = s.chats.get(conversationId);
  if (!chat || chat.archivedAt !== undefined || !isMeeting(chat.settings) || chat.settings.direct
    || chat.settings.temporary || chat.settings.source || (user.role !== 'ceo' && chat.createdBy !== user.ref)) return;
  const members = s.chats.members(conversationId);
  if (isRestricted(chat.settings) && !inMeeting(user.ref, chat.settings, members)) return;
  if (!members.some(m => m.kind === 'agent' && m.memberId === agentId && m.leftAt === undefined)
    || !agentAdmitted(s, conversationId, callId, agentId)) return;
  const who = s.org.get(agentId);
  if (!who || who.archivedAt !== undefined) return;
  return { log, key, stay, ref: user.ref, person: row.personId, seat: agent.since };
}

/** True means a fresh question is waiting for the host, NOT that the meeting ended. */
export function requestRoomEnd(s: RuntimeServices, conversationId: string, callId: string, agentId: string): boolean {
  const hub = liveOf(s)?.hub, entry = hub?.entry(callId);
  if (!hub || !entry || entry.state.conversationId !== conversationId) return false;
  const at = s.clock.now(), last = questions.get(entry);
  if (last && at < last.at + COOLDOWN) return false; // per call, even after dismissal and across agents
  const here = host(s, entry, agentId);
  if (!here) return false;
  const { key, stay, ref, person, seat } = here;
  questions.set(entry, { at, requestId: randomUUID(), agentId, key, stay, ref, person, seat });
  hub.touch(entry, true); // wake the host page; no question or request id on the public state
  return true;
}

/** The device key is from the person's connection. No answer, even to a read, for another leg. */
export function answerRoomEnd(s: RuntimeServices, conversationId: string, callId: string, key: string, choice: RoomEndChoice): RoomEndResult {
  const hub = liveOf(s)?.hub, entry = hub?.entry(callId);
  if (!hub || !entry || entry.state.conversationId !== conversationId) return {};
  const ask = questions.get(entry);
  if (!ask?.requestId || ask.key !== key) return {};
  const remainingMs = ask.at + LIFETIME - s.clock.now();
  const here = remainingMs > 0 && remainingMs <= LIFETIME && host(s, entry, ask.agentId);
  if (!here || here.key !== key || here.stay !== ask.stay || here.ref !== ask.ref || here.person !== ask.person || here.seat !== ask.seat) {
    ask.requestId = '';
    return {};
  }
  if (choice.action === 'read') return { pending: { requestId: ask.requestId, remainingMs } };
  if ((choice.action !== 'keep' && choice.action !== 'end') || choice.requestId !== ask.requestId) return {};
  ask.requestId = ''; // consume before any listener can run
  if (choice.action === 'keep') {
    hub.touch(entry, true);
    return { kept: true };
  }
  here.log.end(callId); // without a device key: end this call for everyone
  return here.log.record(conversationId, callId)?.endedAt !== undefined ? { ended: true } : {};
}
