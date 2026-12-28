// The LIVE part of the prompt (sent with each turn, never in the system prompt it starts with): what changes between turns,
// each section under a fixed name, so a resumed native session gets only the changed ones (agents/volatile-delta.ts, which
// also says which sections are Autark's own words and can go to the model as a system message; the rest quotes others).
// A section says real news only – no counters, no previews of my own lines, times absolute in the person's zone. A split's
// turn (thread `split:<id>`) drops its main self's sections (SPLIT_SKIP). A failing section is skipped (logged), never fatal.
// Order: my notes, my skills (knowledge/catalogue.ts), where I am, who is here, the models and now, then the turn's own matters.
// Owns: those renderings and their caps, "## My calendar" and "## Told the person lately". Never: writes anything.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import { temperatureText } from '../../shared/model/runs.ts';
import { clockText, dueText, fullDateTime, profileZone } from './time.ts';
import { repeatText } from '../../shared/model/repeat.ts';
import { isFinished, isPaused } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { saidTitle } from '../../shared/text/plugin-label.ts';
import { watchWords } from '../../shared/text/watch-words.ts';
import { memberName } from '../chat/titles.ts';
import { TEMPERATURE_FACT, takesTemperature } from '../engines/http/temperature.ts';
import { currentWorkSection, myQuestsSection, relatedSection } from './quest-text.ts';
import { chatOverview } from './chat-overview.ts';
import { modelsTable } from './setup-facts.ts';
import { liveModelLabel } from '../routing/model-facts.ts';
import type { PromptTemplates } from './templates.ts';
import { SPLIT_SKIP, activeSplitsLine, splitFacts, splitSection } from './split-section.ts';
import { originLines, siblingLines } from '../splits/live-lines.ts';
import { alwaysLines, alwaysSet } from '../knowledge/always.ts';
import { catalogueSection } from '../knowledge/catalogue.ts';
import { homeSection } from '../agent-core/prompt.ts';
import { aroundSection, companySection, fullHere, ownFileTools, whereSection } from './environment.ts';
import { workNearbySection } from '../work-presence/context-line.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { SessionStore } from '../agents/sessions.ts';
import { compactDue, contextText } from '../agents/compact.ts';
import { isSplitThread } from '../../shared/model/splits.ts';
import { teamNowSection } from '../idle/presence.ts';
import { liveOf } from '../calls/live/live-wiring.ts';
import { where, writingNowSection } from './writing-now.ts';
import { FROM_MEETING_IDS, SHUT_SPACE_CHAT } from '../knowledge/acl.ts';
import { readReceiptsSection } from './read-receipts.ts';
import { peopleListsSection } from './people-lists.ts';
import { todoCareSection } from './todo-care.ts';

export interface VolatileInput {
  agent: Agent;
  conversationId?: string;
  taskId?: string;
  /** B-054: the turn's thread (TurnPlan.thread) – its native session's key. */
  thread?: string;
  /** The turn's mode – the agent's own (agents/turn-prepare.ts); absent: the agent's mode key is looked up. */
  mode?: ModeInfo;
  route: RouteDecision;
}

/** "Now: Sat 19 Dec 2026, 15:39 (Europe/Vienna). I run on Claude Opus 5.5 at effort high." and how big my context is. */
function nowSection(services: RuntimeServices, input: VolatileInput, zone: string, labels: string[]): string {
  return [`Now: ${fullDateTime(services.clock.now(), zone)} (${zone}).`, runsOnLine(services, input.route, labels), contextLine(services, input)].filter(Boolean).join(' ');
}

/** Below this my context is small enough to say nothing about it. */
const CONTEXT_LINE_MIN = 20_000;

/**
 * Halb 21.11.2026: how big my context is – the engine's own count on my session of this thread (SessionBinding.contextTokens,
 * as of my last step), rounded to 5k; none below CONTEXT_LINE_MIN and none for a part (it starts small and ends). Past
 * compactDue it also says that I compact – the only place a turn learns that (CEO 19.12.2026: no request in the person's
 * channel). A turn that runs on a new session drops it again (withoutContextLine): the count was the old session's.
 */
function contextLine(services: RuntimeServices, input: VolatileInput): string {
  if (!input.route.engine || (input.thread && isSplitThread(input.thread))) return '';
  let session: ReturnType<SessionStore['get']>;
  try { session = new SessionStore(services.db).get(input.agent.id, input.thread ?? MAIN_THREAD, input.route.engine); } catch { session = undefined; }
  const tokens = session?.contextTokens;
  if (!tokens || tokens < CONTEXT_LINE_MIN) return '';
  return contextText(tokens, compactDue(tokens, session?.contextWindow));
}

/** "I run on X at effort Y[, temperature Z]." – a temperature the model does not take (its thinking stays on) is my stance for this step. */
function runsOnLine(services: RuntimeServices, route: RouteDecision, labels: string[]): string {
  let info: ReturnType<RuntimeServices['catalog']['get']>;
  try { info = services.catalog.get(route.modelId); } catch { info = undefined; /* catalog not wired */ }
  const runs = `I run on ${liveModelLabel(info?.name ?? route.modelId, 'the current model', labels)} at effort ${route.effort}`;
  if (route.temperature === undefined) return `${runs}.`;
  const warmth = temperatureText(route.temperature);
  const model = info?.model ?? route.modelId.slice(route.modelId.indexOf(':') + 1);
  if (takesTemperature(route.engine, model, route.effort)) return `${runs}, temperature ${warmth}.`;
  return `${runs}; temperature ${warmth} is my stance for this step, as this model samples at its own setting – ${TEMPERATURE_FACT}.`;
}

/** "# Models": the one thought on choosing (resources/prompts/models.md), then the table; '' with no model connected. */
function modelsSection(services: RuntimeServices, templates: PromptTemplates | undefined, details: string[]): string {
  const table = modelsTable(services, details);
  if (!table) return '';
  let thought = '';
  try { thought = templates?.text('models') ?? ''; } catch { thought = ''; /* no resources (a test profile) */ }
  return [thought || '# Models', table].join('\n');
}

function pinnedSection(services: RuntimeServices, agent: Agent, zone: string, conversationId?: string, mode?: ModeInfo): string {
  // B-078 D12: one always set – the always-skills and the pinned notes (each with the day it was saved), one cap (knowledge/always.ts)
  const lines = alwaysLines(services, agent, alwaysSet(services, agent, mode, conversationId), zone);
  return lines.length ? ['# My notes', ...lines].join('\n') : '';
}

/** The agent's own mode (the turn's mode when given); undefined when the mode library does not know it. */
function ownMode(services: RuntimeServices, input: VolatileInput): ModeInfo | undefined {
  if (input.mode) return input.mode;
  try { return services.modes.get(input.agent.mode); } catch { return undefined; }
}

/**
 * One rendered section of the volatile prompt under its fixed name ('where', 'now', 'task' …); `failed`: its builder threw
 * (text ''). `once` with `given`: news told once (context/read-receipts.ts) – `given` marks it told once the turn holds it.
 */
export interface VolatileSection { name: string; text: string; failed?: true; once?: true; given?: () => () => void }

/** A builder's text, or its text with what showing it tells (a section told once). */
type Built = string | { text: string; once: true; given: () => () => void };

/**
 * The volatile prompt's non-empty sections in order, each under its fixed name (B-049 F6: a resumed native session gets
 * only the changed ones, agents/volatile-delta.ts). A section whose builder threw comes back as `failed` with no text,
 * so the delta keeps its last record instead of calling it no longer current.
 */
export function volatileSections(services: RuntimeServices, input: VolatileInput, templates: PromptTemplates | undefined = services.prompts): VolatileSection[] {
  const { agent, conversationId, taskId } = input;
  const zone = profileZone(services); // the Now line's zone; saved/indexed days use the same one (knowledge/age.ts)
  const split = splitFacts(services, input.thread); // B-057: a split's turn (thread split:<id>)
  const reach = conversationId ?? split?.group?.conversationId; // B-057 S15: a split's pinned notes are its parent chat's
  const mode = ownMode(services, input);
  const around = { agent, mode, split: !!split };
  const full = fullHere(services, around);
  const selected: string[] = [];
  const modelDetails: string[] = [];
  const labels: string[] = [];
  const sections: Array<[string, () => Built]> = [
    ['pinned', () => pinnedSection(services, agent, zone, reach, mode)],
    ['skills', () => catalogueSection(services, agent, mode)], // 2.1.89: each skill by name, description and its pages' names; texts load on knowledge.open
    ['where', () => whereSection(services)], // this device with its state, this company, the others here
    ['around', () => aroundSection(services, around, selected, full)], // ids, settings, the security mode
    ['security-choices', () => selected.length ? ['# Secure mode selections', ...selected].join('\n') : ''],
    ['company', () => companySection(services, { agent, mode })], // people and agents, what needs a look, the connected apps
    ['models', () => modelsSection(services, templates, modelDetails)],
    ['model-details', () => modelDetails.length ? ['# Model details', ...modelDetails].join('\n') : ''],
    ['now', () => nowSection(services, input, zone, labels)],
    ['running-model', () => labels.length ? ['# Running model', ...labels].join('\n') : ''],
    ['split', () => (split ? splitSection(split) : '')], // B-057 S5: who it is, its part, the other parts, its rules
    ['call', () => (split ? '' : liveOf(services)?.bridge.section(agent.id, conversationId) ?? '')], // calls rebuilt (P2): "## Live call" – who is in, what was said since my last step
    ['work-nearby', () => workNearbySection(services, { agent, taskId })], // B-055 G (Q11): at most 3 lines / 300 chars, '' when no one works nearby
    ['chats', () => chatOverview(services, agent.id, conversationId)],
    ['told', () => toldLatelySection(services, agent.id)], // 06.12.2026: what colleagues told a person in the last 30 minutes, across chats
    ['read', () => readReceiptsSection(services, agent.id)], // Beta 20.12.2026: which of my lines of the last day a person has read, told once
    ['writing', () => writingNowSection(services, agent.id)], // gap b6 G2: colleagues working for a chat with a person right now, across chats
    ['splits', () => (split ? '' : activeSplitsLine(services, agent.id, input.thread, conversationId))], // B-057 R1-4: its split groups still at work (B-080: from every chat, this thread's first)
    ['part-lines', () => (split ? siblingLines(services, split) : originLines(services, agent.id, input.thread, conversationId, taskId))], // 08.12.2026: what my parts said since my last turn; a part: its other parts' newest words
    ['team', () => (split ? '' : teamNowSection(services, agent))], // 04.12.2026: a lead's reports by state – working, open, idle, paused ('' without reports)
    ['home', () => homeSection(services, agent, mode?.key, ownFileTools(services, input.route?.engine))], // B-044: the home project turns start in and the skills found there
    ['quests', () => myQuestsSection(services, agent.id, zone, false, full)],
    ['people-lists', () => peopleListsSection(services, agent.id, zone)], // 22.12.2026 (2.1.103): what each person has under Tasks now, beside my own above
    ['todo-care', () => todoCareSection(services, agent.id, zone)], // to-dos left open that I keep for a person, told once (context/todo-care.ts)
    ['calendar', () => (split ? '' : calendarSection(services, agent.id, zone))],
    ['task', () => (taskId ? currentWorkSection(services, taskId, agent.id, zone) : '')],
    ['related', () => relatedSection(services, agent.id, conversationId, zone)],
  ];
  const out: VolatileSection[] = [];
  for (const [name, build] of sections) {
    if (split && SPLIT_SKIP.has(name)) continue; // B-057: its main self's sections
    try {
      const built = build();
      const text = typeof built === 'string' ? built : built.text;
      if (text.trim()) out.push(typeof built === 'string' ? { name, text } : { name, text, once: true, given: built.given });
    } catch (error) {
      services.log?.debug('volatile prompt section skipped', { section: name, error: String(error) });
      out.push({ name, text: '', failed: true });
    }
  }
  return out;
}

// "## My calendar": my own unfinished tasks with a time ahead (and their repeat), then the ones that wake me on an outside change.
/** Entry lines under the header at most (with the header ≤ 6 lines). */
const CALENDAR_LINES = 5;

type CalendarDeps = Pick<RuntimeServices, 'tasks' | 'clock'>;

/** "## My calendar" for `agentId` in `zone`; '' when nothing of its own is ahead. */
export function calendarSection(s: CalendarDeps, agentId: string, zone: string): string {
  const now = s.clock.now();
  const entries: Array<{ at: number; text: string }> = [];
  for (const task of s.tasks.openFor(agentId).flatMap((top) => [top, ...(top.steps ?? [])])) {
    if (task.assigneeId !== agentId || isFinished(task.status) || isPaused(task)) continue;
    const about = `${task.id} ${saidTitle(task.createdBy, task.title, 80)}`;
    if (task.at !== undefined && task.at > now) {
      const repeat = task.ledger.repeat ? ` (${repeatText(task.ledger.repeat)})` : '';
      entries.push({ at: task.at, text: `- ${dueText(task.at, zone, now)}${repeat} · ${about}` });
    }
    if (task.ledger.watch) entries.push({ at: Number.MAX_SAFE_INTEGER, text: `- ${watchWords(task.ledger.watch.on)} · ${about}` });
  }
  if (!entries.length) return '';
  entries.sort((a, b) => a.at - b.at);
  const shown = entries.length > CALENDAR_LINES ? entries.slice(0, CALENDAR_LINES - 1) : entries;
  const lines = shown.map((entry) => entry.text);
  if (entries.length > shown.length) lines.push(`- (+${entries.length - shown.length} more – tasks.list)`);
  return ['## My calendar', ...lines].join('\n');
}

// "## Told the person lately" (owner 06.12.2026: one voice per topic across chats): colleagues' normal lines to a person in the
// last WINDOW_MS, from every chat a person is in – also ones I am not in, but none of a private space I am outside of.
// Never a person's own words, quiet lines or mine.
/** How far back the section looks. */
export const WINDOW_MS = 30 * 60_000;
/** Lines shown at most (the newest). */
export const MAX_LINES = 8;
/** First words shown of each line. */
const FIRST_WORDS = 90;

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'org' | 'settings' | 'clock'> & Partial<Pick<RuntimeServices, 'people' | 'tasks'>>;

interface Row { conversation_id: string; author_id: string; body: string; created_at: number }

/** Agents' normal lines since `since` in chats with a person among their members, newest first, none by `agentId`. */
function recentLines(services: Services, agentId: string, since: number): Row[] {
  return services.db.all<Row>(
    `SELECT m.conversation_id, m.author_id, m.body, m.created_at FROM conversations c JOIN messages m ON m.conversation_id = c.id
     WHERE c.last_message_at >= ? AND c.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM members mb WHERE mb.conversation_id = c.id AND mb.kind = 'human' AND mb.left_at IS NULL)
       AND (c.id NOT IN (${FROM_MEETING_IDS}) OR EXISTS (SELECT 1 FROM members me WHERE me.conversation_id = c.id AND me.member_id = ? AND me.left_at IS NULL))
       AND NOT (${SHUT_SPACE_CHAT})
       AND m.created_at >= ? AND m.author_kind = 'agent' AND m.author_id != ? AND m.kind = 'text' AND m.silent = 0
       AND m.state = 'final' AND trim(m.body) != ''
     ORDER BY m.created_at DESC LIMIT ?`,
    [since, agentId, agentId, agentId, since, agentId, MAX_LINES],
  );
}

/** The section, '' when no colleague told a person anything within WINDOW_MS. */
export function toldLatelySection(services: Services, agentId: string): string {
  const now = services.clock.now();
  const rows = recentLines(services, agentId, now - WINDOW_MS);
  if (!rows.length) return '';
  const zone = profileZone(services);
  const lines = rows.reverse().map((row) => {
    const author = memberName(services, row.author_id) ?? 'a colleague';
    return `- ${clockText(row.created_at, zone)} ${author} in ${where(services, row.conversation_id, row.author_id)}: "${excerpt(row.body, FIRST_WORDS)}"`;
  });
  return ['## Told the person lately', 'What colleagues told a person in the last 30 minutes – before I write about the same thing, I add only what is new, where they said it.', ...lines].join('\n');
}
