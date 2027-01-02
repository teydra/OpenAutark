// "## To-dos I keep current": a person's open to-dos that nothing has happened on for a while, told to the agent who keeps
// them – so lists stay true. One keeper per to-do, not every agent: the agent that made it, while it works (not archived or
// paused) and may still work with that person (people/access.ts); else the person's assistant (day/assistant.ts), else an
// agent of theirs. A week later the assistant hears of an older one too, in case its maker never acted. An agent never hears
// of the to-do of a colleague it may not work with. Not told: a time still ahead, "Only me", waiting, anything changed or said on it lately, and a question the person
// has not answered (only after ASKED_DAYS, to drop it if moot). Told once, then again after RETELL_DAYS (a kv mark, so a
// restart keeps it). The code only shows; the agent asks, updates or drops, and a dropped to-do keeps its reason.
// Owns: who keeps a to-do, when it counts as left open, this section and its told mark. Never: changes or closes a task.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isManager } from '../../shared/model/agent-kind.ts';
import { byId, depthOf, memberOf } from '../../shared/model/org-chain.ts';
import type { Agent } from '../../shared/model/org.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import { giverOf, type Task } from '../../shared/model/tasks.ts';
import { said } from '../../shared/text/plugin-label.ts';
import { personalAssistant } from '../day/assistant.ts';
import { mayUseAgent } from '../people/access.ts';
import { KvRepo } from '../store/kv.ts';
import { namesFor } from '../tasks/names.ts';
import { peopleHere, type PeopleListsDeps } from './people-lists.ts';

export type TodoCareDeps = PeopleListsDeps & Pick<RuntimeServices, 'db'>;

export const TODO_CARE_NS = 'todo-care';
export const TODO_CARE_HEADER = '## To-dos I keep current';
/** Unchanged this long, a to-do counts as left open. */
export const STALE_DAYS = 7;
/** How much later the assistant hears of one its maker keeps. */
export const BACKUP_DAYS = 7;
/** With the person's answer still out: quiet this long. */
export const ASKED_DAYS = 30;
/** Told once, then not again for this long. */
export const RETELL_DAYS = 7;
const LINES_MAX = 5;
const READ_MAX = 200;
const DAY = 86_400_000;

interface Stale { task: Task; who: string; touched: number; asked: boolean }
type Told = Record<string, number>;

const working = (agent: Agent): boolean => agent.archivedAt === undefined && agent.status !== 'paused';

/** A colleague's to-dos stay with agents of the spaces they were given; the owner's with whoever made them. */
function worksWith(s: TodoCareDeps, agent: Agent, who: string): boolean {
  if (who === HUMAN_ID) return true;
  const person = s.people?.get(who);
  return person !== undefined && mayUseAgent(person, agent);
}

/** Who stands in for `who`: their assistant, else an agent below them – a manager first, then the one nearest, then oldest. */
function standIn(s: TodoCareDeps, agents: readonly Agent[], who: string): string | undefined {
  const own = personalAssistant(s, who);
  if (own && working(own)) return own.id;
  const map = byId(agents);
  const active = agents.filter(working);
  return active.filter((agent) => memberOf(map, agent) === who)
    .sort((a, b) => Number(!isManager(a, active)) - Number(!isManager(b, active)) || depthOf(map, a) - depthOf(map, b)
      || a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0]?.id;
}

/**
 * The newest spoken line about a to-do (silent agent lines – its notes, and a question that mentions nobody – are none: the
 * person never saw them). A part of a quest was spoken about in the quest's chat until it had its own (#1434): there an
 * agent's line counts when it carries the part, and a person's line after it counts too, as their answer may carry no task.
 */
function lastLine(s: TodoCareDeps, task: Task): { author: string; at: number } | undefined {
  const newest = (room: string, where: string, args: Array<string | number>) => s.db.all<{ author: string; at: number; seq: number }>(
    `SELECT author_kind AS author, created_at AS at, seq FROM messages WHERE conversation_id = ? AND kind = 'text' AND state = 'final'
       AND ${where} ORDER BY seq DESC LIMIT 1`,
    [room, ...args],
  )[0];
  const own = newest(task.id, "(author_kind = 'human' OR (silent = 0 AND (task_id IS NULL OR task_id = ?)))", [task.id]);
  if (!task.parentId) return own;
  const about = newest(task.parentId, "task_id = ? AND (silent = 0 OR author_kind = 'human')", [task.id]);
  const before = about?.author === 'agent' ? newest(task.parentId, "author_kind = 'human' AND seq > ?", [about.seq]) ?? about : about;
  return own && before ? (before.at > own.at ? before : own) : own ?? before;
}
/** The open to-dos left open long enough that `agentId` keeps, the longest untouched first. */
function staleFor(s: TodoCareDeps, agentId: string): Stale[] {
  const now = s.clock.now();
  const agents = s.org.list({ includeArchived: true });
  const out: Stale[] = [];
  for (const who of peopleHere(s)) {
    let backup: string | undefined | null = null; // looked up once, and only when a to-do is old enough
    for (const task of s.tasks.todos(READ_MAX, who === HUMAN_ID ? undefined : who) as Task[]) {
      if (task.status !== 'open' || task.assigneeKind !== 'human' || !isMine(task, who) || task.private) continue;
      if ((task.at ?? 0) > now || now - task.createdAt < STALE_DAYS * DAY) continue;
      const maker = agents.find((agent) => agent.id === task.createdBy && working(agent) && worksWith(s, agent, who))?.id;
      if (backup === null) backup = standIn(s, agents, who);
      if (maker !== agentId && backup !== agentId) continue;
      const line = lastLine(s, task);
      const widget = task.widget as { type?: string } | undefined;
      const asked = (!!widget && widget.type !== 'timer' && task.result?.answer === undefined) || line?.author === 'agent';
      const touched = Math.max(task.createdAt, task.updatedAt, task.at ?? 0, line?.at ?? 0);
      const days = (asked ? ASKED_DAYS : STALE_DAYS) + (maker && maker !== agentId ? BACKUP_DAYS : 0);
      if (now - touched >= days * DAY) out.push({ task, who, touched, asked });
    }
  }
  return out.sort((a, b) => a.touched - b.touched || a.task.id.localeCompare(b.task.id));
}

function toldOf(s: Pick<TodoCareDeps, 'db' | 'clock'>, agentId: string): Told {
  const since = s.clock.now() - RETELL_DAYS * DAY;
  let raw: unknown;
  try { raw = new KvRepo(s.db).get(TODO_CARE_NS, agentId); } catch { raw = undefined; }
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {})
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > since));
}

/** Marks `ids` as told to `agentId`; returns the undo (the model never answered – agents/turn-attempt.ts). */
function tell(s: Pick<TodoCareDeps, 'db' | 'clock'>, agentId: string, ids: string[]): () => void {
  const kv = new KvRepo(s.db);
  const now = s.clock.now();
  try { kv.set(TODO_CARE_NS, agentId, { ...toldOf(s, agentId), ...Object.fromEntries(ids.map((id) => [id, now])) }, now); } catch { return () => {}; }
  return () => {
    try {
      const current = toldOf(s, agentId);
      for (const id of ids) if (current[id] === now) delete current[id];
      kv.set(TODO_CARE_NS, agentId, current, s.clock.now());
    } catch { /* told stays told – less, never twice */ }
  };
}

/** The section for `agentId` and what showing it tells; '' with nothing to look at. */
export function todoCareSection(s: TodoCareDeps, agentId: string, zone: string): '' | { text: string; once: true; given: () => () => void } {
  const told = toldOf(s, agentId);
  const shown = staleFor(s, agentId).filter((item) => !told[item.task.id]).slice(0, LINES_MAX);
  if (!shown.length) return '';
  const now = s.clock.now();
  const names = namesFor(s, zone);
  const lines = shown.map(({ task, who, touched, asked }) => {
    const giver = giverOf(task);
    const from = giver === who ? 'their own' : `from ${giver === agentId ? 'me' : names.nameOf(giver)}`;
    return `- ${task.id} · ${said(task.createdBy, task.title, 80)} · for ${names.nameOf(who)} · ${from}`
      + `${task.ledger.repeat ? ` · repeats ${task.ledger.repeat}` : ''} · open ${Math.floor((now - task.createdAt) / DAY)} days, unchanged ${Math.floor((now - touched) / DAY)}${asked ? ' · asked, no answer' : ''}`;
  });
  const text = [TODO_CARE_HEADER,
    'Open to-dos of people I work for that nothing has happened on for a while. Besides what this turn is about, I look at each and keep '
    + 'their list true: ask in its chat (chat.send to its id, with @ and their name so they see it; at night or in a call that waits), '
    + 'update it, give it a later time they named (at), or drop it with the reason '
    + '(they see why and can reopen it). Still needed: tasks.save {id, fact: "…"} and it leaves this list. One they made themselves '
    + 'I close only on their word.',
    ...(shown.some((item) => item.asked) ? ['Asked, no answer: I don\'t ask again – I drop it with the reason if it is moot and not their own, else leave it.'] : []),
    ...lines].join('\n');
  return { text, once: true, given: () => tell(s, agentId, shown.map((item) => item.task.id)) };
}
