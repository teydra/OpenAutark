// A part that stays with a chat or a task's room (25.12.2026, the person: one part gets a task, works there "for, like, ten
// days" and answers there, while the main part makes and removes others). While it stays it is the one of its agent who
// lives in that chat: when its turn is over it rests – this row, no process, no timer, no place among the parts at work –
// and what comes there starts it again in its own session.
//   one holder  – the row's key is agent + chat, so a chat has at most one part, and a part has at most one place;
//   the mailbox – is the chat itself. `seen` is the part's own bookmark there, because the agent's read mark belongs to its
//                 main part too. It moves only when a turn of the part ended well, so a failed one gets the same lines again;
//   the doorbell – is the wake (chat/delivery-route.ts and quiet-pickup.ts decide whom a line is for: in a group not every
//                 line is this agent's, and a quiet one comes later). `rung` keeps how far one rang, so a restart loses none;
//   notes       – what it was told while it rested, kept until a turn that was given them ended well;
//   `from`      – the one lower limit: the person's lines after it are the holder's (heldFrom), not the main part's.
// Owns: the kv rows 'split.stay' and the questions about them. Never: a split's row, a turn or a wake (runner.ts and the
// dispatcher act on the answers), and not the end of a stay (stay-end.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SPLIT_TERMINAL, type Split } from '../../shared/model/splits.ts';
import { KvRepo } from '../store/kv.ts';
import { COMMAND_WAIT } from './commands.ts';

/** Why a part that stays has not ended: the `error` of its queued row. Whether it rests says its stay, never this text. */
export const STAY_WAIT = 'It stays with its task and rests until something new comes there.';
const NS = 'split.stay';

export interface StayNote { text: string; at: number }
export interface Stay {
  splitId: string;
  agentId: string;
  conversationId: string;
  /** The task it stays with: the one whose room the chat is, or a to-do of that quest, which has no room of its own (tasks/thread.ts roomOf). Its limit, its pause and its end hold for the part. */
  taskId?: string;
  /** When it began. */
  since: number;
  /** The line where `seen` began: later ones are the holder's. */
  from: number;
  /** The last line a turn of the part that ended well has read. */
  seen: number;
  /** Ids of lines after `seen` that are read all the same: on the PC the agent came from they stood before an unread one (stay-move.ts). */
  came?: string[];
  /** The last line there when a wake for this agent came. */
  rung: number;
  /** Between a turn that ended well and the next start: a part that has not started, or whose turn failed, does not rest. */
  rests: boolean;
  /** Its last turn ended with a compaction and its work goes on from there: also when the next turn is cut, it does not rest. */
  goesOn?: true;
  /** When it last came to rest; its turns since then are counted (GOES_ON), not those of its whole life. */
  restedAt?: number;
  notes: StayNote[];
  /** How many of the notes the turn that runs was given. */
  given?: number;
  /** `rung` as that turn started: it has read that far at least, also when a stop or a crash kept it from saying how far. */
  had?: number;
  /** Why a person stopped the turn that runs, until that turn's end is here: after a restart in between it does not run again either. */
  stopped?: string;
  /** Its origin called it back (agents.split_tell {end}), and whether with "wake": it has one last turn, also after a restart. */
  called?: boolean;
  /** Whose task it was as the stay began: with a task given to somebody else since then, its place is gone (stay-life.ts). */
  owner?: string;
}

/** What a part takes along to its next place: whether it rests or goes on, the notes it has not had, a call back, a person's Stop. */
export type Carried = Pick<Stay, 'rests' | 'goesOn' | 'restedAt' | 'notes' | 'given' | 'called' | 'stopped'>;

type Store = { db: Db } & Pick<RuntimeServices, 'clock'>;

const keyOf = (stay: Pick<Stay, 'agentId' | 'conversationId'>) => `${stay.agentId} ${stay.conversationId}`;
const save = (s: Store, stay: Stay): Stay => { new KvRepo(s.db).set(NS, keyOf(stay), stay, s.clock.now()); return stay; };
const lastSeq = (db: Db, conversationId: string): number =>
  Number(db.get<{ seq: number | null }>('SELECT max(seq) AS seq FROM messages WHERE conversation_id = ?', [conversationId])?.seq ?? 0);

// ---------------------------------------------------------------- who stays where
/** The stay in this chat of this agent, whichever part holds it. */
export const stayIn = (db: Db, agentId: string, conversationId: string): Stay | undefined => new KvRepo(db).get<Stay>(NS, keyOf({ agentId, conversationId }));

/** All stays (of one agent). */
export const stays = (db: Db, agentId?: string): Stay[] => new KvRepo(db).list<Stay>(NS, agentId === undefined ? '' : `${agentId} `).map((row) => row.value);

/** Where this part stays; undefined for a part without a place of its own. */
export const stayOf = (db: Db, splitId: string): Stay | undefined => stays(db).find((stay) => stay.splitId === splitId);

/**
 * Chat → the line after which a person's lines there are the holder's. Every way a line reaches a turn of the main part
 * leaves these out; `but`: the part whose own turn asks, for which its own chat is not held.
 */
export function heldFrom(db: Db, agentId: string, but?: string): Map<string, number> {
  return new Map(stays(db, agentId).filter((stay) => stay.splitId !== but).map((stay) => [stay.conversationId, stay.from]));
}

// ---------------------------------------------------------------- does it start, does it rest
/** A line meant for this agent that the part has not read: somebody else's, whole, no status line. */
export function due(db: Db, stay: Pick<Stay, 'agentId' | 'conversationId' | 'seen' | 'rung' | 'came'>): boolean {
  if (stay.rung <= stay.seen) return false;
  return Boolean(db.get(
    `SELECT 1 FROM messages WHERE conversation_id = ? AND seq > ? AND seq <= ? AND author_id <> ? AND kind <> 'status' AND state <> 'streaming'
       AND id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [stay.conversationId, stay.seen, stay.rung, stay.agentId, JSON.stringify(stay.came ?? [])]));
}

/**
 * A queued part whose turn is over and that waits for something, not for a free place. Of a staying part its stay says so:
 * a note to it or a start that fell back rewrites the row's `error`.
 */
export function resting(db: Db, split: Pick<Split, 'id' | 'status' | 'error'>): boolean {
  if (split.status !== 'queued') return false;
  return stayOf(db, split.id)?.rests ?? split.error === COMMAND_WAIT;
}

/** Does its origin still wait for this part? For one that stays only until its first rest: from then on it works for its place. */
export const awaited = (db: Db, split: Pick<Split, 'id' | 'status'>): boolean =>
  !SPLIT_TERMINAL.includes(split.status) && stayOf(db, split.id)?.restedAt === undefined;

/** Nothing for a resting part to do here: no line and no note. Whether a command of it has word, commands.ts knows. */
export const quietAt = (db: Db, stay: Stay): boolean => stay.rests && !stay.notes.length && !due(db, stay);

// ---------------------------------------------------------------- its life
/**
 * The part stays with this chat from now on. `read`: how far the turn that says so has the chat, else the agent's read mark
 * counts – what came after that is the part's to answer. Said again of the same place it changes nothing. A part that
 * stays elsewhere lets go of that first (stay-life.ts moveStay, `carried`): two places are refused here, as is a chat
 * another part holds.
 */
export function beginStay(s: Store, input: { splitId: string; agentId: string; conversationId: string; taskId?: string; owner?: string; read?: number }, carried?: Carried): Stay {
  return s.db.tx(() => {
    const { splitId, agentId, conversationId, taskId, owner } = input;
    const held = stayIn(s.db, agentId, conversationId);
    if (held?.splitId === splitId) return held;
    if (held) throw new WorkforceError('conflict', 'Another part of me stays there already.', { details: { splitId: held.splitId, conversationId } });
    const other = stayOf(s.db, splitId);
    if (other) throw new WorkforceError('conflict', 'This part stays in another place.', { details: { splitId, conversationId: other.conversationId } });
    const mark = s.db.get<{ seq: number }>('SELECT read_seq AS seq FROM members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL', [conversationId, agentId])?.seq;
    const last = lastSeq(s.db, conversationId);
    const from = Math.min(input.read ?? Number(mark ?? last), last); // not a member yet: no line there was for this agent
    return save(s, { splitId, agentId, conversationId, ...(taskId ? { taskId } : {}), ...(owner ? { owner } : {}), since: s.clock.now(), from, seen: from, rung: from, ...(carried ?? { rests: false, notes: [] }) });
  });
}

/** The same chat, another task of its room: a quest and its to-dos share the one. What it has read and still has to do stays as it is. */
export const retask = (s: Store, { owner: _, ...stay }: Stay, taskId: string, owner?: string): Stay => save(s, { ...stay, taskId, ...(owner ? { owner } : {}) });

/** A wake about lines in this chat came for the agent: it is the holder's. The stay as it is now; undefined when nobody stays there. */
export function ring(s: Store, agentId: string, conversationId: string): Stay | undefined {
  return s.db.tx(() => {
    const stay = stayIn(s.db, agentId, conversationId);
    if (!stay) return undefined;
    const rung = Math.max(stay.rung, lastSeq(s.db, conversationId));
    return rung === stay.rung ? stay : save(s, { ...stay, rung });
  });
}

/** Told while it rests; its next turn has it. False when the part stays nowhere. */
export function noteStay(s: Store, splitId: string, text: string): boolean {
  return s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (stay) save(s, { ...stay, notes: [...stay.notes, { text, at: s.clock.now() }] });
    return stay !== undefined;
  });
}

/** Its origin called it back: kept with the stay, because a part that rests may be started only after a restart. */
export function callStay(s: Store, splitId: string, wake: boolean): void {
  s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (stay) save(s, { ...stay, called: wake });
  });
}

/**
 * A person stopped the turn that runs. What it had read stays as startStay kept it: in a turn that began before the part
 * came to this place that is nothing, so a line or note from here is still to come.
 */
export function stopStay(s: Store, splitId: string, why: string): void {
  s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (stay) save(s, { ...stay, stopped: why });
  });
}

/**
 * A turn of the part starts: the notes it is given. After a turn that failed they are the same ones again. A Stop still
 * standing here was about an earlier turn (a release that does not know it leaves it in its place) and says nothing about this one.
 */
export function startStay(s: Store, splitId: string): StayNote[] {
  return s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (!stay) return [];
    const { stopped: _stopped, ...rest } = stay;
    save(s, { ...rest, rests: false, given: stay.notes.length, had: stay.rung });
    return stay.notes;
  });
}

/**
 * A turn of the part ended well or a person stopped it, having read its chat up to `reached` (at least up to `had`). `then`:
 * it rests, it goes on at once (after compacting), or it ends. For a turn that failed this is not called: its lines and
 * notes stay unread.
 */
export function turnRead(s: Store, splitId: string, reached: number | undefined, then: 'rests' | 'goesOn' | 'ends'): Stay | undefined {
  return s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (!stay) return undefined;
    const { given = 0, had = 0, came: before = [], goesOn: _goesOn, stopped: _stopped, ...rest } = stay;
    const rests = then === 'rests';
    const seen = Math.max(stay.seen, Math.min(reached ?? had, lastSeq(s.db, stay.conversationId)));
    const came = !before.length ? [] : s.db.all<{ id: string }>(
      'SELECT id FROM messages WHERE conversation_id = ? AND seq > ? AND id IN (SELECT value FROM json_each(?))', [stay.conversationId, seen, JSON.stringify(before)]).map((line) => line.id);
    return save(s, {
      ...rest, seen, ...(came.length ? { came } : {}), notes: stay.notes.slice(given), rests, ...(rests ? { restedAt: s.clock.now() } : {}), ...(then === 'goesOn' ? { goesOn: true } : {}),
    });
  });
}

/** The part leaves its place while a turn of it works: what that turn was given there is its to answer, so it is read. */
export function hadRead(s: Store, splitId: string): void {
  s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (stay?.had !== undefined) save(s, { ...stay, seen: Math.max(stay.seen, Math.min(stay.had, lastSeq(s.db, stay.conversationId))) });
  });
}

/** Its turn came to nothing (its agent was paused, say): it rests as before, with all it had. One whose first turn is still to come, or whose work goes on from its handover, does not rest. */
export function fellBack(s: Store, splitId: string): void {
  s.db.tx(() => {
    const stay = stayOf(s.db, splitId);
    if (!stay) return;
    const { given: _given, had: _had, stopped: _stopped, ...rest } = stay;
    save(s, { ...rest, rests: stay.restedAt !== undefined && !stay.goesOn });
  });
}

/** The place a part had on the PC its agent came from (stay-move.ts): it wins over an older one of this part or in this chat. */
export function keepStay(s: Store, stay: Stay): void {
  const old = stayOf(s.db, stay.splitId);
  if (old) dropStay(s.db, old);
  save(s, stay);
}

/** Removes the row and nothing else (stay-end.ts, handover.ts). */
export const dropStay = (db: Db, stay: Stay): boolean => new KvRepo(db).delete(NS, keyOf(stay));
