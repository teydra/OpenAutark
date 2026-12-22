// What kind of agent this is: the one rule every part of the product asks (the standard text, the routing tier, who takes
// over work, who signs in, who leads a chat, the personal assistant, the setup facts).
//   manager   leads people: hired from the manager or head template, or someone active reports to it;
//   assistant a personal assistant: hired from the secretary or ceo-assistant template;
//   worker    everyone else, a double among them (an agent that writes like one person): it answers what it was given, so
//             the person's mail, unnamed to-dos and calendar stay with their assistant or manager.
// Identity is what the agent was hired as – its template; the mode is only the way it works right now (an agent switches
// it, a head borrows a screen mode), so a mode never decides a kind. An agent without a template (hired before templates,
// or the seed when its template is missing) is what its mode says: manager mode leads, secretary mode assists. A template
// that leads or assists decides first (an assistant with reports stays an assistant); an active report makes any other
// agent a manager, and the last one leaving makes it a worker again. Archived agents lead nobody.
// Whose notes hold one person's private life (keepsPrivateNotes) is asked here too, by the same identity.
// Owns: those rules and the template keys they name. Never: reads the org or any store – callers pass the agents they have.

import type { Agent } from './org.ts';

export type AgentKind = 'manager' | 'assistant' | 'worker';

/** Templates whose hires lead an area from the start. */
export const LEAD_TEMPLATES: ReadonlySet<string> = new Set(['manager', 'head']);
/** Templates of the person's personal assistants. */
export const ASSISTANT_TEMPLATES: ReadonlySet<string> = new Set(['secretary', 'ceo-assistant']);
/** The template of an agent that writes and decides like one person (skill page team/personal-double). */
export const DOUBLE_TEMPLATE = 'double';

/**
 * The agents that work naming nobody may go to. A double answers only what it was given, so it is one of them only when
 * there is no other agent: somebody has to take the work.
 */
export function forUnnamedWork<A extends Pick<Agent, 'template'>>(agents: readonly A[]): readonly A[] {
  const others = agents.filter((agent) => agent.template !== DOUBLE_TEMPLATE);
  return others.length ? others : agents;
}

type Who = Pick<Agent, 'id' | 'template' | 'mode'>;
type Staff = Pick<Agent, 'managerId' | 'archivedAt'>;

/** What the agent is by identity: its template, else (no template) its mode. */
const identityOf = (agent: Pick<Agent, 'template' | 'mode'>): string => agent.template ?? agent.mode;

/** The kind of `agent`; `agents` are the ones that may report to it (the whole org – only active reports count). */
export function kindOf(agent: Who, agents: readonly Staff[]): AgentKind {
  const identity = identityOf(agent);
  if (LEAD_TEMPLATES.has(identity)) return 'manager';
  if (ASSISTANT_TEMPLATES.has(identity)) return 'assistant';
  return agents.some((other) => other.managerId === agent.id && other.archivedAt === undefined) ? 'manager' : 'worker';
}

export const isManager = (agent: Who, agents: readonly Staff[]): boolean => kindOf(agent, agents) === 'manager';
/** An assistant is one by identity alone, so no agent list is needed. */
export const isAssistant = (agent: Pick<Agent, 'template' | 'mode'>): boolean => ASSISTANT_TEMPLATES.has(identityOf(agent));
/** Its own notes hold one person's private life (mails, chats, errands), so no colleague beside it is offered them. */
export const keepsPrivateNotes = (agent: Pick<Agent, 'template' | 'mode'>): boolean => isAssistant(agent) || agent.template === DOUBLE_TEMPLATE;
