// Gap b6 G2 (chat-audit gaps-b6.md: before posting, agents see what colleagues write right now, also across chats, and
// write less; not-mine.ts alone had no "a colleague is answering now" signal): the live "## Working with a person now" – which colleagues have a running turn right now for a chat a person is in, across every
// chat (also ones I am not in), from the one source of running work (chat/live.ts allActivity: this PC and the person's
// other PCs). Beside "## Told the person lately" (what they already said) it is what they are about to say: before I write
// to the person on the same matter, I leave it to them or add only what is new. Only names, places and the start time –
// no steps, so the section changes when a turn starts or ends, not at each step.
// Owns: that filter and its words. Never: writes, waits for a colleague, or shows my own runs.

import type { RuntimeServices } from '../contracts.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { allActivity } from '../chat/live.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { chatTitleFor, memberName } from '../chat/titles.ts';
import { roomTitle } from './plugin-lines.ts';
import { clockText, profileZone } from './time.ts';
import { shutMeeting, shutSpaceChat } from '../knowledge/acl.ts';

export const WRITING_HEADER = '## Working with a person now';
/** Colleagues shown at most. */
export const WRITING_MAX = 4;

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'settings' | 'clock' | 'bus' | 'dispatcher'> & Partial<Pick<RuntimeServices, 'people' | 'tasks'>>;

/** Where a line was said or a turn works, as the reader needs it: "a 1:1 with Gerd", or `ch_… "Title"` (also used by "## Told the person lately"). */
export function where(services: Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'settings' | 'clock'> & Partial<Pick<RuntimeServices, 'people' | 'tasks'>>, chatId: string, authorId: string): string {
  const active = services.chats.members(chatId).filter((member) => !member.leftAt);
  const person = active.find((member) => member.kind === 'human');
  if (active.length === 2 && person) return `a 1:1 with ${memberName(services, person.memberId) ?? (person.memberId === HUMAN_ID ? 'the person' : 'a person')}`;
  const title = excerpt(chatTitleFor(services, chatId, authorId), 60);
  return title ? `${chatId} ${roomTitle(services, chatId, title)}` : chatId;
}

/** Whether a person is an active member of the chat. */
function withPerson(services: Services, chatId: string): boolean {
  try { return services.chats.members(chatId).some((member) => member.kind === 'human' && !member.leftAt); } catch { return false; }
}

/** The section for `agentId`'s turn; '' when no colleague works for a chat with a person right now. */
export function writingNowSection(services: Services, agentId: string, runs?: readonly AgentActivity[]): string {
  let all: readonly AgentActivity[];
  try { all = runs ?? allActivity(services.bus, services.dispatcher.activity()); } catch { return ''; }
  const zone = profileZone(services);
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const run of [...all].sort((a, b) => a.startedAt - b.startedAt)) {
    if (run.agentId === agentId || lines.length >= WRITING_MAX) continue;
    const chat = (run.chats?.length ? run.chats : run.conversationId ? [run.conversationId] : []).find((id) => withPerson(services, id) && !shutMeeting(services.db, id, agentId) && !shutSpaceChat(services.db, id, agentId));
    if (!chat || seen.has(`${run.agentId}|${chat}`)) continue;
    seen.add(`${run.agentId}|${chat}`);
    const name = memberName(services, run.agentId) ?? 'A colleague';
    lines.push(`- ${name} in ${where(services, chat, run.agentId)}, since ${clockText(run.startedAt, zone)}`);
  }
  if (!lines.length) return '';
  return [WRITING_HEADER, 'Colleagues working right now for a chat with a person. Before I write to that person on the same matter, I leave it to them or add only what is new; what is not mine I do not answer.', ...lines].join('\n');
}
