// A call always lives in a chat. A whole-system call ("call everyone") and a pick
// of members who are not all in one chat live in the person's one standing group chat "Calls" – created on the first such
// call with the person and the lead, then reused. An agent becomes a member when it turns `in` and stays one, so the call
// has a home, a transcript and a chat every in-call agent can act in (the Bridge's steer and wakes need membership).
// Listening agents are not added – they read the call through their "## Live call" section.
// Who may come into a call is one rule, mayJoin: a call is as private as its chat, plus a meeting's per-call approval.
// Also who leads such a call: the person's personal manager (the org's head of staff – the agent hired from the
// 'manager' template that reports to the person), else the top agent of the org.
// The person's side of the same rule is personMayJoin – asked at the door of every call
// (call-door.ts): a member, or a standalone room / the standing chat that adds them; a group or 1:1 they are not in: no.
// The member-or-room part is shared with the screens (shared/model/call.ts personCanJoinCall).
// Owns: the standing chat's id (kv 'calls' / 'chat') and its members, and who may join a call. Never: the call row (call-log.ts) or roles (hub).

import { callRecordOf, quiet } from '../call-row.ts';
import { callHub } from './hub-of.ts';
import { agentAdmitted } from '../topics/admission.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Agent } from '../../../shared/model/org.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { forUnnamedWork } from '../../../shared/model/agent-kind.ts';
import { personCanJoinCall, type CallRecord } from '../../../shared/model/call.ts';
import { isMeeting, isRestricted } from '../../../shared/model/meeting.ts';
import { isPrivatePhoneCall } from '../../../shared/text/chat-names.ts';
import { invited } from '../../chat/own-pair.ts';
import type { CallLiveState, CallRole, CallRoleBy } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { isDirect } from '../../chat/direct.ts';
import { KvRepo } from '../../store/kv.ts';

export const CALLS_CHAT_TITLE = 'Calls';
const NS = 'calls';
const KEY = 'chat';

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'clock'>;

/** One membership snapshot for the roster and voices. No departed or archived agents. */
export function chatAgents(s: Pick<Services, 'chats' | 'org'>, conversationId: string): Agent[] {
  return s.chats.members(conversationId).flatMap((member) => {
    if (member.kind !== 'agent' || member.leftAt !== undefined) return [];
    const agent = s.org.get(member.memberId);
    return agent && agent.archivedAt === undefined ? [agent] : [];
  });
}

/** Among the eligible seats: caller, direct partner, lead, first. */
export function voiceLead(s: Pick<Services, 'chats'>, conversationId: string, ids: readonly string[], caller?: string): string | undefined {
  if (caller && ids.includes(caller)) return caller;
  if (ids.length <= 1) return ids[0];
  const settings = quiet(() => s.chats.get(conversationId)?.settings, undefined);
  const partner = settings?.direct ? ids.find((id) => settings.directPair?.includes(id)) : undefined;
  if (partner) return partner;
  const lead = quiet(() => s.chats.lead(conversationId), undefined);
  return lead && ids.includes(lead) ? lead : ids[0];
}

/** The active agents of the company, in the org's order. */
export function activeAgents(services: Pick<RuntimeServices, 'org'>): Array<{ id: string; name: string; managerId?: string; template?: string }> {
  return quiet(() => services.org.list(), []).filter((agent) => agent.archivedAt === undefined);
}

/** Who leads a whole-system call: the personal manager, else the first agent that reports to the person, else the first agent. */
export function systemLead(services: Pick<RuntimeServices, 'org'>): string | undefined {
  const agents = forUnnamedWork(activeAgents(services));
  return (agents.find((agent) => agent.template === 'manager' && !agent.managerId) ?? agents.find((agent) => !agent.managerId) ?? agents[0])?.id;
}

/** The standing "Calls" chat: the one kept, while it exists, is not archived and the person is in it; else a new one with the person and `lead`. */
export function callsChat(services: Services, lead: string): string {
  const kv = new KvRepo(services.db);
  const kept = kv.get<{ id: string }>(NS, KEY)?.id;
  if (kept) {
    const chat = quiet(() => services.chats.get(kept), undefined);
    const withPerson = chat && chat.archivedAt === undefined && quiet(() => services.chats.members(kept), []).some((member) => member.memberId === HUMAN_ID && member.leftAt === undefined);
    if (withPerson) return kept;
  }
  const chat = services.chats.create({ title: CALLS_CHAT_TITLE, agentIds: [lead], humans: true, createdBy: HUMAN_ID, lead });
  kv.set(NS, KEY, { id: chat.id }, services.clock.now());
  return chat.id;
}

/** Whether a chat is a meeting, for the company or invited people only: its agents listen until they are asked. */
export function isMeetingChat(services: Pick<RuntimeServices, 'chats'>, conversationId: string): boolean {
  return quiet(() => isMeeting(services.chats.get(conversationId)!.settings), false);
}

/** A meeting starts with no agent in it: one comes when it called, was brought in or joins. A phone call's meeting keeps the agent that helps on that call. */
export function startsEmpty(services: Pick<RuntimeServices, 'chats'>, conversationId: string): boolean {
  return isMeetingChat(services, conversationId) && quiet(() => !services.chats.get(conversationId)!.settings.source, true);
}

/** The agents a call itself names: the one that rang and those brought into it. */
export function calledIn(record?: Pick<CallRecord, 'ring' | 'agents'>): Set<string> {
  return new Set([...(record?.ring?.by ? [record.ring.by] : []), ...(record?.agents ?? [])]);
}

/** Whether a chat is a company room (settings.room): open to everyone, and it takes in whoever comes. */
export function isRoomChat(services: Pick<RuntimeServices, 'chats'>, conversationId: string): boolean {
  return quiet(() => services.chats.get(conversationId)?.settings.room === true, false);
}

/** Whether a chat is the standing "Calls" chat. */
export function isCallsChat(services: Pick<RuntimeServices, 'db'>, conversationId: string): boolean {
  return quiet(() => new KvRepo(services.db).get<{ id: string }>(NS, KEY)?.id === conversationId, false);
}

/** An agent turned `in` in a call of the standing chat: it is a member from now on (quietly; once). */
export function joinCallsChat(services: Pick<RuntimeServices, 'chats'>, conversationId: string, agentId: string): void {
  const members = quiet(() => services.chats.members(conversationId), []);
  if (members.some((member) => member.memberId === agentId && member.leftAt === undefined)) return;
  services.chats.setMembers(conversationId, { add: [agentId] }, HUMAN_ID, { quiet: true });
}

/**
 * Whether the person may be in a call of this chat (every leg of this PC is theirs – window, paired devices, Audio Port;
 * the RPC binds it to the connection): undefined when they may, else why not. A member: yes. A standalone room
 * (settings.room) or the standing "Calls" chat: yes, and they become a member (quietly). A group or a 1:1 they are not in:
 * no – a group's members add them first. Another human with devices of their own needs scoped person support (not built).
 */
export function personMayJoin(services: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, personId: string = HUMAN_ID, phoneAudio?: boolean): string | undefined {
  const chat = quiet(() => services.chats.get(conversationId), undefined);
  if (!chat) return undefined; // the call log says not_found
  // A private phone call's meeting holds no live call here: a live call's lines reach its agents' other turns (live/bridge.ts).
  // `phoneAudio`: the one exception, the owner's AI on their own app call (app/talk.ts; bridge.ts keeps its lines in that chat).
  if (!phoneAudio && isPrivatePhoneCall(chat.settings)) return 'this is a phone call, its sound stays on the phone';
  const members = quiet(() => services.chats.members(conversationId), []);
  // By the person, not by the row: a `human` row of another CEO's meeting is not this PC's person.
  if (isRestricted(chat.settings)) return invited(services, chat.settings, members, personId) ? undefined : 'this meeting is for invited people only';
  const member = members.some((one) => one.memberId === personId && one.leftAt === undefined);
  if (member) return undefined;
  // 7-6.10 (Anton: "Wer über die Company ID beitritt, darf derzeit nicht an Anrufen und Meetings teilnehmen"): a person of the
  // company (an employee link, joined by Company ID) comes into a room's call as the owner does – the room adds them; the
  // standing "Calls" chat stays the owner's
  const owner = personId === HUMAN_ID;
  if (personCanJoinCall(chat, member) || (owner && isCallsChat(services, conversationId))) {
    try { services.chats.setMembers(conversationId, { add: [personId] }, owner ? HUMAN_ID : personId, { quiet: true }); return undefined; } catch { return 'could not be added to this room'; }
  }
  return isDirect(chat) ? 'this 1:1 is not yours' : 'not a member of this group – a member adds you first';
}

export const AGENT_APPROVAL_REQUIRED = 'this agent needs approval to join this meeting';

/** A meeting's saved roster is complete, including an empty one. No snapshot yet on a fresh call. */
export function meetingSeats(record?: Pick<CallRecord, 'present' | 'listening'>): Set<string> | undefined {
  if (!record?.present && !record?.listening) return undefined;
  return new Set([...(record.present ?? []), ...(record.listening ?? [])]);
}

/** A grant is necessary but does not put an agent back in its seat. Before the new holder has a hub, read the
 * meeting's saved seats once; without any, only an agent the call itself names has one. */
export function voiceEligible(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, callId: string, live?: CallLiveState): (id: string) => boolean {
  const state = live ?? (callId ? callHub(s)?.state(callId) : undefined);
  const record = !state && callId && isMeetingChat(s, conversationId) ? callRecordOf(s, conversationId, callId) : undefined;
  const seats = state ? undefined : meetingSeats(record) ?? (startsEmpty(s, conversationId) ? calledIn(record) : undefined);
  return (id) => {
    if (!agentAdmitted(s, conversationId, callId, id)) return false;
    if (!state) return seats?.has(id) ?? true;
    if (state.conversationId !== conversationId) return false;
    const role = state.agents.find((one) => one.agentId === id)?.role;
    return role !== 'out' && role !== 'knocking';
  };
}

/** Before opening a voice as an agent: no history, audio or new membership until the meeting lets it in. */
export function requireVoiceAdmission(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, callId: string, agentId: string, live?: CallLiveState): void {
  if (!voiceEligible(s, conversationId, callId, live)(agentId)) throw new WorkforceError('forbidden', AGENT_APPROVAL_REQUIRED);
}

/**
 * Whether an agent may come into a call (every way in asks here: call.invite, calls.invite, calls.role, the Gate, the
 * voice's bring_in) – undefined when it may, else why not. Check approval before membership, even for a member. The standing "Calls" chat:
 * anyone, and it becomes a member when it turns `in`. A 1:1: nobody else, it is private. A group: members only – the
 * person's own tap adds the member first. An agent outside a group may knock (it reads nothing while it knocks) and the
 * person's tap on the knock lets it in; a yes heard by the voice (bring_in) is not that tap.
 */
export function mayJoin(services: Pick<RuntimeServices, 'db' | 'chats'>, call: { conversationId: string; callId?: string }, agentId: string, by: CallRoleBy, role: Exclude<CallRole, 'out'> = 'in'): string | undefined {
  const { conversationId } = call;
  if (role !== 'knocking' && !agentAdmitted(services, conversationId, call.callId ?? '', agentId)) return AGENT_APPROVAL_REQUIRED;
  const member = quiet(() => services.chats.members(conversationId), []).some((one) => one.memberId === agentId && one.leftAt === undefined);
  if (member) return undefined;
  const chat = quiet(() => services.chats.get(conversationId), undefined);
  if (!chat) return 'the chat of this call is not known here';
  if (isCallsChat(services, conversationId) || chat.settings.room === true) {
    if (role === 'in') {
      try { joinCallsChat(services, conversationId, agentId); } catch { return 'could not be added to the chat of this call'; }
    }
    return undefined;
  }
  if (isDirect(chat)) return 'this call is in a private 1:1 chat – start a group call';
  if (role === 'knocking') return undefined;
  if (by === 'person') {
    try { services.chats.setMembers(conversationId, { add: [agentId] }, HUMAN_ID); return undefined; } catch { return 'could not be added to the chat of this call'; }
  }
  return 'not in this chat – ask the person to add it';
}
