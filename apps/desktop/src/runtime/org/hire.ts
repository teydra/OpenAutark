// Hiring (OrgService.create): the new agent, checked against the org before anything is saved. Any agent may hire:
// the new agent reports to the creator unless another manager is named. A human – the owner or (F13) a CEO person –
// hires as the person does. A template that reports to the human (the
// secretary) is a step apart from the company: hired by an agent she still works for the person (role, mode and
// instructions come from the template only). Placed in the template's area (areaKind/forKind in
// org/spaces.ts), a same-kind manager's first.
// Every new agent starts with a small SYSTEM.md (org/me.ts: resources/prompts/system.md filled in): its name and role, one
// line for who leads or does not, and its job – the template's or the creator's text, which the agent rewrites as it learns
// the work. How it works is not copied: the prompt reads Autark's shipped text (context/prompt-stable.ts). For a template
// hire by an agent the creator's text stands below the template's (withTemplateBody). A text with headings of its own stands
// below the head; one that begins with "# Me" or "# How I work" is a whole SYSTEM.md. A hire without a name gets a free human first name (org/first-names.ts); a taken name gets a number;
// the template's role stays its role. How far the team goes on this PC is no line of SYSTEM.md: the security mode stands
// in the live block "Where I am" (security/agreements.ts). A hire starts without a fixed effort (modelPolicy {}).
// Owns: these hiring rules and the new agent's fields. Never: saves it or emits events
// (org/service.ts), or reads the database itself – the org facts come from the caller.

import { WorkforceError } from '../../shared/errors.ts';
import { MAX_SYSTEM_MD } from '../../shared/model/agent-core.ts';
import { newId } from '../../shared/ids.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import type { Agent, AgentTemplate, Space } from '../../shared/model/org.ts';
import type { OrgService } from '../contracts.ts';
import { defaultAvatar } from './avatar.ts';
import { freeFirstName } from './first-names.ts';
import { areaKind } from './spaces.ts';
import { beginsWithMe, HAVE_HEADING, isRoleHeading, WORK_HEADING } from './system-parts.ts';
import { cleanMode, cleanName, cleanSkills, cleanText, ROLE_MAX } from './validate.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { withoutOldStandard, type StandardKind } from './standard.ts';

export type CreateInput = Parameters<OrgService['create']>[0];

/** The org facts a hire is checked against. */
export interface HireFacts {
  template(key: string): AgentTemplate | undefined;
  /** Throws when the org is full. */
  checkRoom(): void;
  requireActive(id: string): Agent;
  nameTaken(name: string): boolean;
  uniqueName(base: string): string;
  space(id: string): Space | undefined;
  /** The active space of an area kind (created on demand), near the manager's space. */
  spaceForKind(kind: Space['kind'], near?: string): Space | undefined;
  now(): number;
  /** identity-sync P4: the new agent's id (runtime/numbers syncedId – this device's next stamp); absent: an old-shape id. */
  newId?(): string;
  /** The small SYSTEM.md of `kind` filled in for the new agent; absent or '' = none. */
  systemMd?(facts: { name: string; role: string; job: string }, kind: StandardKind): string | undefined;
}

/** The longest instructions a hire takes (cleanText's limit below). */
const MAX_INSTRUCTIONS = MAX_SYSTEM_MD; // one cap for SYSTEM.md (shared/model/agent-core.ts)

/** The line index of a real "## What I have here" heading – one inside a ``` or ~~~ fenced example is no section; -1 without. */
function haveAt(lines: string[]): number {
  let fence = '';
  return lines.findIndex((line) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) fence = !fence ? mark : mark[0] === fence[0] && mark.length >= fence.length ? '' : fence;
    return !fence && !mark && line.trim() === HAVE_HEADING;
  });
}

/** `text` split at "## What I have here": what stands above it and that part itself ('' without one). */
export function splitAtHave(text: string): { head: string; tail: string } {
  const lines = text.split('\n');
  const at = haveAt(lines);
  if (at < 0) return { head: text.trim(), tail: '' };
  return { head: lines.slice(0, at).join('\n').trim(), tail: lines.slice(at).join('\n').trim() };
}

const firstLine = (text: string): string => text.trim().split('\n', 1)[0]?.trim() ?? '';

/**
 * The new agent's SYSTEM.md: `body` as the job in the filled-in template (a role heading on top of it goes: the template
 * says it). A body that begins with another heading stands below the head instead; a whole SYSTEM.md is taken as it is.
 * When both would not fit, the body alone.
 */
export function withSystemMd(body: string, template: (job: string) => string | undefined): string {
  const given = body.trim();
  if (beginsWithMe(given) || firstLine(given) === WORK_HEADING) return body;
  const own = isRoleHeading(firstLine(given)) ? given.split('\n').slice(1).join('\n').trim() : given;
  const prose = !own.startsWith('#');
  const head = template(prose ? own : '')?.trim();
  if (!head) return body;
  const text = prose ? head : `${head}\n\n${own}`;
  return text.length <= MAX_INSTRUCTIONS ? text : body;
}

/**
 * An agent's "who you are" for a template hire joins the template's body, as patterns/library.ts does – a head keeps
 * head.md. The body goes first; an own part that starts with the role heading keeps it on top and gets the body before
 * its "## What I have here". A whole SYSTEM.md or a text that already holds the body is taken as it is.
 */
export function withTemplateBody(own: string, base: string | undefined): string {
  const body = base?.trim() ?? '';
  const text = own.trim();
  if (!body || !text || firstLine(text) === WORK_HEADING || text.includes(body)) return own;
  if (!isRoleHeading(firstLine(text))) return `${body}\n\n${text}`;
  const { head, tail } = splitAtHave(text);
  return [head, body, tail].filter(Boolean).join('\n\n');
}

/** The agent `input` hires and its first SYSTEM.md (`instructions`), validated; throws a user-safe WorkforceError. */
export function hiredAgent(input: CreateInput, org: HireFacts): { agent: Agent; instructions: string } {
  const template = input.template ? org.template(input.template) : undefined;
  if (input.template && !template) throw new WorkforceError('not_found', 'This agent template does not exist.', { details: { template: input.template } });
  org.checkRoom();
  const creator = input.createdBy;
  const human = isHumanActor(creator); // the owner or (F13) a CEO person hires as the person does; anyone else is an agent
  if (!human) org.requireActive(creator);

  const toHuman = template?.reportsTo === 'human';
  const managerId = toHuman ? undefined : input.managerId ?? (human ? undefined : creator);
  const boss = managerId ? org.requireActive(managerId) : undefined;
  const given: Pick<CreateInput, 'role' | 'instructions' | 'mode'> = toHuman && !human ? {} : input;

  const now = org.now();
  const id = org.newId?.() ?? newId('ag', now);
  // B-047 (D9): no name given – a free human first name (the template's role stays the role); all taken – the old "Writer 2".
  let name = cleanName(input.name ?? freeFirstName(id, (candidate) => org.nameTaken(candidate)) ?? template?.name ?? 'Agent');
  if (org.nameTaken(name)) name = org.uniqueName(name);
  const target = input.spaceId ? org.space(input.spaceId) : undefined;
  if (input.spaceId && !target) throw new WorkforceError('not_found', 'This space no longer exists.');
  if (target?.archivedAt) throw new WorkforceError('conflict', 'This space is archived.');
  const role = cleanText(given.role ?? template?.role ?? '', 'role', ROLE_MAX).trim();
  const own = !given.instructions?.trim() ? undefined : cleanText(given.instructions, 'instructions', MAX_INSTRUCTIONS);
  const joined = !human && own !== undefined ? withTemplateBody(own, template?.instructions) : undefined;
  const body = joined !== undefined && joined.length <= MAX_INSTRUCTIONS ? joined : cleanText(own ?? template?.instructions ?? '', 'instructions', MAX_INSTRUCTIONS);
  const agent: Agent = {
    id,
    name,
    role,
    avatar: defaultAvatar(id, name),
    spaceId: input.spaceId,
    managerId,
    mode: cleanMode(given.mode ?? template?.mode ?? 'general'),
    skills: template ? cleanSkills(template.skills) : [],
    modelPolicy: {},
    status: 'idle',
    template: template?.key,
    createdBy: creator,
    createdAt: now,
    updatedAt: now,
  };
  const kind = kindOf(agent, []);
  const instructions = withoutOldStandard(withSystemMd(body, (job) => org.systemMd?.({ name, role, job }, kind)));
  // After validation (no space left behind by a refused hire): the area, a same-kind manager's first.
  const area = areaKind(template);
  if (!agent.spaceId && area) agent.spaceId = org.spaceForKind(area, boss?.spaceId)?.id;
  if (!agent.spaceId) delete agent.spaceId;
  if (!agent.managerId) delete agent.managerId;
  if (!agent.template) delete agent.template;
  return { agent, instructions };
}
