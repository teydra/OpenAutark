// Pure rules behind "Give to…" (the task menu, a checklist point's owner): who a task can be given to – an agent (a manager
// counts as one) and, in the owner's window, an active person (F-52). The add-task box offers nobody (08.12.2026).
// Owns: these rules (unit-tested in test/unit/ui/task-center-model.test.ts).
// Never: imports the store, rpc or the DOM – callers pass data in, so tests run in Node.

import type { Agent } from '../../shared/model/org.ts';
import type { Person } from '../../shared/model/people.ts';
import type { QuickTaskTarget } from '../../shared/model/task-center.ts';

// ------------------------------------------------------------------ recipients

type AgentLike = Pick<Agent, 'id' | 'name' | 'role' | 'archivedAt'>;
type PersonLike = Pick<Person, 'id' | 'name' | 'title' | 'status' | 'owner' | 'fromEmployer'>;

export interface Recipient { target: QuickTaskTarget; label: string; hint?: string }
export interface RecipientGroups { agents: Recipient[]; people: Recipient[] }

/** People a task can go to: joined ('active'), not the owner – an invited or removed person never shows, nor, on an employee's PC, the company's own (fromEmployer: only shown there). */
function reachablePeople<T extends PersonLike>(list: readonly T[]): T[] {
  return list.filter((person) => person.status === 'active' && !person.owner && person.id !== 'human' && !person.fromEmployer);
}

/** Agents that can be addressed: not archived. */
function addressable<T extends AgentLike>(list: readonly T[]): T[] {
  return list.filter((agent) => agent.archivedAt === undefined);
}

/** The agents by name and the active people of `people` (only the owner's window passes them – F-52). */
export function recipientGroups(list: readonly AgentLike[], people: readonly PersonLike[] = []): RecipientGroups {
  return {
    agents: addressable(list).sort((a, b) => a.name.localeCompare(b.name))
      .map((agent): Recipient => ({ target: { kind: 'agent', id: agent.id }, label: agent.name, ...(agent.role ? { hint: agent.role } : {}) })),
    people: reachablePeople(people).sort((a, b) => a.name.localeCompare(b.name))
      .map((person): Recipient => ({ target: { kind: 'person', id: person.id }, label: person.name, ...(person.title ? { hint: person.title } : {}) })),
  };
}
