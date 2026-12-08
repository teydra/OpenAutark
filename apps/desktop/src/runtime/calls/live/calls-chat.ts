// Calls rebuilt (DESIGN 07.12.2026 §2.3): a call always lives in a chat. A whole-system call ("call everyone") and a pick
// of members who are not all in one chat live in the person's one standing group chat "Calls" – created on the first such
// call with the person and the lead, then reused. An agent becomes a member when it turns `in` and stays one, so the call
// has a home, a transcript and a chat every in-call agent can act in (the Bridge's steer and wakes need membership).
// Listening agents are not added – they read the call through their "## Live call" section.
// Who may come into a call (review 07.12.2026, X-2 / P3-3) is one rule, mayJoin: a call is as private as its chat.
// Also who leads such a call: the person's personal manager (the org's head of staff – the agent hired from the
// 'manager' template that reports to the person), else the top agent of the org.
// Owns: the standing chat's id (kv 'calls' / 'chat') and its members, and who may join a call. Never: the call row (call-log.ts) or roles (hub).

import { HUMAN_ID } from '../../../shared/ids.ts';
import type { CallRole, CallRoleBy } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { isDirect } from '../../chat/direct.ts';
import { KvRepo } from '../../store/kv.ts';

export const CALLS_CHAT_TITLE = 'Calls';
const NS = 'calls';
const KEY = 'chat';

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'clock'>;

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** The active agents of the company, in the org's order. */
export function activeAgents(services: Pick<RuntimeServices, 'org'>): Array<{ id: string; name: string; managerId?: string; template?: string }> {
  return quiet(() => services.org.list(), []).filter((agent) => agent.archivedAt === undefined);
}

/** Who leads a whole-system call: the personal manager, else the first agent that reports to the person, else the first agent. */
export function systemLead(services: Pick<RuntimeServices, 'org'>): string | undefined {
  const agents = activeAgents(services);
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
 * Whether an agent may come into a call (every way in asks here: call.invite, calls.invite, calls.role, the Gate, the
 * voice's bring_in) – undefined when it may, else why not. A member of the call's chat: yes. The standing "Calls" chat:
 * anyone, and it becomes a member when it turns `in`. A 1:1: nobody else, it is private. A group: members only – the
 * person's own tap adds the member first. An agent outside a group may knock (it reads nothing while it knocks) and the
 * person's tap on the knock lets it in; a yes heard by the voice (bring_in) is not that tap.
 */
export function mayJoin(services: Pick<RuntimeServices, 'db' | 'chats'>, call: { conversationId: string }, agentId: string, by: CallRoleBy, role: Exclude<CallRole, 'out'> = 'in'): string | undefined {
  const { conversationId } = call;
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
