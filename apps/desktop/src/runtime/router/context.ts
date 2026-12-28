// What the task router knows when it places work (task router, 07.12.2026, owner: "eine Intelligenz, die alle möglichen
// Informationen über das System hat … über die ganzen Chats … und über die ganzen KIs"): one card per target – an agent's
// name, role, kind (lead, personal manager, specialist), whom it reports to, its team, the job in its
// SYSTEM.md, its open work and its named chats, and the PC its work would wait for; a colleague's title and open work – then the work itself, the open work
// similar to it (tasks/related.ts, the one text match) and the company picture (router/picture.ts).
// A target is {id, kind, label, description}: agents and people (tasks/give.ts candidates), and for a line from the bubble
// "keep it, nobody acts" (tasks/keep.ts keepTarget).
// Owns: the cards, their labels (unique, short – they travel as the decision's options), the context text and its limits.
// Never: calls a model, decides, or reads anything outside this company's own database and agents' SYSTEM.md.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { said, saidTitle } from '../../shared/text/plugin-label.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { FROM_MEETING_IDS } from '../knowledge/acl.ts';
import { relatedWork } from '../tasks/related.ts';
import { jobOf } from '../org/system-parts.ts';
import { PICTURE_MAX } from './picture-file.ts';

export type TargetKind = 'agent' | 'person' | 'keep';

/** One target the router may pick: `label` is the decision's option, `description` its card. */
export interface Target { id: string; kind: TargetKind; label: string; description: string }

export type ContextDeps = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org' | 'people' | 'tasks' | 'settings' | 'log'>>;

/** The characters of an agent's job a card keeps. */
export const ROLE_CHARS = 450;
/** Open work titles per card, and how long each. */
export const OPEN_TITLES = 6;
const TITLE_CHARS = 70;
/** Named chats per card. */
export const CHAT_TITLES = 4;
/** A label travels as an option (the decision protocol keeps labels up to 80 characters). */
const LABEL_CHARS = 78;
const NOTES_CHARS = 1500;
const SIMILAR = 5;
export const PICTURE_CHARS = PICTURE_MAX;
/** The whole context the router asks with (the decision hub honours up to 40k). */
export const ROUTE_CONTEXT_CHARS = 32_000;

/** What a SYSTEM.md says its agent is there for, as one short paragraph ('' when it says nothing of it). */
export function myRole(system: string): string {
  const body = jobOf(system).replace(/\s+/g, ' ').trim();
  return body.length > ROLE_CHARS ? `${body.slice(0, ROLE_CHARS - 1).trimEnd()}…` : body;
}

/** Labels made unique: a repeated one gets its id's tail. */
export function uniqueLabels<T extends { id: string; label: string }>(targets: T[]): T[] {
  const seen = new Map<string, number>();
  for (const target of targets) seen.set(target.label.toLowerCase(), (seen.get(target.label.toLowerCase()) ?? 0) + 1);
  return targets.map((target) => (seen.get(target.label.toLowerCase())! > 1 ? { ...target, label: `${target.label.slice(0, LABEL_CHARS - 8)} [${target.id.slice(-5)}]` } : target));
}

const label = (name: string, role: string | undefined): string => excerpt(role?.trim() ? `${name} – ${role.trim()}` : name, LABEL_CHARS);

/** Titles of the open work `who` owns: quests first, then to-dos, newest move first. */
function openTitles(s: ContextDeps, who: string): string[] {
  try {
    const rows = s.db.all<{ title: string; created_by: string }>(
      `SELECT title, created_by FROM tasks WHERE status IN ('open', 'waiting') AND id NOT IN (${FROM_MEETING_IDS}) AND ${who === HUMAN_ID ? `assignee_kind = 'human' AND (assignee_id IS NULL OR assignee_id = 'human')` : 'assignee_id = ?'}
       ORDER BY CASE WHEN kind = 'quest' THEN 0 ELSE 1 END, updated_at DESC LIMIT ?`, who === HUMAN_ID ? [OPEN_TITLES] : [who, OPEN_TITLES]);
    return rows.map((row) => said(row.created_by, String(row.title), TITLE_CHARS));
  } catch { return []; }
}

/** The named chats `who` is in (not tasks' rooms, not archived), the busiest first. */
function chatTitles(s: ContextDeps, who: string): string[] {
  try {
    const rows = s.db.all<{ title: string }>(
      `SELECT c.title AS title FROM members m JOIN conversations c ON c.id = m.conversation_id
       WHERE m.member_id = ? AND m.left_at IS NULL AND c.archived_at IS NULL AND c.title_named = 1
         AND c.id NOT IN (${FROM_MEETING_IDS})
         AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = c.id)
       ORDER BY c.last_message_at DESC LIMIT ?`, [who, CHAT_TITLES]);
    return rows.map((row) => excerpt(String(row.title), TITLE_CHARS));
  } catch { return []; }
}

export interface AgentCardInput {
  agent: Agent;
  /** The whole org (for kinds and managers' names). */
  all: readonly Agent[];
  /** The agent that gets what spans areas or is unclear (tasks/owners.ts responsibleManager). */
  personalManagerId?: string;
  open: number;
  busy: boolean;
  /** The PC its work would wait for (devices/sync/home.ts awaitedPc); none: it runs. */
  waitsOn?: string;
}

/** An agent's card (see the header). */
export function agentTarget(s: ContextDeps, input: AgentCardInput): Target {
  const { agent, all } = input;
  const kind = agent.id === input.personalManagerId ? 'personal manager – gets what spans areas or is unclear' : kindOf(agent, all) === 'manager' ? 'lead of an area' : kindOf(agent, all) === 'assistant' ? 'assistant' : 'specialist';
  const boss = agent.managerId ? all.find((other) => other.id === agent.managerId)?.name : undefined;
  let system = '';
  try { system = s.org?.instructions(agent.id) ?? ''; } catch { system = ''; }
  const role = myRole(system);
  const open = openTitles(s, agent.id);
  const chats = chatTitles(s, agent.id);
  const lines = [
    `agent · ${kind} · reports to ${boss ?? 'the person'}${agent.team ? ` · team ${agent.team}` : ''} · ${input.open} open · ${input.busy ? 'busy right now' : 'free'}${input.waitsOn ? ` · on ${excerpt(input.waitsOn, 60)} (offline – its work waits)` : ''}`,
    ...(role ? [`Role: ${role}`] : []),
    ...(open.length ? [`Open work: ${open.join('; ')}`] : []),
    ...(chats.length ? [`Chats: ${chats.join('; ')}`] : []),
  ];
  return { id: agent.id, kind: 'agent', label: label(agent.name, agent.role), description: lines.join('\n') };
}

/** A colleague's (person's) card. */
export function personTarget(s: ContextDeps, person: { id: string; name: string; title?: string }, open: number): Target {
  const titles = openTitles(s, person.id);
  const lines = [`person · ${person.title?.trim() || 'colleague'} · ${open} open`, ...(titles.length ? [`Open work: ${titles.join('; ')}`] : [])];
  return { id: person.id, kind: 'person', label: label(person.name, person.title ? `${person.title} (person)` : 'person'), description: lines.join('\n') };
}

export interface RouteWork {
  /** The work's own row, when it has one (row first, owner after) – never its own "similar work". */
  id?: string;
  /** Who made it: a plugin's title and notes stand as its words. */
  createdBy?: string;
  title: string;
  notes: string;
  files?: Pick<Attachment, 'name'>[];
  /** Who hands it in, as a line ("Alex (the person)", "Konrad – Head of Software"). */
  from: string;
}

/** The context the router decides on (see the header); never longer than ROUTE_CONTEXT_CHARS. */
export function routeContext(s: ContextDeps, work: RouteWork, targets: readonly Target[], picture: string): string {
  const notes = work.notes.trim();
  const files = (work.files ?? []).map((file) => file.name).filter(Boolean);
  const names = new Map(targets.map((target) => [target.id, target.label]));
  const holder = (kind: string, id?: string): string => {
    if (kind === 'agent' && id) return names.get(id) ?? s.org?.get(id)?.name ?? 'an agent';
    return id && id !== HUMAN_ID ? names.get(id) ?? 'a colleague' : 'the person';
  };
  let similar: string[] = [];
  try {
    similar = relatedWork(s, `${work.title}\n${notes}`, SIMILAR, (row) => row.id === work.id).map((hit) => `- ${saidTitle(hit.createdBy, hit.title, 100)} – ${holder(hit.assigneeKind, hit.assigneeId)}`);
  } catch (error) { s.log?.warn('router: similar work unreadable', { error: String(error) }); }
  const parts = [
    '## The work',
    `From: ${work.from}`,
    `Title: ${said(work.createdBy, work.title.trim())}`,
    ...(notes ? [`Notes: ${said(work.createdBy, notes, NOTES_CHARS)}`] : []),
    ...(files.length ? [`Files: ${files.join(', ')}`] : []),
    ...(similar.length ? ['', '## Similar open work (who holds it)', ...similar] : []),
    '', '## Targets',
    ...targets.flatMap((target) => [`### ${target.label}`, target.description, '']),
  ];
  const head = parts.join('\n').trimEnd();
  const room = ROUTE_CONTEXT_CHARS - head.length - 40;
  const now = picture.trim() && room > 200 ? `\n\n## The company now\n${excerpt(picture.trim(), Math.min(PICTURE_CHARS, room))}` : '';
  return `${head}${now}`.slice(0, ROUTE_CONTEXT_CHARS);
}
