// What the live piece above the message field (ui/chat/WorkView.tsx) shows of the jobs at work for a chat (28.12.2026). A small
// helper model (day/helper.ts, low effort, never an account billed per use) reads the chat's last lines and short work signals
// (updates, action categories, task and part titles) and draws each job: a slim bar with its steps, a count, an estimate of how
// far it is, or a calm line, with about two words (chat/glance-answer.ts holds the question and checks the answer). It returns
// data, never markup: the chat it reads can hold text from outside. Until it has answered, and when it cannot, the view draws a
// calm line with the step in plain words (shared/text/plain-step.ts); why it could not stands in the log.
// It is asked only when somebody who is at their device has the chat before them (chats.look, ui/chat/glance.ts), and then
// only when something changed and the pause it chose itself is over, or when a new job began: work nobody looks at costs
// nothing, and the first look after a while catches up. One question covers all jobs of the chat; one runs at a time in this runtime.
// Each goal keeps what was drawn for it last, in memory only: the helper sees it again with
// what the worker said since, so that the bar follows a long job, and nothing goes back.
// In between questions the PC keeps chosen counts current, also after a split's parent turn ends.
// A line is shown to everyone in the chat, so a job counts only when all of them may read what it works on (openTo).
// Owns: when the helper is asked and what it reads. Never: a job's state, who may see it
// (people/events.ts), a link, a stop, or a word stored anywhere.

import '../contracts/splits.ts'; // RuntimeServices.splits
import type { RuntimeServices } from '../contracts.ts';
import type { AgentActivity, GlancePart, RunGlance } from '../../shared/model/runs.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { SPLIT_TERMINAL, type SplitGroupView } from '../../shared/model/splits.ts';
import { oneLine, toolDoing } from '../../shared/text/step-label.ts';
import { chatBlocks } from '../agents/chat-out.ts';
import { helperOf, type HelperDeps } from '../day/helper.ts';
import { rowAuthor, rowWords, type AuthorRow } from '../knowledge/row-author.ts';
import { readsTask } from '../people/access.ts';
import { accepted, answersFor, GLANCE_SCHEMA, JOBS, PIECES_MAX, str, SYSTEM_GLANCE, type GlanceJob, type LastDrawn } from './glance-answer.ts';
import { chatLiveOf, type ChatLive } from './live.ts';

export type GlanceServices = HelperDeps & Pick<RuntimeServices, 'db' | 'bus' | 'tasks' | 'chats' | 'log'> & Partial<Pick<RuntimeServices, 'splits'>>;

/** A run younger than this is not asked about yet: it has said and done nothing, and the view draws its calm line without help. */
export const FIRST_MS = 8_000;
/** The helper chooses the pause until the next question within these bounds (minutes). */
const NEXT_MIN = 1, NEXT_MAX = 10;
/** A job that began after the last question does not wait for the pause, only this long. */
export const SOON_MS = 20_000;
/** After a failure the chat is left alone this long. */
export const FAIL_MS = 3 * 60_000;
/** A line outlives the pause by this much, then the step in plain words shows again; while nobody says anything new, each look holds it on. */
const SPARE_MS = 2 * 60_000;
const ASK_MS = 30_000;

const PART_CHARS = 2_560, NOTES = 4, NOTE_CHARS = 240, BETWEEN = 8, BETWEEN_CHARS = 150, LINES = 6, LINE_CHARS = 200, PART_NAME_CHARS = 40;
/** So many notes of a run are read back: an hour or two of talk. */
const NOTES_READ = 80;
/** So long at one step: the steps after it were perhaps named for other work. And so long a chat job without a goal shows no estimate. */
const STOOD_MS = 15 * 60_000, OPEN_MS = 10 * 60_000;
const CHATS_MAX = 200, GOALS_MAX = 400;

interface Said { seq: number; words: string; at: number }

/** What a run said between its steps, newest first (turn-attempt.ts journals it as note 'Update'), without its chat blocks. */
function saidBy(s: GlanceServices, runId: string, limit: number): Said[] {
  const rows = s.db.all<{ seq: number; data: string; created_at: number }>(
    `SELECT seq, data, created_at FROM run_items WHERE run_id = ? AND kind = 'note' AND name = 'Update' ORDER BY seq DESC LIMIT ?`, [runId, limit]);
  return rows.flatMap((row) => {
    const words = chatBlocks(str((JSON.parse(row.data) as { text?: unknown } | null)?.text), { final: true }).rest.trim();
    return words ? [{ seq: row.seq, words, at: row.created_at }] : [];
  });
}

/** Of what lies between the newest notes and the last look (or the start), some evenly spread ones, newest first: a look may come after an hour. */
function spread(notes: Said[]): Said[] {
  if (notes.length <= BETWEEN) return notes;
  return Array.from({ length: BETWEEN }, (_, at) => notes[Math.round(at * (notes.length - 1) / (BETWEEN - 1))]!);
}

/** `goal`: what stays the same over a job's turns, so that a later turn goes on with the same drawing. */
interface Job extends GlanceJob { run: AgentActivity; lines: string[]; mark: string; goal: string; counter?: string; newest?: number }

/** Whether everyone in this chat may read all this run works for: its task, and each other chat it serves. `readers`: the people of the organisation in the chat; the owner reads all of it. */
function openTo(s: GlanceServices, run: AgentActivity, chatId: string, readers: readonly string[]): boolean {
  if (!readers.length) return true;
  const others = new Set([...(run.chats ?? []), run.conversationId, run.taskId].filter((id): id is string => Boolean(id) && id !== chatId));
  return [...others].every((id) => {
    const task = s.tasks.get(id);
    if (task) return readers.every((reader) => readsTask(s.db, reader, task));
    const inside = new Set(s.chats.members(id).map((member) => member.memberId));
    return readers.every((reader) => inside.has(reader));
  });
}

/** A split normally starts AFTER its parent turn ends. Put one group counter on its first live part,
 *  transferring it as parts end. Never borrow another part's words or its chat to describe this one. */
function jobsFor(s: GlanceServices, runs: AgentActivity[], now: number, readers: readonly string[], chatId: string, drawn: Desk['drawn']): Job[] {
  const groups = new Map<string, SplitGroupView | undefined>();
  const taken = new Set<string>();
  const jobs: Job[] = [];
  for (const run of runs) {
    const split = run.split;
    let group: SplitGroupView | undefined;
    if (split) {
      if (!groups.has(split.groupId)) groups.set(split.groupId, s.splits?.list({ groupId: split.groupId })[0]);
      group = groups.get(split.groupId);
      if (group && readers.length && !openTo(s, { ...run, conversationId: group.conversationId, taskId: group.taskId,
        chats: group.splits.flatMap((part) => part.chat ? [part.chat] : []) }, chatId, readers)) continue;
    }
    if (now - (group?.startedAt ?? group?.createdAt ?? run.startedAt) < FIRST_MS) continue;
    if (group && (taken.has(group.id) || runs.some((other) => other.runId === group?.parentRunId))) group = undefined;
    if (group) taken.add(group.id);
    jobs.push(jobOf(s, run, now, chatId, readers, drawn, group));
  }
  return jobs;
}

function jobOf(s: GlanceServices, run: AgentActivity, now: number, chatId: string, readers: readonly string[], drawn: Desk['drawn'], shared?: SplitGroupView): Job {
  const all = saidBy(s, run.runId, NOTES_READ);
  const said = all.slice(0, NOTES);
  // Only a fixed phrase from the tool's name. Neither the live step (possibly a command or thought)
  // nor a tool's arguments, result or arbitrary name belong in this question.
  const call = s.db.all<{ name: string | null }>(
    "SELECT name FROM run_items WHERE run_id = ? AND kind = 'tool_call' ORDER BY seq DESC LIMIT 1", [run.runId])[0];
  const action = call?.name ? toolDoing(call.name) : undefined;
  const task = run.taskId ? s.tasks.get(run.taskId) : undefined;
  const goal = run.split || !task ? run.runId : [task.id, task.title, task.doneWhen].join('\n');
  const before = drawn.get(goal);
  const last = before && { ...before, stood: before.since !== undefined && now - before.since >= STOOD_MS };
  const known = last?.run === run.runId ? last.seq ?? 0 : 0;
  const between = spread(all.slice(NOTES).filter((note) => note.seq > known));
  const minute = (at: number) => Math.max(0, Math.round((at - run.startedAt) / 60_000));
  const group: SplitGroupView | undefined = run.split ? undefined : s.splits?.list({ parentRunId: run.runId, limit: 1 })[0];
  const parts = group?.splits ?? [];
  // Keep the whole current group, not only its first few parts. Shorten each note as the group grows.
  const share = Math.floor(PART_CHARS / Math.max(1, parts.length));
  const titleChars = Math.min(80, Math.max(12, Math.floor(share / 4)));
  const noteChars = Math.min(NOTE_CHARS, Math.max(16, share - titleChars));
  const partsSaid = parts.map((part) => ({ part, said: part.run ? saidBy(s, part.run.id, 1)[0] : undefined }));
  const ended = parts.filter((part) => SPLIT_TERMINAL.includes(part.status)).length;
  const units = shared?.splits ?? parts;
  const done = units.filter((part) => part.status === 'done').length;
  const counted = units.length >= 2 ? { done, total: units.length } : !run.split && task && task.progress.total >= 2 ? task.progress : undefined;
  const source = shared ?? group;
  const counter = source && units.length >= 2 ? `group:${source.id}` : `task:${run.runId}`;
  const shownParts = group && partsOf(group);
  const own = shownParts && openTo(s, { ...run, chats: [...(run.chats ?? []), ...parts.flatMap((part) => (part.chat ? [part.chat] : []))] }, chatId, readers) ? shownParts : undefined;
  const who = s.db.get<{ name: string }>('SELECT name FROM agents WHERE id = ?', [run.agentId])?.name;
  const title = run.split?.title || task?.title;
  const plan = run.split ? '' : planOf(s, run.runId);
  const lines = [
    `Its name: ${oneLine(title || 'an answer in this chat', 160)}`,
    ...(who ? [`Done by: ${oneLine(who, 40)}`] : []),
    ...(own ? ['Can show its parts'] : []),
    ...(task?.doneWhen ? [`Done when: ${oneLine(task.doneWhen, 200)}`] : []),
    `At work for ${Math.max(0, Math.round((now - run.startedAt) / 60_000))} min${run.waiting ? ', waiting right now' : ''}`,
    ...(action ? [`Recent action: ${action}`] : []),
    ...(counted ? [`Counted: ${counted.done} of ${counted.total} ${units.length >= 2 ? 'parts' : 'to-dos'} done${shared ? ' in the whole group' : ''}`] : []),
    ...(plan ? [`Its own plan: ${plan}`] : []),
    ...said.map((note, at) => `${at ? 'Earlier' : 'Newest'} note${known && note.seq <= known ? ', known to you' : ''}: ${oneLine(note.words, NOTE_CHARS)}`),
    ...(between.length ? [`Before that, ${known ? 'since your last answer' : 'since it began'}, newest first:`, ...between.map((note) => `  minute ${minute(note.at)}: ${oneLine(note.words, BETWEEN_CHARS)}`)] : []),
    ...partsSaid.map(({ part, said: last }) => `Part "${oneLine(part.title, titleChars)}" (${part.status})${last ? `: ${oneLine(last.words, noteChars)}` : ''}`),
  ];
  return {
    run, lines, ...(title ? { title } : {}), goal, ...(last ? { last } : {}), ...(all[0] ? { newest: all[0].seq } : {}),
    ...(!task && !run.split && !plan && now - run.startedAt < OPEN_MS ? { open: true } : {}), ...(counted ? { counted, counter } : {}), ...(own ? { parts: own } : {}),
    notes: [...[...said, ...between].map((note) => note.words), ...partsSaid.flatMap(({ said: last }) => (last ? [last.words] : []))],
    mark: said.length || units.length || counted || action || run.split || task
      ? [run.runId, action, said[0]?.seq, plan, counter, counted?.done, counted?.total, ended, ...partsSaid.map(({ said: last }) => last?.seq)].join(':') : '',
  };
}

/** The plan its engine keeps (Codex, ACP), when it keeps one: its steps in order with how each stands. */
function planOf(s: GlanceServices, runId: string): string {
  const row = s.db.get<{ data: string }>("SELECT data FROM run_items WHERE run_id = ? AND kind = 'plan' ORDER BY seq DESC LIMIT 1", [runId]);
  const steps = row ? (JSON.parse(row.data) as { steps?: Array<{ text?: unknown; status?: unknown }> } | null)?.steps ?? [] : [];
  return steps.slice(0, 12).map((step) => `${oneLine(str(step.text), 40)} (${str(step.status)})`).join(', ');
}

/** A group's parts as the view draws them: few enough to stand side by side, and not all over. */
function partsOf(group: SplitGroupView): GlancePart[] | undefined {
  const { splits } = group;
  if (splits.length < 2 || splits.length > PIECES_MAX || splits.every((part) => SPLIT_TERMINAL.includes(part.status))) return undefined;
  return splits.map((part) => ({
    name: oneLine(part.title.replace(/^(?:part|teil)\s*\d+\s*[:.–-]\s*/iu, ''), PART_NAME_CHARS),
    state: part.status === 'done' ? 'done' : part.status === 'running' ? 'now' : SPLIT_TERMINAL.includes(part.status) ? 'off' : 'open',
  }));
}

function chatLines(s: GlanceServices, chatId: string): string[] {
  return s.db.all<AuthorRow & { body: string }>(
    `SELECT m.body, m.author_kind, m.author_id, a.name FROM messages m LEFT JOIN agents a ON a.id = m.author_id
     WHERE m.conversation_id = ? AND m.kind IN ('text', 'answer') AND m.state = 'final' AND m.body != '' ORDER BY m.seq DESC LIMIT ?`,
    [chatId, LINES]).reverse().map((line) => `${rowAuthor(line, 'The person')}: ${oneLine(rowWords(line), LINE_CHARS)}`);
}

/** Per runtime (by its bus): when each chat may be asked about again, what was known the last time, and whether a question runs. */
interface Pause { asked: number; next: number; seen: string; runs?: ReadonlySet<string>; counters: Map<string, string | null> }
interface Desk { asking: boolean; alone?: true; chats: Map<string, Pause>; drawn: Map<string, LastDrawn> }

/** A model chooses the form; the store supplies fresh values, even during the pause. A new counter
 *  without a decision (e.g. no available helper) can show the app's own labelled tally. */
function refresh(live: ChatLive, chatId: string, jobs: Job[], counters: Pause['counters'], hold: number,
  answers?: Map<string, RunGlance | undefined>): void {
  for (const { run, counted, counter, parts } of jobs) {
    const had = answers?.has(run.runId) ? answers.get(run.runId) : run.glances?.find((line) => line.chatId === chatId);
    const unit = counter ? counters.get(counter) : undefined;
    if (counter && counted && unit !== null) {
      const group = counter.startsWith('group:') && (run.split || run.waiting);
      live.glance(run.runId, chatId, {
        chatId, ...worded(had), ...(group ? { scope: 'group' } : {}),
        done: counted.done, total: counted.total, unit: group ? 'parts' : unit || (counter.startsWith('task:') ? 'to-dos' : 'parts'),
      }, hold);
    } else if (had?.scope === 'group' || (had?.parts && !parts) || (!counter && had?.done !== undefined && counters.get(`task:${run.runId}`) != null)) {
      const words = worded(had);
      live.glance(run.runId, chatId, Object.keys(words).length ? { chatId, ...words } : undefined, hold);
    } else if (had || answers?.has(run.runId)) {
      const fresh = had?.parts ? { parts } : had?.steps && counted && had.total === counted.total ? { done: counted.done } : {};
      live.glance(run.runId, chatId, had && { ...had, ...fresh }, hold);
    }
  }
}
/** What of a line outlives its picture: its words. */
function worded(had: RunGlance | undefined): Partial<RunGlance> {
  const { stage, label } = had ?? {};
  return { ...(stage ? { stage } : {}), ...(label ? { label } : {}) };
}
const desks = new WeakMap<object, Desk>();

function deskOf(bus: object): Desk {
  let desk = desks.get(bus);
  if (!desk) desks.set(bus, desk = { asking: false, chats: new Map(), drawn: new Map() });
  return desk;
}

/** Somebody has this chat before them: asks the helper about its jobs when that is due. Resolves to whether it was asked; never rejects. */
export async function lookAt(s: GlanceServices, chatId: string): Promise<boolean> {
  const desk = deskOf(s.bus);
  const last = desk.chats.get(chatId);
  const began = s.clock.now();
  if (desk.asking) return false;
  const counters = last?.counters ?? new Map<string, string | null>();
  try {
    const live = chatLiveOf(s.bus);
    // Another PC's run is told by that PC; what waits for memory or folds its context has nothing to say yet.
    if (!live) return false;
    const current = () => {
      const readers = s.chats.members(chatId).map((member) => member.memberId).filter(isPersonId);
      const runs = live.of(chatId).filter((run) => !run.deviceId && !run.queued && !run.fold && openTo(s, run, chatId, readers)).slice(0, JOBS);
      return jobsFor(s, runs, s.clock.now(), readers, chatId, desk.drawn);
    };
    const jobs = current();
    const seen = jobs.map((job) => job.mark).filter(Boolean).join(' ');
    if (!seen) return false;
    const fresh = !!last?.runs && began >= last.asked + SOON_MS && jobs.some((job) => job.mark && !last.runs!.has(job.run.runId));
    if (last && !fresh && (began < last.next || seen === last.seen)) {
      refresh(live, chatId, jobs, counters, Math.max(0, last.next - began) + SPARE_MS);
      return false;
    }
    const helper = helperOf(s);
    if (!helper) {
      if (!desk.alone) s.log.warn('chat: no model for the progress lines, the bar shows plain steps', { conversationId: chatId });
      desk.alone = true;
      refresh(live, chatId, jobs, counters, SPARE_MS);
      return false;
    }
    desk.alone = undefined;
    desk.asking = true;
    const chat = chatLines(s, chatId);
    const prompt = [
      'Chat, its last lines:', ...chat, '',
      'Jobs:', ...jobs.map((job, at) => [`J${at + 1}`, ...[...job.lines, ...lastLine(job.last, began)].map((line) => `  ${line}`)].join('\n')),
    ].join('\n');
    const reply = await helper({ purpose: 'glance', system: SYSTEM_GLANCE, prompt, schema: GLANCE_SCHEMA, effort: 'low', allowPaid: false, signal: AbortSignal.timeout(ASK_MS), deadlineMs: ASK_MS })
      .catch((error: unknown) => {
        refresh(live, chatId, current(), counters, SPARE_MS);
        throw error;
      });
    const answer = (reply.structured ?? {}) as { jobs?: unknown; next?: unknown };
    const shownFor = answersFor(jobs, answer.jobs).map((entry, at) => accepted(entry, { ...jobs[at]!, chat: chat.join('\n') }));
    const pause = typeof answer.next === 'number' && Number.isFinite(answer.next) ? answer.next : NEXT_MIN;
    const gap = Math.min(NEXT_MAX, Math.max(NEXT_MIN, pause)) * 60_000;
    const choices: Pause['counters'] = new Map();
    const answers = new Map<string, RunGlance | undefined>();
    for (const [at, job] of jobs.entries()) {
      const shown = shownFor[at];
      if (shown?.steps || shown?.estimate !== undefined) keep(desk.drawn, job.goal, {
        ...(shown.steps ?? (job.last?.names ? { names: job.last.names, at: job.last.at } : {})), estimate: shown.estimate ?? job.last?.estimate,
        run: job.run.runId, seq: job.newest, when: began,
        since: shown.steps && shown.steps.at !== job.last?.at ? began : job.last?.since ?? began }, GOALS_MAX);
      if (job.counter && job.counted) {
        if (shown && !shown.steps && shown.total === job.counted.total && shown.done === job.counted.done) {
          choices.set(job.counter, shown.unit ?? '');
          // Only the stage belongs to this run. Re-read the counter after inference: it may have
          // changed or moved to another part while the helper was working.
          answers.set(job.run.runId, { chatId, ...worded({ chatId, ...shown }) });
          continue;
        }
        choices.set(job.counter, null);
      }
      answers.set(job.run.runId, shown && { chatId, ...shown });
    }
    // What came of it, without a word of the chat: a view that stays plain can be told from one nobody asked for.
    s.log.info('chat: the helper drew the jobs', { conversationId: chatId, ms: s.clock.now() - began, drawn: shownFor.map(kindOf).join(' ') });
    refresh(live, chatId, current(), choices, gap + SPARE_MS, answers);
    keep(desk.chats, chatId, { asked: s.clock.now(), next: s.clock.now() + gap, seen, runs: new Set(jobs.map((job) => job.run.runId)), counters: choices }, CHATS_MAX);
    return true;
  } catch (error) {
    keep(desk.chats, chatId, { asked: s.clock.now(), next: s.clock.now() + FAIL_MS, seen: last?.seen ?? '', counters }, CHATS_MAX); // no `runs`: a new job waits too
    try { s.log.warn('chat: no progress line this time', { conversationId: chatId, error: String(error) }); } catch { /* nothing to report to */ }
    return false;
  } finally {
    desk.asking = false;
  }
}

/** The newest entries stay, the oldest leave. */
function keep<T>(map: Map<string, T>, key: string, entry: T, max: number): void {
  map.delete(key);
  map.set(key, entry);
  if (map.size > max) map.delete(map.keys().next().value!);
}

function lastLine(last: LastDrawn | undefined, now: number): string[] {
  if (last?.names && last.stood) {
    const quoted = last.names.slice(0, (last.at ?? 0) + 1).map((name) => `"${name}"`), here = quoted.at(-1)!;
    return [`Your last answer: steps ${quoted.join(', ')}, at ${quoted.length}${last.estimate === undefined ? '' : `; about ${last.estimate} percent`}. It has stood at ${here} for ${Math.round((now - last.since!) / 60_000)} min. What you had named after it is left out, for the work may have gone another way: after ${here}, name anew what the notes show it doing now and what still follows, and move at on if ${here} is over.`];
  }
  const said = [last?.names && `steps ${last.names.map((name) => `"${name}"`).join(', ')}, at ${(last.at ?? 0) + 1}`, last?.estimate !== undefined && `about ${last.estimate} percent`].filter(Boolean);
  return said.length ? [`Your last answer${last?.when === undefined ? '' : `, ${Math.round((now - last.when) / 60_000)} min ago`}: ${said.join('; ')}`] : [];
}

const kindOf = (shown: Partial<RunGlance> | undefined): string => !shown ? 'nothing'
  : `${shown.steps ? 'steps' : shown.parts ? 'parts' : shown.chart ? 'chart' : shown.total ? 'count' : shown.flow ? 'flow' : shown.estimate ?? shown.percent ? 'bar' : 'words'}${shown.estimate === undefined ? '' : `~${shown.estimate}`}`;
