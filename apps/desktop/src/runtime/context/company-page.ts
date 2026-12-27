// "# What we settled here": what the people of this company settled for every agent – the one place for it beside an
// agent's SYSTEM.md and its notes. The page itself is <data>/prompts/company-how.md (Settings › AI texts); below it stands
// what was written in the older places, each under its own heading, so nothing a company wrote is lost: how the person
// wants to be spoken to (profile.notes), an own language or skills text, Trust AI's two notes (profile.deviceUse and
// profile.companyNote), the security texts of the mode in force, a mode they made. Autark's own standards of the other places
// are not here: they are in the six areas (org/standard.ts) or in the live block; the security texts stand whole, written or
// default (Settings › Security prefills and edits each one).
// Deterministic: the same files and settings give the same bytes.
// Owns: this section, its order and headings. Never: writes a file, shows a shipped text other than a security default.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import { SECURITY_LABELS, SECURITY_TOPICS, TRUST_TOPICS, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { companyNoteText, deviceUseText } from '../../shared/model/device-use.ts';
import { securityOf } from '../../shared/model/system.ts';
import { securityTopics } from '../security/topics.ts';
import { offeredTools } from './environment.ts';
import { renderTemplate, type PromptTemplates } from './templates.ts';

export const COMPANY_HEADING = '# What we settled here';

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

const part = (heading: string, text: string): string => (text.trim() ? `## ${heading}\n${text.trim()}` : '');

/** Mode instructions without a first heading that only repeats the section's own ("# Writing mode"); any other heading is an instruction. */
function modeBody(mode: ModeInfo): string {
  const text = mode.instructions.replace(/\r\n?/g, '\n').trim();
  const title = /^#[ \t]+(.*)/.exec(text);
  const own = [mode.name, mode.key].flatMap((word) => [word, `${word} mode`]).map((word) => word.toLowerCase());
  return title && own.includes(title[1].trim().toLowerCase()) ? text.slice(title[0].length).trim() : text;
}

/** A mode a person made, by its text (its description when it has none); '' for one of Autark's: its tools and model are its effect. */
export function modeSection(mode: ModeInfo): string {
  return mode.source === 'user' ? part(`Mode: ${mode.name}`, modeBody(mode) || mode.description) : '';
}

/**
 * The security texts of the mode in force, each as Settings › Security shows it (21.12.2026, owner 1.1.2 #361): the agent's
 * own copy, else the company's file, else Autark's default – so an unsaved topic gives the agents the text the page prefills.
 * Full Autark reads them all too, "How we decide" included (owner 22.12.2026, 1.1.2 #376: just as much about care); its own
 * line in "# Where I am" (security/agreements.ts) says what it may take on its own beside them.
 */
function securityTexts(services: RuntimeServices, agent: Agent): string[] {
  return safe(() => {
    const { mode } = securityOf(services.settings.get());
    const topics = securityTopics(services);
    const read = (topic: SecurityTopic): string => topics.text(mode, topic, agent.id);
    return (mode === 'trust' ? TRUST_TOPICS : SECURITY_TOPICS).map((topic) => part(topic === 'general' ? 'How we decide' : SECURITY_LABELS[topic], read(topic)));
  }, []);
}

/** Trust AI's two notes (Settings › Security): the person's own for their devices, then the one for the whole company. */
function trustNotes(services: RuntimeServices): string[] {
  return safe(() => {
    const settings = services.settings.get();
    const company = companyNoteText(settings);
    // Said also when it stands alone: this PC's old choice and the security texts can differ from it too.
    const careful = company && '\n\nWhere this and another text of my prompt differ, the more careful one holds.';
    return [part('Who uses which devices', deviceUseText(settings)), part('What holds for the whole company', company + careful)];
  }, []);
}

/** Keep older company and agent wording, never a second (and session-keyed) copy of the live catalogue. */
function skillsText(services: RuntimeServices, templates: PromptTemplates, agent: Agent, mode: ModeInfo): string {
  const template = templates.text('skills', { agentId: agent.id });
  if (!template) return '';
  const offered = offeredTools(services, agent, mode);
  const has = (name: string) => (offered.has(name) ? 'yes' : '');
  const tools = { has_knowledge_find: has('knowledge.find'), has_knowledge_open: has('knowledge.open') };
  const full = renderTemplate(template, { ...tools, skills: 'See “My skills” in the live context.', count: 'see “My skills”' });
  if (!/\{\{[#^]skills\}\}/.test(template)) return full;
  // Both instructions stay in force, conditional on the live list, without renewing the thread on empty ↔ non-empty.
  const empty = renderTemplate(template, { ...tools, skills: '', count: '0' });
  if (full === empty) return full;
  return [full && 'If “My skills” has entries:\n' + full, empty && 'If “My skills” is empty or absent:\n' + empty].filter(Boolean).join('\n\n');
}

/** The section ('' when nothing is settled yet). `values`: the placeholder values an own copy from before may use. */
export function companyPage(services: RuntimeServices, templates: PromptTemplates, input: { agent: Agent; mode: ModeInfo; split?: boolean }, values: Readonly<Record<string, string>>): string {
  const { agent, mode } = input;
  const notes = safe(() => services.settings.get().profile?.notes?.trim() ?? '', '');
  const text = [
    safe(() => templates.renderText('company-how', values), '').trim(),
    notes && part(`How ${values.user_name || 'the person'} wants to be spoken to`, notes),
    part('Language', safe(() => templates.renderText('language', values, { agentId: agent.id }), '')),
    safe(() => skillsText(services, templates, agent, mode), '').trim(),
    ...trustNotes(services),
    ...securityTexts(services, agent),
    modeSection(mode),
  ].filter(Boolean).join('\n\n');
  return text ? `${COMPANY_HEADING}\n${text}` : '';
}
