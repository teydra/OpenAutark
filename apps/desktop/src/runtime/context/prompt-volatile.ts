// The LIVE part of the prompt (the first block of the turn input, never the system prompt): what changes between turns,
// each section under a fixed name, so a resumed native session gets only the changed ones (agents/volatile-delta.ts).
// A section says real news only – no counters, no previews of my own lines, times absolute in the person's zone. A split's
// turn (thread `split:<id>`) drops its main self's sections (SPLIT_SKIP). A failing section is skipped (logged), never fatal.
// Owns: those renderings and their caps, "## My calendar" and "## Told the person lately". Never: writes anything.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import { temperatureText } from '../../shared/model/runs.ts';
import { clockText, dayName, dueText, fullDateTime, profileZone } from './time.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { repeatText } from '../../shared/model/repeat.ts';
import { isFinished, isPaused } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { watchWords } from '../../shared/text/watch-words.ts';
import { chatTitleFor, memberName } from '../chat/titles.ts';
import { TEMPERATURE_FACT, takesTemperature } from '../engines/http/temperature.ts';
import { currentWorkSection, myQuestsSection, relatedSection } from './quest-text.ts';
import { chatOverview } from './chat-overview.ts';
import { modelsFactsLine } from './setup-facts.ts';
import { SPLIT_SKIP, activeSplitsLine, splitFacts, splitSection } from './split-section.ts';
import { originLines, siblingLines } from '../splits/live-lines.ts';
import { alwaysLines, alwaysSet } from '../knowledge/always.ts';
import { homeSection } from '../agent-core/prompt.ts';
import { engineName, environmentNow, ownFileTools } from './environment.ts';
import { workNearbySection } from '../work-presence/context-line.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import { SessionStore } from '../agents/sessions.ts';
import { compactDue, contextText } from '../agents/compact.ts';
import { isSplitThread } from '../../shared/model/splits.ts';
import { teamNowSection } from '../idle/presence.ts';
import { liveOf } from '../calls/live/live-wiring.ts';
import { ordersSection } from './orders.ts';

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

function nowSection(services: RuntimeServices, input: VolatileInput, zone: string): string {
  const { route } = input;
  const now = services.clock.now();
  return [`## Now`, `${fullDateTime(now, zone)} (${zone})`, runsOnLine(services, route), startModelLine(services, input.agent, zone, now), contextLine(services, input)]
    .filter(Boolean).join('\n');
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

/** A model's catalog name, else its id without the provider prefix. */
function modelName(services: RuntimeServices, id: string): string {
  try { return services.catalog.get(id)?.name ?? id.slice(id.indexOf(':') + 1); } catch { return id.slice(id.indexOf(':') + 1); }
}

/** B-083: "I run on X · effort Y[ · temperature Z], in <engine>." – a temperature the model does not take (thinking stays on, owner 09.11.) is my stance for this step. */
function runsOnLine(services: RuntimeServices, route: RouteDecision): string {
  let info: ReturnType<RuntimeServices['catalog']['get']>;
  try { info = services.catalog.get(route.modelId); } catch { info = undefined; /* catalog not wired */ }
  const runs = `I run on ${info?.name ?? route.modelId} · effort ${route.effort}`;
  const engine = route.engine ? `, in ${engineName(services, route)}` : '';
  if (route.temperature === undefined) return `${runs}${engine}.`;
  const warmth = temperatureText(route.temperature);
  const model = info?.model ?? route.modelId.slice(route.modelId.indexOf(':') + 1);
  if (takesTemperature(route.engine, model, route.effort)) return `${runs} · temperature ${warmth}${engine}.`;
  return `${runs}${engine}; temperature ${warmth} is my stance for this step, as this model samples at its own setting – ${TEMPERATURE_FACT}.`;
}

/** B-083: my start model (agent page, a manager's agents.update, or my own) and who set it, when – "on my page" for the owner's. */
function startModelLine(services: RuntimeServices, agent: Agent, zone: string, now: number): string {
  const { pin, pinBy } = agent.modelPolicy ?? {};
  if (!pin || pin === 'auto') return '';
  const who = !pinBy ? '' : pinBy.self ? ` (I set it myself, ${dayName(pinBy.at, zone, now)})` : ` (set by ${pinBy.name}${pinBy.name === ownerName(services) ? ' on my page' : ''}, ${dayName(pinBy.at, zone, now)})`;
  return `My start model: ${modelName(services, pin)}${who}.`;
}

function pinnedSection(services: RuntimeServices, agent: Agent, zone: string, conversationId?: string, mode?: ModeInfo): string {
  // B-078 D12: one always set – the always-skills and the pinned notes (each with the day it was saved), one cap (knowledge/always.ts)
  const lines = alwaysLines(services, agent, alwaysSet(services, agent, mode, conversationId), zone);
  return lines.length ? ['## Pinned', ...lines].join('\n') : '';
}

function ownerName(services: RuntimeServices): string {
  try { return services.settings.get().profile.name?.trim() || 'the person'; } catch { return 'the person'; }
}

/** The agent's own mode (the turn's mode when given); undefined when the mode library does not know it. */
function ownMode(services: RuntimeServices, input: VolatileInput): ModeInfo | undefined {
  if (input.mode) return input.mode;
  try { return services.modes.get(input.agent.mode); } catch { return undefined; }
}

/** One rendered section of the volatile prompt under its fixed name ('now', 'environment', 'task' …); `failed`: its builder threw (text ''). */
export interface VolatileSection { name: string; text: string; failed?: true }

/**
 * The volatile prompt's non-empty sections in order, each under its fixed name (B-049 F6: a resumed native session gets
 * only the changed ones, agents/volatile-delta.ts). A section whose builder threw comes back as `failed` with no text,
 * so the delta keeps its last record instead of calling it no longer current.
 */
export function volatileSections(services: RuntimeServices, input: VolatileInput): VolatileSection[] {
  const { agent, conversationId, taskId } = input;
  const zone = profileZone(services); // the Now line's zone; saved/indexed days use the same one (knowledge/age.ts)
  const split = splitFacts(services, input.thread); // B-057: a split's turn (thread split:<id>)
  const reach = conversationId ?? split?.group?.conversationId; // B-057 S15: a split's pinned notes are its parent chat's
  const mode = ownMode(services, input);
  const sections: Array<[string, () => string]> = [
    ['now', () => nowSection(services, input, zone)],
    ['split', () => (split ? splitSection(agent, split) : '')], // B-057 S5: who it is, its part, the other parts, its rules
    ['call', () => (split ? '' : liveOf(services)?.bridge.section(agent.id) ?? '')], // calls rebuilt (P2): "## Live call" – who is in, what was said since my last step
    ['environment', () => environmentNow(services, { agent, mode })],
    ['device', () => services.deviceInfo?.line() ?? ''], // CEO 18.12.2026: this PC's RAM and disk in one line of its own (system/device-info.ts)
    ['models', () => modelsFactsLine(services)], // B-089: the shortlist with prices, AA indices and how a turn is paid (B-078 D16)
    ['work-nearby', () => workNearbySection(services, { agent, taskId })], // B-055 G (Q11): at most 3 lines / 300 chars, '' when no one works nearby
    ['chats', () => chatOverview(services, agent.id, conversationId)],
    ['told', () => toldLatelySection(services, agent.id)], // 06.12.2026: what colleagues told a person in the last 30 minutes, across chats
    ['splits', () => (split ? '' : activeSplitsLine(services, agent.id, input.thread, conversationId))], // B-057 R1-4: its split groups still at work (B-080: from every chat, this thread's first)
    ['part-lines', () => (split ? siblingLines(services, split) : originLines(services, agent.id, input.thread, conversationId, taskId))], // 08.12.2026: what my parts said since my last turn; a part: its other parts' newest words
    ['team', () => (split ? '' : teamNowSection(services, agent))], // 04.12.2026: a lead's reports by state – working, open, idle, paused ('' without reports)
    ['home', () => homeSection(services, agent, mode?.key, ownFileTools(services, input.route?.engine))], // B-044: the home project turns start in and the skills found there
    ['pinned', () => pinnedSection(services, agent, zone, reach, mode)],
    ['orders', () => ordersSection(services, agent.id)], // CEO 15.12.2026: the person's lines word for word, whatever I compact (orders.ts)
    ['quests', () => myQuestsSection(services, agent.id, zone)],
    ['calendar', () => (split ? '' : calendarSection(services, agent.id, zone))],
    ['task', () => (taskId ? currentWorkSection(services, taskId, agent.id, zone) : '')],
    ['related', () => relatedSection(services, agent.id, conversationId, zone)],
  ];
  const out: VolatileSection[] = [];
  for (const [name, build] of sections) {
    if (split && SPLIT_SKIP.has(name)) continue; // B-057: its main self's sections
    try {
      const text = build();
      if (text.trim()) out.push({ name, text });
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
    const about = `${task.id} "${excerpt(task.title, 80)}"`;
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
// last WINDOW_MS, from every chat a person is in – also ones I am not in. Never a person's own words, quiet lines or mine.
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
       AND m.created_at >= ? AND m.author_kind = 'agent' AND m.author_id != ? AND m.kind = 'text' AND m.silent = 0
       AND m.state = 'final' AND trim(m.body) != ''
     ORDER BY m.created_at DESC LIMIT ?`,
    [since, since, agentId, MAX_LINES],
  );
}

/** Where a line was said, as the reader needs it: "a 1:1 with Gerd", or `ch_… "Title"`. */
function where(services: Services, chatId: string, authorId: string): string {
  const active = services.chats.members(chatId).filter((member) => !member.leftAt);
  const person = active.find((member) => member.kind === 'human');
  if (active.length === 2 && person) return `a 1:1 with ${memberName(services, person.memberId) ?? (person.memberId === HUMAN_ID ? 'the person' : 'a person')}`;
  const title = excerpt(chatTitleFor(services, chatId, authorId), 60);
  return title ? `${chatId} "${title}"` : chatId;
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
