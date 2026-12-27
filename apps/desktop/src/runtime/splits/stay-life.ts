// How a part that stays lives (stays.ts says who stays where, stay-end.ts what an ended stay leaves behind). A part without
// a place ends with its turn; one that stays rests then, whatever its last words are, and only this ends it: it says so
// itself (agents.split_tell {to: "origin", end}), its origin calls it back or stops it, it fails for good, or its place is gone.
//   its place    – moveStay: given, changed or let go of at any time. What it had to do in the old one is settled there and
//                  then; whether it rests and what it was told go along with it;
//   turn over    – stayTurn: what the turn read is no longer new, and the row rests, in one transaction. A crash in between
//                  must not leave a part that rests with its lines unread, nor one that reads them twice;
//   place gone   – its task is finished ("over": lines left there are the main part's), or the chat is deleted or the task
//                  somebody else's ("away": they are no longer this agent's). A turn at work runs to its end first, unless a
//                  person closed the task or gave it away: that cuts it, as it cuts the main part's (tasks/owners.ts stopRuns).
//                  A part that has rested before is done with its last words then, without another turn. One still on its
//                  first piece of work only loses its place and goes on like any other part – or ends, where a person cut it;
//   ended        – freeEnded: a part that ended holds no place, else nobody answers there. One its agent's move stopped keeps
//                  it while the agent lives on another PC, and until its hand-over is here (agents/move.ts, handover.ts);
//   stops        – stopFor: for a pause and for a stop by task or chat a part belongs to the place where it stays, not to
//                  the one it was split in. A stop there cuts its turn, the part rests, and what that turn was given counts as
//                  read: the person saw it and said stop. A pause, or all work stopped, cuts it too, but there nobody said no
//                  to that work: its lines and notes stay unread, work that goes on from a handover still does, its commands
//                  end, and the next start has all of that (toPause). Either holds as well where the turn ended by itself
//                  just before the cut reached it (stop.ts metBy). A part that goes on resting after a Stop does so on the PC
//                  its agent moves to as well, also when that turn is not over yet (restForMove).
// Owns: those rules and the kv rows 'split.left' (what its ended stays add to a part's result). Never: starts, stops or
// ends a part (runner.ts and reconcile.ts act on the answers).

import type { SplitRunEnd } from '../contracts/splits.ts';
import type { Split } from '../../shared/model/splits.ts';
import { isArriving } from '../agents/move.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { isFinished, ownerOf } from '../../shared/model/tasks.ts';
import { KvRepo } from '../store/kv.ts';
import { COMMAND_WAIT, type CommandEnd } from './commands.ts';
import { isTerminal, type SplitCore } from './core.ts';
import { NOTHING_BACK } from './ended.ts';
import { MOVED_TEXT } from './handover.ts';
import { endedItself } from './results.ts';
import { endStay, readAlong, type StayEnd } from './stay-end.ts';
import { STAY_WAIT, beginStay, dropStay, fellBack, hadRead, quietAt, retask, stayOf, stays, turnRead, type Stay, type StayNote } from './stays.ts';
import { runsBySplit } from './views.ts';

const LEFT = 'split.left';
/** One place the part has left. */
interface Left { conversationId: string; answered?: StayEnd['answered']; notes: string[] }

/** Is the place of this stay still there for it (see the header)? */
export function placeOf(core: SplitCore, stay: Stay): 'open' | 'over' | 'away' {
  const s = core.services();
  if (!s?.chats || !s.tasks) return 'open'; // not wired yet
  if (!s.chats.get(stay.conversationId)) return 'away';
  if (!stay.taskId) return 'open';
  const task = s.tasks.get(stay.taskId);
  if (!task) return 'away';
  if (isFinished(task.status)) return 'over';
  const owner = ownerOf(task);
  return stay.owner === undefined || owner === stay.owner || owner === stay.agentId ? 'open' : 'away';
}

/** A resting part has nothing to do: no line, no note, no word of a command it left running, no call back. */
export function quiet(core: SplitCore, stay: Stay): boolean {
  return quietAt(core.deps.db, stay) && !core.calledBack.has(stay.splitId) && !core.commands.hasWord(stay.splitId);
}

/** The part no longer stays. What it read, and what it was told and never read, goes to its result, for the main part; `moves`: it lives on, and so do those notes. */
export function letGo(core: SplitCore, split: Pick<Split, 'id'> & Partial<Pick<Split, 'title'>>, place: 'open' | 'over' | 'away' = 'open', moves = false): void {
  const { db } = core.deps;
  const s = core.services();
  db.tx(() => {
    if (!s?.chats) { const stay = stayOf(db, split.id); if (stay) dropStay(db, stay); return; }
    const end = endStay(s, split.id, split.title, place === 'away' ? { wake: false } : {});
    const notes = moves ? [] : end?.notes.map((note) => note.text) ?? [];
    if (!end || !(end.answered || notes.length)) return;
    const kv = new KvRepo(db);
    const left: Left = { conversationId: end.stay.conversationId, ...(end.answered ? { answered: end.answered } : {}), notes };
    kv.set(LEFT, split.id, [...(kv.get<Left[]>(LEFT, split.id) ?? []), left], core.now());
  });
}

/** Places held by parts that have ended: the app went down in between, or the agent moved away and is back without the part. A place without its part's row counts as one, else the chat is silent for ever. Never throws. */
export function freeEnded(core: SplitCore): void {
  const { db, log } = core.deps;
  try {
    for (const stay of stays(db)) {
      const split = core.repo.getSplit(stay.splitId);
      if (split && !isTerminal(split.status)) continue;
      const s = core.services();
      if ((!split || split.error === MOVED_TEXT) && (homeElsewhere(core.deps, stay.agentId) || (s && isArriving(s, stay.agentId)))) continue;
      letGo(core, split ?? { id: stay.splitId }, placeOf(core, stay));
    }
  } catch (error) {
    log.warn('the place of an ended part not freed', { error: String(error) });
  }
}

/**
 * The part stays at `at` from now on, or nowhere (SplitService.stayWith); `split`: its row as it is. A chat another part of
 * the agent holds is refused, and then the part keeps the place it has; of another to-do in the room it has, only the to-do changes. Resting or at work it stays so. Without a new
 * place the notes it has not had come back, and a part that rested is a part like any other again: it has one more turn, or
 * waits on for the command it left running.
 */
export function moveStay(core: SplitCore, split: Split, at?: { conversationId: string; taskId?: string; read?: number }): { stay?: Stay; notes: StayNote[] } {
  const { deps } = core;
  return deps.db.tx(() => {
    const held = stayOf(deps.db, split.id);
    if (!at && !held) return { notes: [] };
    const task = at?.taskId === undefined ? undefined : core.services()?.tasks?.get(at.taskId);
    const owner = task && ownerOf(task);
    if (at && held?.conversationId === at.conversationId) return { stay: at.taskId === undefined || at.taskId === held.taskId ? held : retask(deps, held, at.taskId, owner), notes: [] };
    if (split.status === 'running') hadRead(deps, split.id);
    if (held) letGo(core, split, 'open', true);
    const waits = split.status === 'queued' && split.error === COMMAND_WAIT; // its turn is over: with a place it rests there
    const { rests = waits, restedAt = waits ? core.now() : undefined, notes = [], given, called, goesOn, stopped } = held ?? {};
    if (at) {
      const stay = beginStay(deps, { ...at, splitId: split.id, agentId: split.agentId, owner }, {
        rests, notes, ...(restedAt !== undefined ? { restedAt } : {}), ...(given !== undefined ? { given } : {}), ...(called !== undefined ? { called } : {}), ...(goesOn ? { goesOn } : {}), ...(stopped !== undefined ? { stopped } : {}),
      });
      if (waits) core.repo.updateSplit(split.id, { error: STAY_WAIT });
      return { stay, notes: [] };
    }
    if (rests) core.repo.updateSplit(split.id, { error: core.commands.open(split.id) ? COMMAND_WAIT : undefined }); // that command, or a free place
    return { notes: split.status === 'running' ? notes.slice(given ?? 0) : notes };
  });
}

/** The lines its ended stays add under a part's head (results.ts), beside those of its commands. */
export function leftBy(core: SplitCore, splitId: string): CommandEnd[] {
  return (new KvRepo(core.deps.db).get<Left[]>(LEFT, splitId) ?? []).flatMap(({ conversationId, answered, notes }) => {
    const to = answered && answered.last > answered.first ? ` to #${answered.last} (${answered.count} lines)` : '';
    return [
      ...(answered ? [{ line: `It stayed in ${conversationId} and had what the person wrote there, #${answered.first}${to}: that is settled.`, tail: '' }] : []),
      ...(notes.length ? [{ line: `It ended before it read what it was told last: ${notes.join(' · ')}`, tail: '' }] : []),
    ];
  });
}

function readUp(core: SplitCore, splitId: string, read: number | undefined, then: 'rests' | 'goesOn' | 'ends'): void {
  const stay = turnRead(core.deps, splitId, read, then);
  const s = core.services();
  if (stay && s?.chats) readAlong(s, stay);
}

/** Its turn is over and it stays: what that turn read is read, and the part rests. */
export function toRest(core: SplitCore, split: Split, read?: number): void {
  core.deps.db.tx(() => {
    readUp(core, split.id, read, 'rests');
    core.repo.updateSplit(split.id, { status: 'queued', attempts: 0, error: STAY_WAIT });
  });
  if (!core.commands.open(split.id)) core.rest(split); // unloading a session ends what its engine still runs for it
}

/**
 * Its agent moves away (`why`) before a turn that a person stopped is over. The other PC hears of the move only and would
 * run that turn again, so the Stop is settled here first, as after a crash: what the turn was given at its start is read, and
 * it goes along resting. Its session stays until its lane ends (runner.ts onRunEnd). One that was to end with that turn does
 * not rest: called back, ended by itself just before, or its place gone. The move takes it along as if nobody had stopped it.
 */
export function restForMove(core: SplitCore, split: Split, why: string): void {
  if (why !== MOVED_TEXT || split.status !== 'running') return;
  const stay = stayOf(core.deps.db, split.id);
  if (stay?.stopped === undefined || stay.called !== undefined || placeOf(core, stay) !== 'open') return;
  if (endedItself(core.deps.runs, runsBySplit(core.deps.runs, [split.id]).get(split.id)?.at(-1))) return;
  core.deps.db.tx(() => {
    readUp(core, split.id, undefined, 'rests');
    core.repo.updateSplit(split.id, { attempts: 0 }); // no turn of it is to run again there (handover.ts takeSplits)
  });
}

/** Its turn came to nothing: it has all it had, and rests as before. One on its first piece of work, or on the work of a handover, has that still to do. */
function toBefore(core: SplitCore, split: Split): void {
  core.deps.db.tx(() => {
    fellBack(core.deps, split.id);
    core.repo.updateSplit(split.id, { status: 'queued', attempts: 0, error: stayOf(core.deps.db, split.id)?.rests ? STAY_WAIT : undefined });
  });
}

/** A pause, or all work stopped, cut its turn: that work goes on another time, with the same lines and notes. */
export function toPause(core: SplitCore, split: Split, why: string): void {
  toBefore(core, split);
  hush(core, split, why);
}

/** Nothing of a paused part runs on: its commands end, and its next turn hears of it. Its row waits already. */
export function hush(core: SplitCore, split: Split, why: string): void {
  core.commands.pause(split.id, why);
  core.rest(split);
}

/**
 * A turn of the part is over. 'rests': it stays, and its row waits for the next start. 'done': it is done with its last
 * words, whatever its turn's end would say, because it had rested before and its place is gone, or its last turn had nothing
 * more to say. Undefined: it ends, is retried or goes on by the rules of every part. `over`: the turn came to its end
 * (runner.ts turnOver); `paused`: why a pause or stopped work cut it.
 */
export function stayTurn(core: SplitCore, split: Split, end: SplitRunEnd, over: boolean, paused?: string): 'rests' | 'done' | undefined {
  const stay = stayOf(core.deps.db, split.id);
  if (!stay) return undefined;
  const cut = end.status === 'stopped' && end.error === undefined; // with a reason: it never ran (agents/split-turn.ts EARLY)
  const place = placeOf(core, stay);
  if (place !== 'open') {
    if (over || cut) readUp(core, split.id, end.read, 'ends');
    letGo(core, split, place);
    return stay.restedAt === undefined ? undefined : 'done';
  }
  if (end.goesOn) { readUp(core, split.id, end.read, 'goesOn'); return undefined; }
  const ended = endedItself(core.deps.runs, { id: end.runId });
  if (paused !== undefined && cut && !ended) { toPause(core, split, paused); return 'rests'; } // called back or not: its last turn is still to come then
  if (core.calledBack.has(split.id) || ended) {
    if (!over && !cut) return undefined; // its last turn failed: it is retried with all it had
    readUp(core, split.id, end.read, 'ends');
    letGo(core, split);
    return stay.restedAt !== undefined && end.error === NOTHING_BACK ? 'done' : undefined;
  }
  if (over || cut) { toRest(core, split, end.read); return 'rests'; }
  if (end.status !== 'stopped') return undefined;
  toBefore(core, split);
  return 'rests';
}

/** What a stop asks for (SplitService.stop); `later`: what is stopped goes on another time (a pause, all work stopped). */
export interface StopQuery { splitId?: string; groupId?: string; agentId?: string; conversationId?: string; taskId?: string }
export interface StopHow { quiet?: boolean; chatGone?: boolean; later?: boolean; waited?: boolean }

/** Is this stop about the place where the part stays? Undefined: it names no place. */
export function stopsAt(stay: Stay, q: StopQuery): boolean | undefined {
  if (q.taskId === undefined && q.conversationId === undefined) return undefined;
  return (q.taskId === undefined || q.taskId === stay.taskId) && (q.conversationId === undefined || q.conversationId === stay.conversationId);
}

/** What a stop means for a part that stays. 'end': as for every part; 'cut': its turn ends and it rests, or its place is gone and placeOf says how it ends; 'spare': the stop is about another place. */
export function stopFor(stay: Stay | undefined, q: StopQuery, how: StopHow): 'end' | 'cut' | 'spare' {
  if (!stay || q.splitId) return 'end';
  if (how.waited || how.chatGone) return 'spare'; // its own chat gone: placeOf says so
  const here = stopsAt(stay, q);
  if (here === undefined) return how.later ? 'cut' : 'end';
  return here ? 'cut' : 'spare';
}
