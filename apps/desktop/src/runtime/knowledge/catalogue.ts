// 2.1.89 "# My skills": the catalogue of the classic skill system – each skill this agent's route reaches in its mode by its
// name and description, one line each, with the names of its pages; a skill's text and its pages load only when opened
// (knowledge.open <name>, <name>/<page>). The agent's own Main Skills first, then the mode's index (skills/service.ts
// indexFor: explicit, tagged, own, the rest – capped). The always-skills stand in "# My notes" (knowledge/always.ts) and
// are left out here. Rendered in the volatile prompt after "# My notes" (context/prompt-volatile.ts), so a new or changed
// skill reaches a running session as a delta and renews none; knowledge.find without a query shows the same lines.
// Deterministic: the same skills give the same bytes.
// Owns: the lines and their caps. Never: a skill's body or a page's text, or a skill the route does not reach.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo, SkillInfo } from '../../shared/model/knowledge.ts';

export const CATALOGUE_HEADING = '# My skills';
/** A description's share of its line; the first ~160 characters of a description carry it (resources/skills/skills). */
export const CATALOGUE_DESCRIPTION = 200;
/** Page names on a line at most; the skill's own text lists them all. Autark's own pages all fit, with room for the agent's. */
const PAGE_NAMES = 12;

/** The catalogue's skills: own Main Skills, then the mode's index, each once – without the always-skills when `withoutAlways`. */
export function catalogueSkills(services: RuntimeServices, agent: Agent, mode: ModeInfo, withoutAlways = true): SkillInfo[] {
  const seen = new Set<string>();
  if (withoutAlways) {
    try { for (const info of services.skills.alwaysFor?.(agent, mode) ?? []) seen.add(info.name); } catch { /* none */ }
  }
  const out: SkillInfo[] = [];
  const add = (info: SkillInfo) => {
    if (seen.has(info.name) || !info.description.trim()) return;
    seen.add(info.name);
    out.push(info);
  };
  for (const info of services.skills.list(agent.id)) if (info.main && info.ownerAgentId === agent.id) add(info);
  for (const info of services.skills.indexFor(agent, mode)) add(info);
  return out;
}

/** A description to `max` characters, cut after a whole word, so the line reads as words and not as a broken one. */
export function catalogueDescription(description: string, max = CATALOGUE_DESCRIPTION): string {
  const flat = description.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const head = flat.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  return `${(space > max / 2 ? head.slice(0, space) : head).replace(/[\s,;:–-]+$/u, '')}…`;
}

/** "- autark – I open this when … (pages: settings, look …)". */
export function catalogueLine(services: RuntimeServices, agent: Agent, info: SkillInfo): string {
  let pages: string[] = [];
  try { pages = (services.skills.pages?.(info.name, agent.id) ?? []).map((page) => page.name); } catch { pages = []; }
  const shown = pages.length > PAGE_NAMES ? [...pages.slice(0, PAGE_NAMES), `+${pages.length - PAGE_NAMES}`] : pages;
  return `- ${info.name} – ${catalogueDescription(info.description)}${shown.length ? ` (pages: ${shown.join(', ')})` : ''}`;
}

/** The catalogue's lines ([] when the route reaches none). */
export function catalogueLines(services: RuntimeServices, agent: Agent, mode: ModeInfo, withoutAlways = true): string[] {
  return catalogueSkills(services, agent, mode, withoutAlways).map((info) => catalogueLine(services, agent, info));
}

/** "# My skills" with its one line of use, '' without a mode or skills. */
export function catalogueSection(services: RuntimeServices, agent: Agent, mode: ModeInfo | undefined): string {
  if (!mode) return '';
  const lines = catalogueLines(services, agent, mode);
  if (!lines.length) return '';
  return [
    CATALOGUE_HEADING,
    'Before work of a kind one of these covers, I open it: knowledge.open <name> loads its text and lists its pages; knowledge.open <name>/<page> loads one page.',
    ...lines,
  ].join('\n');
}
