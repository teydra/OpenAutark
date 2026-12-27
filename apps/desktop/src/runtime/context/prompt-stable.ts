// The STABLE system prompt, in reading order (19.12.2026): what Autark is (prompts/identity.md); "# Me", the agent's own
// SYSTEM.md (org/me.ts); "# How I work", Autark's six areas (org/standard.ts); "# What we settled here", the company page
// (company-page.ts). The tools beyond the turn's own offer are named by tools.find's description (tools/builtin/tools-meta.ts).
// Everything about this place, the models and the moment is live (prompt-volatile.ts). It changes only with an own act
// (SYSTEM.md, the company page, a name or role), a new Autark or a signed text from GitHub (texts/service.ts). Each section
// has a fixed name (stableSections); a change to me, an own "How I work" or the company page starts a session fresh
// (agents/session-key.ts), a changed Autark text reaches a running session as changed lines (agents/stable-delta.ts).
// An agent or company template (instructions.ts) instead puts those bodies in its own order. Its rendered result
// is one section: a change to any included text starts a fresh session; an omitted body has no effect.
// Deterministic: the same inputs give byte-identical text.
// Owns: the section names, their order, the placeholder values of own texts from before.
// Never: timestamps, task state, memory or anything else per turn.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import '../contracts/people.ts';
import type { PromptTemplates } from './templates.ts';
import { coreInstructions, mainSkillsLine } from '../agent-core/prompt.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { withMe } from '../org/me.ts';
import { STANDARD, standardHow, withChatTool } from '../org/standard.ts';
import { chatToolOn } from '../agents/chat-tool.ts';
import { ownHowIWork } from '../org/system-parts.ts';
import { securityOf } from '../../shared/model/system.ts';
import { composeInstructions, effectiveInstructions } from './instructions.ts';
import { companyPage } from './company-page.ts';

const MAX_REPORTS = 15;

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

/** The placeholder values an own copy of a text may use (Autark's own texts have none). */
export function identityValues(services: RuntimeServices, agent: Agent): Record<string, string> {
  const profile = safe(() => services.settings.get().profile, undefined);
  const name = profile?.name?.trim() ?? '';
  const boss = agent.managerId ? safe(() => services.people?.get(agent.managerId!), undefined) : undefined; // F-52: a person may manage an agent
  const manager = boss && !boss.owner ? { name: `${boss.name} (${boss.role === 'ceo' ? 'CEO' : 'colleague'}, ${agent.managerId})`, role: boss.title }
    : agent.managerId ? safe(() => services.org.get(agent.managerId!), undefined) : undefined;
  const space = agent.spaceId ? safe(() => services.org.spaces().find((item) => item.id === agent.spaceId), undefined) : undefined;
  const reports = safe(() => services.org.list(), [] as Agent[])
    .filter((item) => item.managerId === agent.id && !item.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const reportText = reports.slice(0, MAX_REPORTS).map((item) => (item.role ? `${item.name} (${item.role})` : item.name)).join(', ')
    + (reports.length > MAX_REPORTS ? ` and ${reports.length - MAX_REPORTS} more` : '');
  // F13: people with the role CEO beside the owner – the agents work for them too.
  const ceos = safe(() => services.people?.list() ?? [], []).filter((person) => !person.owner && !person.fromEmployer && person.role === 'ceo' && person.status !== 'revoked'); // a seat's employer is no CEO of my own
  return {
    agent_name: agent.name,
    agent_role: agent.role?.trim() ?? '',
    team: agent.team?.trim() ?? '',
    space: space?.name ?? '',
    manager_name: manager ? (manager.role ? `${manager.name} (${manager.role})` : manager.name) : '',
    reports: reportText,
    user_given: name ? 'yes' : '',
    user_name: name || 'the person',
    user_label: name || 'CEO',
    ceos: ceos.map((person) => `${person.name} (${person.id})`).join(', '),
    company: profile?.company?.trim() ?? '',
    timezone: profile?.timezone?.trim() ?? '',
  };
}

const MAIN_SKILLS = /^My main skills:/m;

/** "# Me": the agent's own part of its SYSTEM.md, the comments gone, and its main skills by name unless the file names them. */
function meSection(services: RuntimeServices, templates: PromptTemplates, agent: Agent, own: string): string {
  const leads = kindOf(agent, safe(() => services.org.list(), [] as Agent[])) === 'manager';
  const text = withMe(templates, own, { name: agent.name, role: agent.role ?? '', leads });
  return [text, MAIN_SKILLS.test(text) ? '' : mainSkillsLine(services, agent)].filter(Boolean).join('\n');
}

/**
 * "# How I work": the agent's own version when its SYSTEM.md begins with one, else the company's from before, else Autark's.
 * Beside the text: `standard`, the text when it is Autark's own ('' when it is the agent's or the company's), and `own`, what
 * starts a session fresh – an own text itself, for Autark's only the kind, the mode and the Beta switch it was picked for
 * (another kind or mode is no new version of a text). On Beta an own text says chat.send where it said <chat> block.
 */
function howSection(services: RuntimeServices, templates: PromptTemplates, agent: Agent, own: string, values: Readonly<Record<string, string>>): { text: string; own: string; standard: string } {
  const mode = safe(() => securityOf(services.settings.get()).mode, 'trust' as const);
  const kind = kindOf(agent, safe(() => services.org.list(), [] as Agent[]));
  const beta = chatToolOn(services);
  const text = own ? (beta ? safe(() => withChatTool(templates, own), own) : own) : safe(() => standardHow(templates, kind, values, mode, beta), '');
  const standard = !own && safe(() => templates.resolve(STANDARD).level === 'standard', false) ? text : '';
  return { text, own: standard ? `${kind} ${mode}${beta ? ' chat-tool' : ''}` : text, standard };
}

/** One section of the stable prompt under its fixed name: identity, me, how, company-page; `own` and `standard`: howSection. */
export interface StableSection { name: string; text: string; own?: string; standard?: string }

/** The stable prompt's non-empty sections in reading order; joined by a blank line they are the system prompt (context/service.ts). */
export function stableSections(services: RuntimeServices, templates: PromptTemplates, input: { agent: Agent; mode: ModeInfo; route: RouteDecision; split?: boolean }, master = effectiveInstructions(templates, input.agent.id)): StableSection[] {
  const { agent } = input;
  const values = identityValues(services, agent);
  const own = ownHowIWork(safe(() => coreInstructions(services, agent), ''));
  const clean = (text: string): string => safe(() => services.secrets.redact(text), text);
  const how = howSection(services, templates, agent, own.how, values);
  const sections: StableSection[] = [
    { name: 'identity', text: templates.render('identity', values, { agentId: agent.id }) },
    { name: 'me', text: clean(meSection(services, templates, agent, own.rest)) },
    { name: 'how', text: clean(how.text), own: how.own, standard: clean(how.standard) },
    { name: 'company-page', text: clean(companyPage(services, templates, input, values)) },
  ];
  // A custom order can interleave bodies, files and prose. Bind that exact result as one session unit.
  const { layout } = master;
  if (layout) return [{ name: 'instructions', text: composeInstructions(layout, sections) }];
  return sections.filter((section) => section.text.trim());
}
