// A part's result is there for its origin the moment it ended (22.12.2026, measured: 310 quiet results lay finished 58 min
// on average, hidden until their last sibling ended): a turn of the origin that runs reads it at its next step (arrive), its
// next turn has it in its input, whatever that turn is about (pendingResults). What differs is only the wake: a part that
// chose it or was marked notify, and any part that did not finish (ended.ts comesAtOnce), wakes its origin while the
// siblings still work; a quiet one wakes nobody, until the group's last end does. The wake queue keeps the earliest dueAt
// for the group, so finishes close together cost one turn. Questions use a separate key: gathering a result must never
// withdraw an unread question.
// A successful turn gathers only the results it saw. A settled group whose parts all reached it is 'gathered'.
// A group ended from outside – a person stopped it, all work or its agent stopped, its chat was deleted, its turn is lost –
// tells its origin once who ended it and how far it came (groupEnded); one that ended with the origin's own stopped turn
// wakes nobody (runner.ts stop, `quiet`). agents.split_results reads the full texts (results); FIXES-3 A3 (18.11.2026,
// measured: one extra quiet turn for results the agent had already read): the ended parts it showed are gathered when the
// reading turn ends 'done', like an input block's.
// Decision 10 (17.11.2026): while the turn that split waits for a part (wait.ts) that part's end wakes nobody – the call
// that split it brings the same block back inside the turn (waitedResults), and those parts are gathered when that turn
// ends 'done' like the next turn's block. When the call's answer reaches nobody (it was cut, or its turn failed) the
// ended parts it held wake their origin once (wakeUnread).
// A part that stays (stays.ts) keeps its group running for days, so from its first rest on nobody waits for it: when no
// other part of the group is at work, what ended wakes the origin as a settled group would, each part once (tellEnded).
// Owns: settle, the origin's wakes (groupEnded among them), arrive, pendingResults, markGathered, results and the waiting call's block. Never: starts or
// stops a split.

import { WorkforceError } from '../../shared/errors.ts';
import { isPaused } from '../../shared/model/tasks.ts';
import { SPLIT_LIMITS, type Split, type SplitGroup } from '../../shared/model/splits.ts';
import { foldedSince } from '../agents/compact.ts';
import { staysSince } from '../context/stay-words.ts';
import { isTerminal, type SplitCore } from './core.ts';
import { comesAtOnce, SELF_STOPPED } from './ended.ts';
import { fullResults, resultsBlock } from './results.ts';
import type { Did } from './bounded.ts';
import { partDigest } from './digest.ts';
import { KvRepo } from '../store/kv.ts';
import { leftBy, letGo } from './stay-life.ts';
import { awaited, resting, stayOf } from './stays.ts';
import type { WaitNote } from './wait.ts';

export const coalesceKey = (groupId: string): string => `splits:${groupId}`;
export const noteKey = (groupId: string): string => `split-notes:${groupId}`;
export function cancelSplitWakes(core: SplitCore, group: SplitGroup): void {
  forget(core, group.id);
  for (const key of [coalesceKey, noteKey]) {
    try { core.deps.wakes.cancelKey?.(group.agentId, key(group.id)); } catch { /* the group is stopped */ }
  }
}

const TOLD = 'split.told';
const OUTLIVED = 'split.outlived';
const BATCH_MS = 1_000;
const NOTE_GOAL = 120;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The group's fan-in wake's note (short; the results come as an input block). */
export function wakeNote(group: SplitGroup, statuses: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const status of statuses) counts.set(status, (counts.get(status) ?? 0) + 1);
  const list = [...counts].map(([status, count]) => `${count} ${status}`).join(', ');
  return `My ${statuses.length === 1 ? 'part' : `${statuses.length} parts`} for "${cut(group.goal, NOTE_GOAL)}" ended (${list}). What they did and their last words are in this turn's input under "Split results": I merge them.`;
}

/** A part's own fan-in wake's note. */
function returnNote(group: SplitGroup, split: Pick<Split, 'idx' | 'title' | 'status'>): string {
  return `My part #${split.idx} "${cut(split.title, 80)}" (of "${cut(group.goal, NOTE_GOAL)}") ended (${split.status}). What it did and its last words are in this turn's input under "Split results": I merge them.`;
}

/** The chat this group was split in is deleted, and a part of it that stays elsewhere lives on (stop.ts). */
export function outlivesChat(core: SplitCore, groupId: string): void {
  new KvRepo(core.deps.db).set(OUTLIVED, groupId, true, core.now());
}
const chatDeleted = (core: SplitCore, groupId: string) => new KvRepo(core.deps.db).get(OUTLIVED, groupId) === true;
/** The chat a wake about this group is for; a deleted one is never woken. */
const homeOf = (core: SplitCore, group: SplitGroup) => (chatDeleted(core, group.id) ? undefined : group.conversationId);

/** The group is over: nothing is kept of whom it told and what it outlived. */
function forget(core: SplitCore, groupId: string): void {
  for (const ns of [TOLD, OUTLIVED]) new KvRepo(core.deps.db).delete(ns, groupId);
}

function wakeOrigin(core: SplitCore, group: SplitGroup, note: string, dueAt = core.now()): void {
  const conversationId = homeOf(core, group);
  core.deps.wakes.wake({
    agentId: group.agentId, reason: 'child', note, dueAt, coalesceKey: coalesceKey(group.id),
    ...(conversationId ? { conversationId } : {}), ...(group.taskId ? { taskId: group.taskId } : {}),
    ...(group.origin ? { origin: group.origin } : {}),
  });
}

/**
 * A part ended for good, its siblings may still work: a turn of its origin that runs reads the result at its next step, and
 * one that comes back at once (ended.ts comesAtOnce) wakes the origin after the brief batching window – a wake that is
 * withdrawn when the running turn that read it ends done.
 */
export function returned(core: SplitCore, splitId: string): void {
  const split = core.repo.getSplit(splitId);
  if (!split || !isTerminal(split.status)) return;
  letGo(core, split); // it was given a place and never came to work there: skipped, or without a folder of its own
  if (core.waits.waiting(splitId)) return;
  const group = core.repo.getGroup(split.groupId);
  if (group?.status !== 'running') return;
  arrive(core, group, split);
  if (!comesAtOnce(split)) return;
  try { wakeOrigin(core, group, returnNote(group, split), core.now() + BATCH_MS); } catch (error) {
    core.deps.log.warn('a part\'s return did not wake its origin; its group\'s end will', { splitId, error: String(error) });
  }
}

/** How much of a result a running turn is told – less when many parts come back to it; the rest stays with agents.split_results. */
const arriveChars = (parts: number) => Math.max(3_000, Math.min(8_000, Math.floor(2 * SPLIT_LIMITS.resultChars / parts)));
const ARRIVE_LEAD = 'A part of me came back while I work. If its result opens the next piece, I hand that on now (agents.split) and go on with mine.';

/** Did this turn compact already? Its handover does not know what it reads after that, and the next turn starts from the handover. */
function compacted(core: SplitCore, group: SplitGroup, runId: string): boolean {
  return foldedSince(core.deps.db, group.agentId, group.thread, core.deps.runs.get(runId)?.startedAt ?? 0);
}

/**
 * The origin's main turn, when one runs, reads the result of `split` at its next step. Read is read: the part is gathered
 * when that turn ends done. What the turn does not take (it ended first, its engine takes nothing mid-turn) or has already –
 * in its input, or from agents.split_results – is not told, nor is a turn that compacted (compacted): the next turn's input has
 * it as long as it is not gathered.
 */
function arrive(core: SplitCore, group: SplitGroup, { id, error }: Split): void {
  if (error === SELF_STOPPED) return; // its origin stopped it
  const lost = (reason: unknown) => core.deps.log.debug('a part\'s result did not reach the running turn; the next one has it', { splitId: id, error: String(reason) });
  try {
    const dispatcher = core.deps.dispatcher();
    const runId = dispatcher.activity().find((item) => item.agentId === group.agentId && !item.split)?.runId;
    if (!runId) return;
    const text = () => {
      const split = core.repo.getSplit(id);
      if (!split || !waiting(split) || core.shown.has(id) || core.read.get(runId)?.includes(id) || compacted(core, group, runId)) return '';
      return `${ARRIVE_LEAD}\n${blockOf(core, [{ group, splits: core.repo.listSplits({ groupId: group.id }), shown: [split] }], arriveChars(group.parts))}`;
    };
    dispatcher.tell?.(group.agentId, runId, text, undefined, () => (compacted(core, group, runId) ? undefined : core.noteRead(runId, [id]))).catch(lost);
  } catch (reason) { lost(reason); }
}

/** What the origin reads when a whole group ended from outside: who ended it, how far it came, how its results are read. */
function endedNote(group: SplitGroup, splits: readonly Split[], why: string): string {
  const done = splits.filter((split) => split.status === 'done').length;
  return `My ${splits.length === 1 ? 'part' : `${splits.length} parts`} for "${cut(group.goal, NOTE_GOAL)}" ended before the work was through. ${why} ${done ? `${done} of ${splits.length}` : 'None'} finished; agents.split_results {"groupId":"${group.id}"} shows what each brought back. `
    + 'What a person stopped starts again only when they ask; otherwise I go on with what is still needed, or say what is missing to whoever waits for it.';
}

/**
 * A whole group ended from outside (`why`, as its parts say it): its origin wakes once, except for a turn of it that waits
 * for these parts – its call comes back with them. `chatGone`: the chat it was split in is deleted, so the wake names none;
 * a paused task is left out too, since a wake about it is dropped.
 */
export function groupEnded(core: SplitCore, group: SplitGroup, why: string, chatGone = false): void {
  const splits = core.repo.listSplits({ groupId: group.id });
  if (!splits.length || splits.some((split) => core.waits.waiting(split.id))) return;
  const task = group.taskId ? core.services()?.tasks?.get(group.taskId) : undefined;
  const { conversationId, taskId, ...rest } = group;
  const about = { ...rest, ...(conversationId && !chatGone ? { conversationId } : {}), ...(taskId && !(task && isPaused(task)) ? { taskId } : {}) };
  try { wakeOrigin(core, about, endedNote(group, splits, why)); } catch (error) {
    core.deps.log.warn('the end of a split group did not wake its origin', { groupId: group.id, error: String(error) });
  }
}

/** Nobody in this running group is still waited for; what is left stays in its place (stays.ts awaited). */
const onlyStays = (core: SplitCore, splits: readonly Split[]) => !splits.some((split) => awaited(core.deps.db, split));

/**
 * What ended in a group in which the origin waits for nobody any more wakes it, although a part that stays works on. For
 * each of them once, however often that one rests: who was told stands in a kv row, in one transaction with the wake.
 */
function tellEnded(core: SplitCore, group: SplitGroup, splits: readonly Split[]): void {
  const { db } = core.deps;
  const kv = new KvRepo(db);
  const told = kv.get<string[]>(TOLD, group.id) ?? [];
  const news = splits.filter((split) => isTerminal(split.status) && !told.includes(split.id));
  if (!news.length) return;
  db.tx(() => {
    kv.set(TOLD, group.id, [...told, ...news.map((split) => split.id)], core.now());
    const coming = news.filter((split) => waiting(split) && split.error !== SELF_STOPPED && !core.waits.waiting(split.id));
    if (coming.length) wakeOrigin(core, group, wakeNote(group, coming.map((split) => split.status)));
  });
}

/** A running group whose splits all ended: settled, the origin woken. True when it settled. */
export function settle(core: SplitCore, groupId: string): boolean {
  const group = core.repo.getGroup(groupId);
  if (!group || group.status !== 'running') return false;
  const splits = core.repo.listSplits({ groupId });
  if (!splits.every((split) => isTerminal(split.status))) {
    if (onlyStays(core, splits)) tellEnded(core, group, splits);
    return false;
  }
  if (chatDeleted(core, groupId)) { // no turn comes there any more that would gather it
    core.repo.updateGroup(groupId, { status: 'stopped', endedAt: core.now() });
    groupEnded(core, group, 'The chat it was split in was deleted.');
    forget(core, groupId);
    core.release(splits);
    return true;
  }
  core.deps.db.tx(() => {
    forget(core, groupId);
    core.repo.updateGroup(groupId, { status: 'settled', endedAt: core.now() });
    // Decision 10: parts a turn of the origin waits for reach it in that call's result, so they wake nobody.
    if (splits.some((split) => split.gatheredAt === undefined && !core.waits.waiting(split.id))) wakeOrigin(core, group, wakeNote(group, splits.map((split) => split.status)));
  });
  return true;
}

/** Ended, and not yet with its origin. */
const waiting = (split: Split) => isTerminal(split.status) && split.gatheredAt === undefined;
/** Is that worth a wake of its own? A quiet one waits for the origin's next step or turn while its siblings work. */
const wakes = (core: SplitCore, group: SplitGroup, split: Split) => waiting(split)
  && (group.status !== 'running' || comesAtOnce(split) || (split.error !== SELF_STOPPED && onlyStays(core, core.repo.listSplits({ groupId: group.id }))));

/**
 * Decision 10: the ended parts of `group` that reached nobody – their wake was skipped while a call waited for them, and
 * that call's answer was not read – wake the origin once, with the notes they sent it meanwhile.
 */
export function wakeUnread(core: SplitCore, group: SplitGroup, notes: readonly WaitNote[] = []): void {
  if (group.status !== 'running' && group.status !== 'settled') return;
  const unread = core.repo.listSplits({ groupId: group.id }).filter((split) => wakes(core, group, split) && !core.waits.waiting(split.id));
  if (unread.length) wakeOrigin(core, group, wakeNote(group, unread.map((split) => split.status)));
  if (notes.length) core.deps.wakes.wake({
    agentId: group.agentId, conversationId: homeOf(core, group), taskId: group.taskId, origin: group.origin,
    reason: 'child', note: notesText(notes).join('\n'), coalesceKey: noteKey(group.id),
  });
}

/**
 * The origin's "Split results" block for its next turn on `thread`: every part there that ended and has not reached it yet
 * (its group running or settled), groups oldest first; `splitIds` are those parts. After it, the background commands of parts
 * it has read already that ended since (commands.ts late).
 */
export function pendingResults(core: SplitCore, agentId: string, thread: string): { splitIds: string[]; text: string } | undefined {
  const late = core.commands.late(agentId, thread);
  const groups = core.repo.listGroups({ agentId, thread, statuses: ['running', 'settled'] }).reverse();
  if (!groups.length) return late;
  const splits = core.repo.listSplits({ groupIds: groups.map((group) => group.id) });
  const entries = groups.map((group) => {
    const all = splits.filter((split) => split.groupId === group.id).sort((a, b) => a.idx - b.idx);
    return { group, splits: all, shown: all.filter(waiting) };
  }).filter((entry) => entry.shown.length);
  if (!entries.length) return late;
  const splitIds = entries.flatMap((entry) => entry.shown.map((split) => split.id));
  for (const id of splitIds) core.shown.add(id);
  const block = blockOf(core, entries);
  return late ? { splitIds: [...splitIds, ...late.splitIds], text: `${block}\n${late.text}` } : { splitIds, text: block };
}

/** Decision 10: how many characters of my parts' notes while I waited ride in that call's result. */
const NOTES_CHARS = 6_000;
export const TOLD_WAITING = 'What my parts told me while I waited:';
export const STILL_WORKING = 'My other parts work on. Each comes back on its own: at my next step while I work, else with my next turn, or it wakes me.';

/** The notes of a wait as lines, newest last, within NOTES_CHARS; [] when none came. */
function notesText(notes: readonly WaitNote[]): string[] {
  if (!notes.length) return [];
  const lines: string[] = [];
  let size = 0;
  for (const note of [...notes].reverse()) {
    const line = `- ${note.text.trim()}`;
    if (size + line.length + 1 > NOTES_CHARS) { lines.push(`- … ${notes.length - lines.length} earlier notes`); break; }
    lines.push(line);
    size += line.length + 1;
  }
  return [TOLD_WAITING, ...lines.reverse()];
}

/**
 * Decision 10: the result of the call that split with `wait` – the "Split results" block the origin's next turn would
 * have got for the parts it waited for (`shown`, of the group's `splits`), the notes they sent while it waited, and,
 * while a part of that group still works, that it comes back on its own.
 */
export function waitedResults(core: SplitCore, group: SplitGroup, splits: readonly Split[], shown: readonly Split[], notes: readonly WaitNote[]): string {
  const block = blockOf(core, [{ group, splits, shown }]);
  const working = splits.some((split) => awaited(core.deps.db, split)); // also a part one of them added (join)
  const stay = splits.filter((split) => !isTerminal(split.status) && !awaited(core.deps.db, split)).map((split) => `#${split.idx}`);
  return [block, ...notesText(notes), ...(working ? [STILL_WORKING] : []), ...(stay.length ? [`${stay.join(', ')} ${stay.length > 1 ? 'stay where they are and work' : 'stays where it is and works'} on there.`] : [])].join('\n');
}

/** The "Split results" block of these parts for their origin, who has read of their commands what stands in it (commands.ts seen). */
function blockOf(core: SplitCore, entries: ReadonlyArray<{ group: SplitGroup; splits: readonly Split[]; shown: readonly Split[] }>, limit?: number): string {
  const block = resultsBlock(core.deps.runs, entries, limit, (split) => digestOf(core, split), (split) => endsOf(core, split));
  core.commands.seen(block, entries.flatMap((entry) => entry.shown.map((split) => split.id)));
  return block;
}

/** The lines under a part's head: how its commands stand, what its ended stays left, and where it stays now. */
function endsOf(core: SplitCore, split: Split) {
  const { db } = core.deps;
  const stay = isTerminal(split.status) ? undefined : stayOf(db, split.id);
  const now = split.status === 'running' ? 'works now' : resting(db, split) ? 'rests' : 'waits to start';
  return [...core.commands.ends(split), ...leftBy(core, split.id),
    ...(stay ? [{ line: `It stays with ${staysSince(core.services() ?? {}, stay)} and ${now}.`, tail: '' }] : [])];
}

/** What a part did, as its run journal has it (digest.ts); none when it cannot be read, or without the secrets that mask it. */
function digestOf(core: SplitCore, split: Split): Did | undefined {
  const secrets = core.services()?.secrets;
  if (!secrets) return undefined;
  try { return partDigest(core.deps.runs, split, (text) => secrets.redact(text)); } catch (error) {
    core.deps.log.debug('a part\'s digest unavailable', { splitId: split.id, error: String(error) });
    return undefined;
  }
}

/**
 * The origin's turn `runId` that showed those parts ended 'done': they are gathered; a settled group whose parts all
 * reached it is 'gathered'. Returns the ids of the groups it touched.
 */
export function markGathered(core: SplitCore, runId: string, splitIds: readonly string[]): string[] {
  const now = core.now();
  const touched = new Set<string>();
  core.commands.gathered(splitIds);
  for (const id of new Set(splitIds)) {
    const split = core.repo.getSplit(id);
    if (!split || !waiting(split)) continue;
    core.repo.updateSplit(id, { gatheredAt: now });
    core.shown.delete(id);
    touched.add(split.groupId);
  }
  if (!touched.size) return [];
  core.deps.log.info('split results gathered', { runId, parts: splitIds.length });
  const done: string[] = [];
  for (const id of touched) {
    const group = core.repo.getGroup(id);
    const splits = core.repo.listSplits({ groupId: id });
    if (!group || splits.some((split) => wakes(core, group, split))) continue; // another part ended meanwhile: its wake brings it
    // What ended reached the origin already: its fan-in wake (when not claimed yet) would bring nothing new.
    try { core.deps.wakes.cancelKey?.(group.agentId, coalesceKey(id)); } catch { /* the wake runs and finds no results */ }
    if (group.status !== 'settled') continue;
    core.repo.updateGroup(id, { status: 'gathered', gatheredAt: now });
    done.push(id);
  }
  if (done.length) core.release(core.repo.listSplits({ groupIds: done }));
  return [...touched];
}

/**
 * agents.split_results: a group's (or its part's) full results – B-080: any group of mine, from whichever thread I split it
 * in (chat.read shows me those chats anyway); without groupId this thread's newest group, else my newest. Another agent's
 * group stays its own. The fan-in (pendingResults, the wake) stays on the group's own thread. `ended`: the parts shown that
 * ended and had not reached me yet (FIXES-3 A3: read is read – gathered when the reading turn ends 'done'). `runId`: my main
 * turn reads; none: a part of me does, and what it reads has not reached me.
 */
export function results(core: SplitCore, agentId: string, q: { groupId?: string; idx?: number; thread?: string; runId?: string }): { text: string; ended: string[] } {
  let group: SplitGroup | undefined;
  if (q.groupId) {
    group = core.repo.getGroup(q.groupId);
    if (!group) throw new WorkforceError('not_found', `I have no split group ${q.groupId}.`);
    if (group.agentId !== agentId) throw new WorkforceError('forbidden', `Split group ${q.groupId} belongs to another agent.`);
  } else {
    group = (q.thread !== undefined ? core.repo.listGroups({ agentId, thread: q.thread, limit: 1 })[0] : undefined)
      ?? core.repo.listGroups({ agentId, limit: 1 })[0];
  }
  if (!group) return { text: 'I have no split results yet.', ended: [] };
  const splits = core.repo.listSplits({ groupId: group.id }).sort((a, b) => a.idx - b.idx);
  if (q.idx !== undefined && !splits.some((split) => split.idx === q.idx)) throw new WorkforceError('not_found', `Split group ${group.id} has no part #${q.idx}.`);
  const text = fullResults(core.deps.runs, group, splits, q.idx, (split) => endsOf(core, split));
  const shown = splits.filter((split) => q.idx === undefined || split.idx === q.idx);
  if (q.runId !== undefined) core.commands.seen(text, shown.map((split) => split.id)); // what a sibling part reads is not read by the origin
  const open = group.status === 'running' || group.status === 'settled';
  // A part gathered before counts again when this showed how its command ended (commands.ts late).
  const read = shown.filter((split) => ((open && waiting(split)) || core.commands.wasShown(split.id)));
  return { text, ended: read.map((split) => split.id) };
}
