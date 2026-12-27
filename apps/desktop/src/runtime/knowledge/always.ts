// The quoted "# My notes" block holds short always-skill bodies and pinned notes. The separate skill catalogue
// lists every always-skill by name and description, so a long or over-budget skill needs no second copy here.
// One cap (B-078 D12), skills alphabetical, then pinned notes oldest first. Past it each note keeps its pointer.
// Owns: these lines and their cap. Never: other memory, a body over its cap, or a pinned note left out.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { KnowledgeItem, ModeInfo, SkillInfo } from '../../shared/model/knowledge.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { dayName } from '../context/time.ts';

/** The one cap of the whole and described lines that always stand in the prompt; past it each stands by its pointer. */
export const ALWAYS_CHARS = 4000;
/** A text up to this size stands whole; a longer one by its description. */
export const WHOLE_CHARS = 1200;
const DESCRIPTION_CHARS = 300;

export interface AlwaysSet { skills: SkillInfo[]; notes: KnowledgeItem[] }

/** A member's line as it fits, and its pointer line for when it does not. */
interface AlwaysLine { full: string; pointer: string }

/** The always-skills this agent's route reaches in this mode and the pinned notes of its places (and this chat). */
export function alwaysSet(services: RuntimeServices, agent: Agent, mode: ModeInfo | undefined, conversationId?: string): AlwaysSet {
  let skills: SkillInfo[] = [];
  try { skills = mode ? services.skills.alwaysFor?.(agent, mode) ?? [] : []; } catch { skills = []; }
  let notes: KnowledgeItem[] = [];
  try { notes = services.knowledge.pinned(agent.id, conversationId); } catch { notes = []; }
  return { skills: [...skills].sort((a, b) => a.name.localeCompare(b.name)), notes };
}

function skillBody(services: RuntimeServices, agent: Agent, skill: SkillInfo): string {
  let body = '';
  try { body = services.skills.get(skill.name, agent.id)?.body.trim() ?? ''; } catch { body = ''; }
  return body && body.length <= WHOLE_CHARS ? `- ${skill.name} (skill): ${body.replace(/\s*\n\s*/g, ' ')}` : '';
}

function noteLine(item: KnowledgeItem, now: number, zone: string | undefined): AlwaysLine {
  const saved = `saved ${dayName(item.recordedAt, zone, now)}`; // the day only: an age in days would change the live part daily
  const where = `knowledge.open ${item.id.replace(/:/g, '/')}`;
  const pointer = `- ${item.title} (${where}; ${saved})`;
  if (item.body.length <= WHOLE_CHARS) return { full: `- ${item.title}: ${item.body.trim()} (${saved})`, pointer }; // line breaks and indentation stay: code means nothing without them
  return { full: `- ${item.title} – ${excerpt(item.description || item.body, DESCRIPTION_CHARS)} (${where}; ${saved})`, pointer };
}

/** Short skill bodies while they fit, then every pinned note whole, described or by pointer (B-080). */
export function alwaysLines(services: RuntimeServices, agent: Agent, set: AlwaysSet, zone: string | undefined): string[] {
  const now = services.clock.now();
  const lines: string[] = [];
  let used = 0;
  for (const skill of set.skills) {
    const line = skillBody(services, agent, skill);
    if (!line || used + line.length + 1 > ALWAYS_CHARS) continue;
    used += line.length + 1;
    lines.push(line);
  }
  for (const item of set.notes) {
    const { full, pointer } = noteLine(item, now, zone);
    const line = used + full.length + 1 <= ALWAYS_CHARS ? full : pointer;
    used += line.length + 1;
    lines.push(line);
  }
  return lines;
}
