// Pure rules behind the task center UI (Work, 17:37 / 20:19 – shared/model/task-center.ts): the
// optional recipients of a quick task (an agent – a manager counts as one –, a manager's branch, a
// team, in the owner's composer an active person – F-52 –, and "Me": every part goes to the Tasks page –
// B-041) and their labels, and whether a task message in a chat is the task itself or only a reference to it.
// Owns: these rules (unit-tested in test/unit/ui/task-center-model.test.ts).
// Never: imports the store, rpc or the DOM – callers pass data in, so tests run in Node.

import type { Agent } from '../../shared/model/org.ts';
import type { Person } from '../../shared/model/people.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Task } from '../../shared/model/tasks.ts';
import type { QuickTaskTarget } from '../../shared/model/task-center.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { DESTINATIONS } from '../lib/vocab.ts';

/** Where the person's own items go: the line a route, a recipient and an intake part show. */
export const TO_TASKS = `→ ${DESTINATIONS.tasks}`;

// ------------------------------------------------------------------ recipients

type AgentLike = Pick<Agent, 'id' | 'name' | 'role' | 'managerId' | 'team' | 'archivedAt'>;
type PersonLike = Pick<Person, 'id' | 'name' | 'title' | 'status' | 'owner'>;

export interface Recipient { target: QuickTaskTarget; label: string; hint?: string }
export interface RecipientGroups { agents: Recipient[]; branches: Recipient[]; teams: Recipient[]; people: Recipient[] }

/** People a quick task can go to: joined ('active'), not the owner – an invited or removed person never shows. */
function reachablePeople<T extends PersonLike>(list: readonly T[]): T[] {
  return list.filter((person) => person.status === 'active' && !person.owner && person.id !== 'human');
}

/** Agents that can be addressed: not archived. */
function addressable<T extends AgentLike>(list: readonly T[]): T[] {
  return list.filter((agent) => agent.archivedAt === undefined);
}

const fold = (text: string) => text.trim().toLowerCase();

/** Everyone below `managerId` (reports of reports too, cycles ignored). */
function branchSize(managerId: string, list: readonly AgentLike[]): number {
  const seen = new Set<string>([managerId]);
  const queue = [managerId];
  while (queue.length) {
    const boss = queue.shift()!;
    for (const agent of list) {
      if (agent.managerId === boss && !seen.has(agent.id)) { seen.add(agent.id); queue.push(agent.id); }
    }
  }
  return seen.size - 1;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Me" (B-041): the person's own post – the split puts every part on their Tasks page (shared/model/task-center.ts). */
export const ME_TARGET: QuickTaskTarget = { kind: 'me', id: HUMAN_ID };
export const ME_RECIPIENT: Recipient = { target: ME_TARGET, label: 'Me', hint: TO_TASKS };

/**
 * The recipient menu: agents by name, managers with reports as branches, team names (Agent.team) as
 * teams, and the active people of `people` (only the owner's composer passes them – F-52).
 */
export function recipientGroups(list: readonly AgentLike[], people: readonly PersonLike[] = []): RecipientGroups {
  const active = addressable(list).sort((a, b) => a.name.localeCompare(b.name));
  const agents = active.map((agent): Recipient => ({ target: { kind: 'agent', id: agent.id }, label: agent.name, ...(agent.role ? { hint: agent.role } : {}) }));
  const branches = active
    .map((agent) => ({ agent, size: branchSize(agent.id, active) }))
    .filter((entry) => entry.size > 0)
    .map(({ agent, size }): Recipient => ({ target: { kind: 'branch', id: agent.id }, label: agent.name, hint: count(size, 'agent', 'agents') }));
  const teams = new Map<string, { name: string; size: number }>();
  for (const agent of active) {
    const name = agent.team?.trim();
    if (!name) continue;
    const entry = teams.get(fold(name));
    if (!entry) teams.set(fold(name), { name, size: 1 });
    else {
      entry.size++;
      if (/^\p{Lu}/u.test(name) && !/^\p{Lu}/u.test(entry.name)) entry.name = name; // "Video" over "video"
    }
  }
  return {
    agents, branches,
    teams: [...teams.values()].sort((a, b) => a.name.localeCompare(b.name))
      .map((team): Recipient => ({ target: { kind: 'team', id: team.name }, label: team.name, hint: count(team.size, 'agent', 'agents') })),
    people: reachablePeople(people).sort((a, b) => a.name.localeCompare(b.name))
      .map((person): Recipient => ({ target: { kind: 'person', id: person.id }, label: person.name, ...(person.title ? { hint: person.title } : {}) })),
  };
}

/** The chip text of a recipient: 'Auto', 'Me', the agent, "Mara's branch", "Marketing team", the person; undefined when it no longer exists. */
export function targetLabel(target: QuickTaskTarget | undefined, list: readonly AgentLike[], people: readonly PersonLike[] = []): string | undefined {
  if (!target) return 'Auto';
  if (target.kind === 'me') return target.id === HUMAN_ID ? ME_RECIPIENT.label : undefined;
  if (target.kind === 'person') return reachablePeople(people).find((person) => person.id === target.id)?.name;
  const active = addressable(list);
  if (target.kind === 'team') {
    const team = active.find((agent) => agent.team && fold(agent.team) === fold(target.id))?.team?.trim();
    if (!team) return undefined;
    return /\bteam$/i.test(team) ? team : `${team} team`;
  }
  const agent = active.find((entry) => entry.id === target.id);
  if (!agent) return undefined;
  if (target.kind === 'branch') return branchSize(agent.id, active) > 0 ? `${agent.name}'s branch` : undefined;
  return agent.name;
}

export function sameTarget(a: QuickTaskTarget | undefined, b: QuickTaskTarget | undefined): boolean {
  return a === b || (!!a && !!b && a.kind === b.kind && fold(a.id) === fold(b.id));
}

/**
 * What the one field sends for its receiver chip (rebuild tasks P5): nothing picked – the default, the person's assistant
 * (no target: the runtime's default receiver) or, while Settings' "AI helps" is off, "Only me"; "Me" – "Only me"; anyone
 * else – straight to them.
 */
export function lineReceiver(picked: QuickTaskTarget | undefined, aiHelps: boolean): { target?: QuickTaskTarget; onlyMe: boolean } {
  if (picked?.kind === 'me') return { onlyMe: true };
  if (picked) return { target: picked, onlyMe: false };
  return { onlyMe: !aiHelps };
}

// ------------------------------------------------------------------ task messages

/**
 * A task message in a chat is the task itself (its anchor: the full card) or only a reference to
 * a task that lives on its own (B-054; rebuild tasks P2: every task lives on its own now – a card an older build posted
 * is a reference once its task no longer points to it, migration 117). A reference shows title, owner and live status and links
 * there; never a copy.
 */
export function isReference(message: Pick<Message, 'id'>, task: Pick<Task, 'messageId' | 'parentId'>): boolean {
  return !task.parentId && task.messageId !== message.id;
}
