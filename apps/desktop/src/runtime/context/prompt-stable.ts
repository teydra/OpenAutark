// The STABLE system prompt, in reading order: (1) "# Who I am" (identity.md: facts of me and my place); (2) "# My SYSTEM.md"
// (one line on its folder, then my whole standing text: the file without its comments – my role, what I have here – and
// after it the shipped standard's "# How I work" of my kind – read here, every time, org/standard.ts – unless the file
// has its own, which then stands there instead); (3) "## My environment" (environment.ts);
// (4) "## Skills" (skills.md and my main skills); (5) "## More tools": a shortlist of tools my mode offers beyond the engine's
// direct ones, one line each (tools-meta.ts moreToolsSection); (6) "## Rich answers" (shared/blocks/prompt.ts); (7) the
// mode; (8) "## What <the person> and I agreed": the security mode and its texts (owner 19.11.2026,
// security/agreements.ts – the texts are files, security/topics.ts); (9) last, "## From <the person>": the agent's
// HUMAN.md (agent-core/human.ts – owner 15.11.2026: the person's lines, "unten angehängt"); the person and the agent
// change it, no update does. The mode is always the agent's own (agents/turn-prepare.ts).
// Nothing here moves by itself: it changes only with the agent's or the person's own act (SYSTEM.md, settings, org,
// mode, skills index empty ↔ not, a learned tool at a fresh session) or with this PC or app version. What follows the
// tools that can work here (`offered`, the More-tools list – tools/registry.ts) moves also when a phone is paired or
// unpaired, adb is installed on this PC, or an embedding model becomes able to serve or stops – never with a cable.
// The text knows no model tier: the rich-answer line is 'lite' only for a model that runs on the person's own machine
// (runsHere – its account, not the catalog tier),
// so a turn that moves between small, strong and frontier models keeps the same text (S2 17.11.2026).
// Each section has a fixed name (stableSections): a resumed session keeps the text it started with, and only a section that
// changed reaches it, as changed lines in its live block (agents/volatile-delta.ts stableDelta).
// Owns: the placeholder values, section names and order. Deterministic: the same agent, mode, engine, local-or-not model and
// settings give byte-identical text.
// Never: timestamps, task state, memory or anything else that changes per turn (the live part, prompt-volatile.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo, SkillInfo } from '../../shared/model/knowledge.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import type { EngineCaps } from '../engines/types.ts';
import { blockLine } from '../../shared/blocks/prompt.ts';
import type { PromptOptions } from '../../shared/blocks/prompt.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { toWireName } from '../engines/shared.ts';
import { UI_HELP_TOOL } from '../tools/builtin/ui.ts';
import type { PromptTemplates } from './templates.ts';
import '../contracts/people.ts';
import { coreInstructions, mainSkillsSection, systemMdSection } from '../agent-core/prompt.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { standardHow } from '../org/standard.ts';
import { ownHowIWork } from '../org/system-parts.ts';
import { environmentSection, languageName, offeredTools } from './environment.ts';
import { moreToolsSection } from '../tools/builtin/tools-meta.ts';
import { runsHere } from './lean.ts';
import { offeredTools as engineTools } from '../agents/session-key.ts';
import path from 'node:path';
import { SECURITY_DIR, type SecurityMode, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { aiOf, securityOf } from '../../shared/model/system.ts';
import { securityTopics } from '../security/topics.ts';
import { agreementsSection } from '../security/agreements.ts';

const MAX_REPORTS = 15;
const SKILL_DESCRIPTION_CHARS = 300;

export { languageName };

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

/** Placeholder values for the identity template. */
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

/**
 * Block-prompt options: 'lite' only when the turn's account runs its model on this PC (runsHere, the same decision as the lean
 * standing text – never the catalog tier, which says what kind of model it is, not where it runs), 'full' (mini-apps included) for every other, and the ui.help tool
 * under the name engines see – only when this agent's mode really offers it (the same rule as the turn's tool offer), so
 * the prompt never names a missing tool.
 */
export function blockOptions(services: RuntimeServices, input: { agent: Agent; mode: ModeInfo; route: RouteDecision }): PromptOptions {
  const offered = safe(() => services.tools.specsFor(input.agent, input.mode).some((spec) => spec.name === UI_HELP_TOOL), false);
  return { tier: runsHere(services.accounts, input.route.accountId) ? 'lite' : 'full', ...(offered ? { helpTool: toWireName(UI_HELP_TOOL) } : {}) };
}

/** Mode instructions without a leading "# <Mode> mode" heading (the section has its own). */
function modeBody(mode: ModeInfo): string {
  return mode.instructions.replace(/\r\n?/g, '\n').replace(/^\s*#\s[^\n]*\n+/, '').trim();
}

/** B-049 F5: the mode's one-line description only when it has no instructions (they say the same at length); '' for a mode
 *  whose file holds only its heading and no description – then the prompt has no mode part at all. */
export function modeSection(mode: ModeInfo): string {
  const body = modeBody(mode) || mode.description.trim();
  return body ? [`## Mode: ${mode.name}`, body].join('\n') : '';
}

/**
 * "## Skills": the fact line of skills.md (naming knowledge.find / knowledge.open only where `offered` has them) and my main
 * skills by name and description. '' when I have neither (an empty index and no main skill).
 */
export function skillsSection(services: RuntimeServices, templates: PromptTemplates, agent: Agent, mode: ModeInfo, offered: ReadonlySet<string> = offeredTools(services, agent, mode)): string {
  const skills = safe(() => services.skills.indexFor(agent, mode), []);
  const line = (skill: SkillInfo) => `- ${skill.name} – ${excerpt(skill.description, SKILL_DESCRIPTION_CHARS)}`;
  const has = (name: string) => (offered.has(name) ? 'yes' : '');
  const fact = skills.length ? templates.render('skills', { skills: skills.map(line).join('\n'), count: String(skills.length), has_knowledge_find: has('knowledge.find'), has_knowledge_open: has('knowledge.open') }) : '';
  const main = mainSkillsSection(services, agent);
  if (!main) return fact;
  return [fact || '## Skills', main].join('\n');
}

/**
 * "## More tools": a shortlist beyond the direct tools – the turn's own offer (agents/session-key.ts), or `direct`,
 * the names a resumed session holds from its start.
 */
export function moreToolsFor(services: RuntimeServices, input: { agent: Agent; mode: ModeInfo; route: RouteDecision; direct?: readonly string[] }): string {
  const usable = safe(() => services.tools.specsFor(input.agent, input.mode), []);
  const caps = safe<Pick<EngineCaps, 'dynamicTools' | 'mcp' | 'ownTools'>>(() => services.engines.get(input.route.engine).caps, { dynamicTools: false, mcp: true, ownTools: true }); // unknown: a CLI engine over the hub
  const lean = runsHere(services.accounts, input.route.accountId); // 3.4.77a: a model on this PC (lean.ts)
  const direct = input.direct ? new Set(input.direct) : safe(() => new Set(engineTools(services, input, caps, lean).names), new Set<string>());
  return moreToolsSection(usable, direct, input.route.engine, lean); // the engine's own names for our tools
}

/** "## From <name>": the agent's HUMAN.md, the person's lines to this agent, last ('' when it has none). */
export function humanSection(services: RuntimeServices, agent: Agent, name: string): string {
  const own = safe(() => services.agentCore?.human(agent.id) ?? '', '');
  return own ? [`## From ${name}`, safe(() => services.secrets.redact(own), own)].join('\n') : '';
}

/**
 * KI-Texte 02.12.2026: "## Language" – the language agreement (prompts/language.md: my own copy, the company's, else the
 * standard of the variant Settings › AI chose – the team writes in the person's language, or English inside the team).
 */
export function languageSection(services: RuntimeServices, templates: PromptTemplates, agent: Agent, values: Readonly<Record<string, string>>): string {
  const variant = safe(() => (aiOf(services.settings.get()).language === 'english' ? 'english' : undefined), undefined);
  const text = safe(() => templates.renderText('language', values, { agentId: agent.id, ...(variant ? { variant } : {}) }), '');
  return text ? ['## Language', text].join('\n') : '';
}

/** "## What <name> and I agreed": the security mode, its switches and texts (security/agreements.ts; '' when they cannot be read). */
export function securitySection(services: RuntimeServices, name: string, agentId?: string): string {
  return safe(() => {
    const topics = securityTopics(services);
    const text = (mode: SecurityMode, topic: SecurityTopic) => { const own = topics.text(mode, topic, agentId); return safe(() => services.secrets.redact(own), own); };
    return agreementsSection({ security: securityOf(services.settings.get()), name, folder: (mode) => path.join(services.paths.data, SECURITY_DIR, mode), text });
  }, '');
}

/**
 * My SYSTEM.md as the prompt reads it, the comments gone: first who I am in my work – my role and what I have here, the
 * file's own part – then how I work (owner 06.12.2026: who one is and what one does there first, then how): the file's
 * own "# How I work" when it begins with one, else the team's standard (org/standard.ts: its parts for my kind and this
 * PC's mode; the app's own text or the company's copy), read now, so a new standard reaches me with my next turn.
 * `lean` (3.4.77a): a model on this PC reads the standard without its {{^lean}} parts (context/lean.ts).
 */
export function systemMdText(services: RuntimeServices, templates: Pick<PromptTemplates, 'renderText'>, agent: Agent, values: Readonly<Record<string, string>>, lean = false): string {
  const own = ownHowIWork(coreInstructions(services, agent));
  const mode = safe(() => securityOf(services.settings.get()).mode, 'trust' as const);
  const how = own.how || safe(() => standardHow(templates, kindOf(agent, safe(() => services.org.list(), [] as Agent[])), values, mode, lean), '');
  return [own.rest, how, companyHow(templates, values)].filter(Boolean).join('\n\n');
}

/**
 * Owner 07.12.2026: the company's own lines on how agents work (Settings › AI, the company's copy of the text company-how
 * at <data>/prompts/company-how.md) – under "# How I work", the standard's or the agent's own, for every agent; they add
 * to it, so the standard keeps coming with updates. Its standard is empty: '' when the company wrote none.
 */
export function companyHow(templates: Pick<PromptTemplates, 'renderText'>, values: Readonly<Record<string, string>>): string {
  const text = safe(() => templates.renderText('company-how', values), '');
  return text ? [`## How we work here (${values.user_name || 'the person'}, Settings › AI)`, text].join('\n') : '';
}

/** One section of the stable prompt under its fixed name (identity, system-md, environment, skills, more-tools, rich-answers, mode, security, human). */
export interface StableSection { name: string; text: string }

/** The stable prompt's non-empty sections in reading order; joined by a blank line they are the system prompt (context/service.ts). */
export function stableSections(services: RuntimeServices, templates: PromptTemplates, input: { agent: Agent; mode: ModeInfo; route: RouteDecision; direct?: readonly string[] }): StableSection[] {
  const { agent, mode, route } = input;
  const offered = offeredTools(services, agent, mode); // one offer for the skills line and the environment (the turn's own rule)
  const values = identityValues(services, agent);
  const file = systemMdText(services, templates, agent, values, runsHere(services.accounts, route.accountId));
  const sections: StableSection[] = [
    { name: 'identity', text: templates.render('identity', values) },
    { name: 'system-md', text: systemMdSection(services, agent, file ? safe(() => services.secrets.redact(file), file) : '') },
    { name: 'environment', text: environmentSection(services, { agent, mode, route }, offered) }, // this PC, workspace, web, screen
    { name: 'skills', text: skillsSection(services, templates, agent, mode, offered) },
    { name: 'more-tools', text: moreToolsFor(services, input) },
    { name: 'rich-answers', text: blockLine(blockOptions(services, { agent, mode, route })) }, // one line; the quick reference is ui.help "blocks"
    { name: 'mode', text: modeSection(mode) },
    { name: 'security', text: securitySection(services, values.user_name, agent.id) }, // owner 19.11.2026: Trust AI mode or Secure mode
    { name: 'language', text: languageSection(services, templates, agent, values) }, // KI-Texte 02.12.2026: how the team writes
    { name: 'human', text: humanSection(services, agent, values.user_name) }, // owner 15.11.2026: the person's own lines stand last
  ];
  return sections.filter((section) => section.text.trim());
}

