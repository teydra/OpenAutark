// The STABLE system prompt, in reading order (19.12.2026): what Autark is (prompts/identity.md); "# Me", the agent's own
// SYSTEM.md (org/me.ts); "# How I work", Autark's six areas (org/standard.ts); "# What we settled here", the company page
// (company-page.ts); "## More tools", the kinds of tools beyond the turn's own offer. Everything about this place, the models
// and the moment is live (prompt-volatile.ts). It changes only with an own act (SYSTEM.md, the company page, a name or role),
// another tool offer or a new Autark. Each section has a fixed name (stableSections); a change to me, how or the company
// page starts a session fresh (agents/session-key.ts).
// Deterministic: the same inputs give byte-identical text.
// Owns: the section names, their order, the placeholder values of own texts from before.
// Never: timestamps, task state, memory or anything else per turn.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import type { EngineCaps } from '../engines/types.ts';
import '../contracts/people.ts';
import type { PromptTemplates } from './templates.ts';
import { coreInstructions, mainSkillsLine } from '../agent-core/prompt.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { withMe } from '../org/me.ts';
import { standardHow } from '../org/standard.ts';
import { ownHowIWork } from '../org/system-parts.ts';
import { securityOf } from '../../shared/model/system.ts';
import { companyPage } from './company-page.ts';
import { languageName } from './environment.ts';
import { moreToolsSection } from '../tools/builtin/tools-meta.ts';
import { offeredTools as engineTools } from '../agents/session-key.ts';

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
    language: languageName(profile?.language),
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

/** "# How I work": the agent's own version when its SYSTEM.md begins with one, else the company's from before, else Autark's. */
function howSection(services: RuntimeServices, templates: PromptTemplates, agent: Agent, own: string, values: Readonly<Record<string, string>>): string {
  const mode = safe(() => securityOf(services.settings.get()).mode, 'trust' as const);
  return own || safe(() => standardHow(templates, kindOf(agent, safe(() => services.org.list(), [] as Agent[])), values, mode), '');
}

/** "## More tools": the kinds of tools the agent may use beyond the turn's own offer (agents/session-key.ts), and how this engine writes a tool's name. */
export function moreToolsFor(services: RuntimeServices, input: { agent: Agent; mode: ModeInfo; route: RouteDecision }): string {
  const usable = safe(() => services.tools.specsFor(input.agent, input.mode), []);
  const caps = safe<Pick<EngineCaps, 'dynamicTools' | 'mcp' | 'ownTools'>>(() => services.engines.get(input.route.engine).caps, { dynamicTools: false, mcp: true, ownTools: true });
  const direct = safe(() => new Set(engineTools(services, input, caps).names), new Set<string>());
  return moreToolsSection(usable, direct, input.route.engine);
}

/** One section of the stable prompt under its fixed name: identity, me, how, company-page, more-tools. */
export interface StableSection { name: string; text: string }

/** The stable prompt's non-empty sections in reading order; joined by a blank line they are the system prompt (context/service.ts). */
export function stableSections(services: RuntimeServices, templates: PromptTemplates, input: { agent: Agent; mode: ModeInfo; route: RouteDecision; split?: boolean }): StableSection[] {
  const { agent } = input;
  const values = identityValues(services, agent);
  const own = ownHowIWork(safe(() => coreInstructions(services, agent), ''));
  const clean = (text: string): string => safe(() => services.secrets.redact(text), text);
  const sections: StableSection[] = [
    { name: 'identity', text: templates.render('identity', values, { agentId: agent.id }) },
    { name: 'me', text: clean(meSection(services, templates, agent, own.rest)) },
    { name: 'how', text: clean(howSection(services, templates, agent, own.how, values)) },
    { name: 'company-page', text: clean(companyPage(services, templates, input, values)) },
    { name: 'more-tools', text: moreToolsFor(services, input) },
  ];
  return sections.filter((section) => section.text.trim());
}
