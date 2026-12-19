// The STABLE system prompt, in reading order: "# Who I am" (identity.md); "# My SYSTEM.md" (the file without comments,
// then the standard's "# How I work" unless the file has its own – org/standard.ts); "## My environment"
// (environment.ts); "## Skills"; "## More tools" (tools-meta.ts); "## Rich answers" (shared/blocks/prompt.ts); the mode
// (always the agent's own); "## What <the person> and I agreed" (security/agreements.ts).
// It changes only with an own act (SYSTEM.md, settings, org, mode, skills), this PC or app version, or the tool offer
// (a phone paired, adb installed, an embedding model up or down). No model tier: 'lite' rich answers only for a model
// that runs here (runsHere). Each section has a fixed name (stableSections), so a resumed session hears only the changed
// lines of those it should (agents/stable-delta.ts). Deterministic: the same inputs give byte-identical text.
// Owns: the placeholder values, section names and order.
// Never: timestamps, task state, memory or anything else per turn (prompt-volatile.ts).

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
import { STANDARD, standardHow } from '../org/standard.ts';
import { ownHowIWork } from '../org/system-parts.ts';
import { environmentSection, languageName, offeredTools } from './environment.ts';
import { moreToolsSection } from '../tools/builtin/tools-meta.ts';
import { offeredTools as engineTools } from '../agents/session-key.ts';
import path from 'node:path';
import { SECURITY_DIR, type SecurityMode, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { securityOf } from '../../shared/model/system.ts';
import { inFullAutark } from '../security/full-autark.ts';
import { securityTopics } from '../security/topics.ts';
import { agreementsSection } from '../security/agreements.ts';
import type { Account } from '../../shared/model/providers.ts';
import { localRuntime } from '../engines/provider-outage.ts';


const MAX_REPORTS = 15;
const SKILL_DESCRIPTION_CHARS = 300;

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

/** Mode instructions without a first heading that only repeats the section's own ("# Writing mode"); any other heading is an instruction. */
function modeBody(mode: ModeInfo): string {
  const text = mode.instructions.replace(/\r\n?/g, '\n').trim();
  const title = /^#[ \t]+(.*)/.exec(text);
  const own = [mode.name, mode.key].flatMap((word) => [word, `${word} mode`]).map((word) => word.toLowerCase());
  return title && own.includes(title[1].trim().toLowerCase()) ? text.slice(title[0].length).trim() : text;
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
  const direct = input.direct ? new Set(input.direct) : safe(() => new Set(engineTools(services, input, caps).names), new Set<string>());
  return moreToolsSection(usable, direct, input.route.engine); // the engine's own names for our tools
}

/**
 * KI-Texte 02.12.2026: "## Language" – the language agreement (prompts/language.md: my own copy, the company's, else the
 * standard – CEO 14.12.2026, English only: English inside the team, with the person their language).
 */
export function languageSection(templates: PromptTemplates, agent: Agent, values: Readonly<Record<string, string>>): string {
  const text = safe(() => templates.renderText('language', values, { agentId: agent.id }), '');
  return text ? ['## Language', text].join('\n') : '';
}

/** "## What <name> and I agreed": the security mode, its switches and texts (security/agreements.ts; '' when they cannot be read). */
export function securitySection(services: RuntimeServices, name: string, agentId?: string, split = false): string {
  return safe(() => {
    const topics = securityTopics(services);
    const text = (mode: SecurityMode, topic: SecurityTopic) => { const own = topics.text(mode, topic, agentId); return safe(() => services.secrets.redact(own), own); };
    return agreementsSection({ security: securityOf(services.settings.get()), name, folder: (mode) => path.join(services.paths.data, SECURITY_DIR, mode), text,
      ...(agentId && !split && inFullAutark(services, agentId) ? { full: topics.fullText() } : {}) }); // a split part keeps the Trust AI text
  }, '');
}

/**
 * My SYSTEM.md as the prompt reads it, the comments gone: first who I am in my work – my role and what I have here, the
 * file's own part – then how I work (owner 06.12.2026: who one is and what one does there first, then how): the file's
 * own "# How I work" when it begins with one, else the team's standard (org/standard.ts: its parts for my kind and this
 * PC's mode; the app's own text or the company's copy), read now, so a new standard reaches me with my next turn.
 * Beside the whole text: `standard`, the app's own part of it ('' when that is mine or the company's), and `own`, the rest
 * with the kind and the mode the standard was picked for – another kind or mode is no new version of a text.
 */
export function systemMdText(services: RuntimeServices, templates: Pick<PromptTemplates, 'renderText' | 'resolve'>, agent: Agent, values: Readonly<Record<string, string>>): { text: string; own: string; standard: string } {
  const mine = ownHowIWork(coreInstructions(services, agent));
  const mode = safe(() => securityOf(services.settings.get()).mode, 'trust' as const);
  const kind = kindOf(agent, safe(() => services.org.list(), [] as Agent[]));
  const how = mine.how || safe(() => standardHow(templates, kind, values, mode), '');
  const company = companyHow(templates, values);
  const standard = !mine.how && safe(() => templates.resolve(STANDARD).level === 'standard', false) ? how : '';
  return {
    text: [mine.rest, how, company].filter(Boolean).join('\n\n'),
    own: [mine.rest, standard ? `${kind} ${mode}` : how, company].join('\u0000'),
    standard,
  };
}

/**
 * Owner 07.12.2026: the company's own lines on how agents work (the company's copy of the text company-how
 * at <data>/prompts/company-how.md) – under "# How I work", the standard's or the agent's own, for every agent; they add
 * to it, so the standard keeps coming with updates. Its standard is empty: '' when the company wrote none.
 */
export function companyHow(templates: Pick<PromptTemplates, 'renderText'>, values: Readonly<Record<string, string>>): string {
  const text = safe(() => templates.renderText('company-how', values), '');
  return text ? [`## How we work here (${values.user_name || 'the person'})`, text].join('\n') : '';
}

/** One section of the stable prompt under its fixed name (identity, system-md, environment, skills, more-tools, rich-answers, mode, security, language); `own` and `standard`: systemMdText. */
export interface StableSection { name: string; text: string; own?: string; standard?: string }

/** The stable prompt's non-empty sections in reading order; joined by a blank line they are the system prompt (context/service.ts). */
export function stableSections(services: RuntimeServices, templates: PromptTemplates, input: { agent: Agent; mode: ModeInfo; route: RouteDecision; direct?: readonly string[]; split?: boolean }): StableSection[] {
  const { agent, mode, route } = input;
  const offered = offeredTools(services, agent, mode); // one offer for the skills line and the environment (the turn's own rule)
  const values = identityValues(services, agent);
  const file = systemMdText(services, templates, agent, values);
  const sections: StableSection[] = [
    { name: 'identity', text: templates.render('identity', values) },
    { name: 'system-md', text: systemMdSection(services, agent, file.text ? safe(() => services.secrets.redact(file.text), file.text) : ''), own: file.own, standard: file.standard },
    { name: 'environment', text: environmentSection(services, { agent, mode, route }, offered) }, // this PC, workspace, web, screen
    { name: 'skills', text: skillsSection(services, templates, agent, mode, offered) },
    { name: 'more-tools', text: moreToolsFor(services, input) },
    { name: 'rich-answers', text: blockLine(blockOptions(services, { agent, mode, route })) }, // one line; the quick reference is ui.help "blocks"
    { name: 'mode', text: modeSection(mode) },
    { name: 'security', text: securitySection(services, values.user_name, agent.id, input.split) }, // owner 19.11.2026: Trust AI mode or Secure mode
    { name: 'language', text: languageSection(templates, agent, values) }, // KI-Texte 02.12.2026: how the team writes
  ];
  return sections.filter((section) => section.text.trim());
}

// Whether a turn's model runs on this PC (local provider or loopback server) – such a turn gets the short block prompt.
/** True when the route's account runs its model on this PC (localRuntime); false for no account or one that cannot be read. */
export function runsHere(accounts: { get(id: string): Pick<Account, 'provider' | 'baseUrl'> | undefined }, accountId: string | undefined): boolean {
  if (!accountId) return false;
  try { const account = accounts.get(accountId); return account ? localRuntime(account) : false; } catch { return false; }
}
