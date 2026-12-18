// What an older build scheduled (table `schedules`) is taken over once, at start:
//  - what still runs becomes a task of its agent with a time, a repeat or a watch (a person's scheduled post: a task of the
//    chat's agent, with its words);
//  - a wait's follow-up date and an old timer's repeat rule move onto their task;
//  - every entry – paused and ended ones too – is written into one company memory note with its words and its old rule.
// Its row goes afterwards, so this runs once. An agent's rows are taken where the agent lives, at start. The person's lie on
// each of their PCs: with another one linked they wait for the sync and this PC's turn (devices/sync/home.ts turnOf), and a row
// whose task another PC already made (it names the row) makes none here.
// Owns: that. Never: fires or sends anything itself.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { repeatWord } from '../../shared/model/repeat.ts';
import type { WatchSource } from '../../shared/model/tasks.ts';
import { addDays, wallOf, wallTime } from '../../shared/text/when.ts';
import type { RuntimeServices, Scheduler } from '../contracts.ts';
import { hasOwnPcs, homeElsewhere, TURN_MS, turnOf } from '../devices/sync/home.ts';
import { dayZone } from '../day/clock.ts';
import { SETTLE_MS } from './due.ts';

type Deps = Pick<RuntimeServices, 'tasks' | 'db' | 'org' | 'chats' | 'clock' | 'knowledge' | 'settings'>
  & Partial<Pick<RuntimeServices, 'log' | 'devices' | 'paths' | 'people'>>;
interface Row { id: string; owner_id: string; conversation_id: string | null; task_id: string | null; kind: string; title: string; spec: string; payload: string; next_at: number | null; active: number }
interface Rule { everyMs?: number; times?: string[]; tz?: string; watch?: WatchSource; [key: string]: unknown }

export function adoptSchedules(s: Deps, timer?: Pick<Scheduler, 'every'>): number {
  adoptRepeats(s);
  adoptWaits(s);
  // Wakes an older build queued: a check-in is moot; a follow-up's note named its tasks by a reference nothing fills in now.
  s.db.run("DELETE FROM wakes WHERE source = 'check-in'");
  s.db.run("UPDATE wakes SET note = 'It is time to follow up on a task I wait with (tasks.list).' WHERE note LIKE '%[[tasks %'");
  const rows = s.db.all<Row>('SELECT id, owner_id, conversation_id, task_id, kind, title, spec, payload, next_at, active FROM schedules');
  const persons = rows.filter((row) => row.owner_id === HUMAN_ID);
  const turn = persons.length ? turnOf(s, 'old schedules') : undefined;
  const later = turn && timer && hasOwnPcs(s.db);
  if (later) {
    const off = timer.every(TURN_MS, s.clock.now() + SETTLE_MS + turn.ahead * TURN_MS, async () => { off(); take(s, persons); });
  }
  return take(s, [...rows.filter((row) => row.owner_id !== HUMAN_ID && !homeElsewhere(s, row.owner_id)), ...(turn && !later ? persons : [])]);
}

function take(s: Deps, rows: readonly Row[]): number {
  if (!rows.length) return 0;
  const lines: string[] = [];
  const taken: string[] = [];
  for (const row of rows) {
    try {
      lines.push(adopt(s, row));
      taken.push(row.id);
    } catch (error) {
      s.log?.warn('an old schedule was not taken over', { id: row.id, error: String(error) }); // its row stays for the next start
    }
  }
  if (!taken.length) return 0;
  s.knowledge.memoryWrite({
    folder: 'company', title: 'What was scheduled before', by: SYSTEM_ID, kind: 'note',
    description: 'When someone asks what happened to an old reminder or scheduled message.',
    text: `Scheduled messages and reminders are gone: a task's time (\`at\`, \`repeat\`, \`when\`) does that now. What had been scheduled, and what became of it:\n\n${lines.join('\n\n')}`,
  });
  for (const id of taken) s.db.run('DELETE FROM schedules WHERE id = ?', [id]);
  return taken.length;
}

/** A to-do of an older build keeps its repeat only in its timer widget, as a rule: the word moves to the task, once. */
function adoptRepeats(s: Deps): void {
  const rows = s.db.all<{ id: string; widget: string }>(
    "SELECT id, widget FROM tasks WHERE status IN ('open', 'waiting') AND widget LIKE '%repeat%' AND ledger NOT LIKE '%repeat%'");
  for (const row of rows) {
    const widget = JSON.parse(row.widget) as { type?: string; repeat?: unknown };
    const repeat = widget.type === 'timer' ? repeatWord(widget.repeat) : undefined;
    if (repeat) s.tasks.update(row.id, { repeat }, SYSTEM_ID);
  }
}

/** A wait of an older build carries its follow-up date (`waiting_on.until`): the date becomes the task's time, once. */
function adoptWaits(s: Deps): void {
  const rows = s.db.all<{ id: string; until: number }>(
    `SELECT id, json_extract(waiting_on, '$.until') AS until FROM tasks WHERE status = 'waiting' AND "at" IS NULL AND json_valid(waiting_on)
       AND json_extract(waiting_on, '$.until') IS NOT NULL AND IFNULL(json_extract(waiting_on, '$.followedUp'), 0) = 0`);
  for (const row of rows) {
    try { s.tasks.update(row.id, { at: row.until }, SYSTEM_ID); } catch (error) { s.log?.warn('an old follow-up date was not taken over', { taskId: row.id, error: String(error) }); }
  }
}

/** One row taken over; returns its entry of the memory note. */
function adopt(s: Deps, row: Row): string {
  const rule = JSON.parse(row.spec) as Rule;
  const payload = JSON.parse(row.payload) as { body?: string; note?: string; mentions?: string[]; pausedBy?: string };
  const post = row.kind === 'message';
  const words = (post ? payload.body : payload.note) ?? row.title;
  const who = row.owner_id === HUMAN_ID ? 'the person' : s.org.get(row.owner_id)?.name ?? row.owner_id;
  const entry = `## ${excerpt(row.title, 100)}\n${post ? 'Message' : 'Reminder'} of ${who}${row.conversation_id ? `, chat ${row.conversation_id}` : ''}${row.task_id ? `, about ${row.task_id}` : ''}. Rule: ${row.spec}\n\n${words}`;
  const agentId = row.owner_id !== HUMAN_ID ? row.owner_id : agentOf(s, row.conversation_id, payload.mentions);
  const agent = agentId ? s.org.get(agentId) : undefined;
  if (!row.active || !agent || agent.archivedAt !== undefined) return `${entry}\n\n(${row.active ? 'No agent to take it' : 'It no longer ran'}: nothing was set up.)`;

  const zone = rule.tz ?? dayZone(s);
  const now = s.clock.now();
  // Several clock times a day become one daily task each.
  const moments = !rule.watch && rule.times && rule.times.length > 1
    ? rule.times.map((time) => ({ at: nextClock(time, now, zone), repeat: 'daily' }))
    : [{ at: rule.watch ? undefined : row.next_at ?? undefined, repeat: rule.watch ? undefined : repeatWord(rule) }];
  if (moments.every((moment) => moment.at === undefined) && !rule.watch) return `${entry}\n\n(It had no next time: nothing was set up.)`;
  const notes = post
    ? `The person had this scheduled as a message in chat ${row.conversation_id}. When its time comes I do what it asks there:\n\n${words}\n\nOld rule: ${row.spec} (${row.id})`
    : `${words}${row.task_id ? `\n\nAbout ${row.task_id}.` : ''}\n\nOld rule: ${row.spec} (${row.id})`;
  if (s.db.get('SELECT 1 AS n FROM tasks WHERE instr(notes, ?) > 0', [`Old rule: ${row.spec} (${row.id})`])) return `${entry}\n\n(Another PC set it up.)`;
  const made = moments.map((moment, index) => s.tasks.create({
    title: excerpt(words.replace(/\s+/g, ' '), 120), notes, assigneeKind: 'agent', assigneeId: agent.id, createdBy: row.owner_id,
    ...(row.conversation_id ? { conversationId: row.conversation_id } : {}),
    ...(moment.at !== undefined ? { at: moment.at } : {}), ...(moment.repeat && moment.at !== undefined ? { repeat: moment.repeat } : {}),
    ...(rule.watch ? { watch: { on: rule.watch, since: now } } : {}),
  }, { clientId: `old-schedule:${row.id}:${index}` }).id);
  return `${entry}\n\n(Now ${made.join(', ')} of ${agent.name}.)`;
}

/** The agent a person's post goes to: the first one it mentions, else the first of its chat. */
function agentOf(s: Deps, conversationId: string | null, mentions: string[] = []): string | undefined {
  if (!conversationId) return undefined;
  const members = s.chats.members(conversationId).filter((member) => !member.leftAt && s.org.get(member.memberId)).map((member) => member.memberId);
  return mentions.find((id) => members.includes(id)) ?? members[0];
}

/** The next "HH:MM" of the clock in `zone`. */
function nextClock(time: string, now: number, zone: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  const today = wallOf(now, zone).date;
  const at = wallTime(today, hours * 60 + minutes, zone);
  return at > now ? at : wallTime(addDays(today, 1), hours * 60 + minutes, zone);
}
