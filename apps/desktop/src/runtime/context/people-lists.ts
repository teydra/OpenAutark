// "## In people's task lists now": what each person has under Tasks at this moment, by the rule their app lists with
// (shared/model/person-lists.ts). 22.12.2026 (2.1.103, Stanislaus): an agent took for granted that a person had a task in
// front of them that never stood in their list; my own work stays "## My quests".
// 30.12.2026 (3.1.84, Stanislaus): in a company of a hundred nobody needs everyone's tasks in every turn – only the people
// the agent works with stand here, tasks.list {who} answers for the rest.
// Owns: this section, who counts as near, and its caps. Never: a second rule for what lists, or whether somebody looked (no receipts, #387).

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isMine, myLists } from '../../shared/model/person-lists.ts';
import { endOfToday } from '../../shared/model/todo-later.ts';
import { giverOf, ownerOf, type Task } from '../../shared/model/tasks.ts';
import { said } from '../../shared/text/plugin-label.ts';
import { namesFor } from '../tasks/names.ts';
import { byId, memberOf } from '../../shared/model/org-chain.ts';
import { todoWhen } from './time.ts';

export type PeopleListsDeps = Pick<RuntimeServices, 'tasks' | 'clock' | 'org' | 'settings'> & Partial<Pick<RuntimeServices, 'people' | 'db'>>;

/** Lines per list, and people with a list, before the rest is a count. */
const LINES_MAX = 10;
const PEOPLE_MAX = 8;
/** As many to-dos as the app itself loads of a person's. */
const READ_MAX = 200;
/** A chat counts as current this long, read back this many lines. */
const NEAR_DAYS = 7;
const NEAR_LINES = 200;

/** The people whose tasks live here: an employee's PC also names its company's people (people.list), but not what they see. */
export function peopleHere(s: PeopleListsDeps): string[] {
  const others = (s.people?.list() ?? []).filter((person) => person.id !== HUMAN_ID && person.status === 'active' && s.people?.get(person.id));
  return [HUMAN_ID, ...others.map((person) => person.id)];
}

/** Of `people`, those `agentId` works with: whom it reports to, an open to-do between them, or a line of theirs in a chat of its within the last days. */
function near(s: PeopleListsDeps, people: string[], agentId: string): string[] {
  if (people.length === 1 || !s.db) return people;
  const agents = byId(s.org.list({ includeArchived: true }));
  const me = agents.get(agentId);
  const since = s.clock.now() - NEAR_DAYS * 86_400_000;
  const rows = s.db.all<{ who: string }>(
    `SELECT COALESCE(assignee_id, 'human') AS who FROM tasks WHERE created_by = ? AND assignee_kind = 'human' AND status IN ('open', 'waiting')
     UNION SELECT COALESCE(assigned_by, created_by) FROM tasks WHERE assignee_id = ? AND assignee_kind = 'agent' AND status IN ('open', 'waiting')
     UNION SELECT m.author_id FROM members a JOIN conversations c ON c.id = a.conversation_id AND c.last_message_at >= ?
       JOIN messages m ON m.conversation_id = c.id AND m.seq > c.last_seq - ? AND m.created_at >= ? AND m.author_kind = 'human'
       WHERE a.member_id = ? AND a.left_at IS NULL`, [agentId, agentId, since, NEAR_LINES, since, agentId]);
  const met = new Set([...rows.map((row) => row.who), ...(me ? [memberOf(agents, me)] : [])]);
  return people.filter((who) => met.has(who));
}

/** The section for `agentId`, times in `zone`. */
export function peopleListsSection(s: PeopleListsDeps, agentId: string, zone: string): string {
  const now = s.clock.now();
  const dayEnd = endOfToday(now, zone);
  const names = namesFor(s, zone);
  const line = (task: Task, who: string): string => {
    const giver = giverOf(task);
    const by = (id: string) => (id === agentId ? 'me' : names.nameOf(id));
    const from = !isMine(task, who) ? `waits for their answer: ${by(ownerOf(task))}` : giver === who ? 'their own' : `from ${by(giver)}`;
    const when = task.at === undefined ? '' : ` · ${todoWhen({ at: task.at, minutes: task.minutes }, zone, now)}`;
    return `- ${task.id} · ${said(task.createdBy, task.title, 80)} · ${from}${when}`;
  };
  const all = peopleHere(s);
  const people = near(s, all, agentId);
  const shown = people.flatMap((who) => {
    const other = who === HUMAN_ID ? undefined : who;
    const waiting = s.tasks.list({ status: ['waiting'], includeSteps: true, limit: READ_MAX, ...(other ? { readableByPerson: other } : {}) });
    const open = new Map([...s.tasks.todos(READ_MAX, other), ...waiting].map((task) => [task.id, task as Task]));
    const { todo, waiting: held, later } = myLists(open.values(), [], now, 0, dayEnd, who);
    const list = (title: string, tasks: Task[]) => (tasks.length ? [`${names.nameOf(who)}, ${title}:`, ...tasks.slice(0, LINES_MAX).map((task) => line(task, who)),
      ...(tasks.length > LINES_MAX ? [`(+${tasks.length - LINES_MAX} more – tasks.list {who: "${other ?? 'person'}"})`] : [])] : []);
    const lines = [...list('to do', [...todo, ...held]), ...list('later', later)];
    return lines.length ? [lines] : [];
  });
  const rest = shown.length > PEOPLE_MAX ? `(+${shown.length - PEOPLE_MAX} more people with tasks – tasks.list {who})`
    : people.length < all.length ? `Nobody ${shown.length ? 'else ' : ''}I work with has any; tasks.list {who} shows the list of anyone else.`
    : !shown.length ? 'Nothing.' : shown.length < people.length ? 'Everyone else: nothing.' : '';
  return ['## In people\'s task lists now', ...shown.slice(0, PEOPLE_MAX).flat(), ...(rest ? [rest] : [])].join('\n');
}
