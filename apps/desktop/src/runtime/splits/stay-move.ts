// The place of a part that stays (stays.ts) goes along when its agent moves to another PC. handover.ts carries it beside the
// part's own rows and writes both in one transaction; this file says what of it travels and where it stands on the new PC.
// A place is told in numbers of lines (`from`, `seen`, `rung`), and a number means nothing on another PC: each PC counts the
// lines of a chat as they come to it, so two that wrote while the link was down have them in another order. So the lines
// themselves travel, by their ids, each as what it was there:
//   main – up to `from`: the main part's; `owed` – those of them it has not read yet;
//   read – the part has read them; open – they rang for it and it has not. What only the turn that the move cut was given is open.
// Here the chat is walked once in this PC's order, and the numbers fall out of it. A line the other PC did not know stands for
// itself: unread. Where one stands before a line that was read there, no bookmark can say both; the read one is kept by name
// (`came`), so it is answered once.
// Each PC removes a chat's old messages by itself (chat/old-lines.ts), so the other PC cannot name what went there and still stands
// here: `gone` says up to which time that is, and only what it names as unread from before then is unread here.
// Not a cursor's one id: with "read up to X" the lines that stand before X only here would be lost, those after X only here
// answered twice.
// A read line older than the newest LINES of them is not named. So one that stands here before all the named ones counts as read,
// unless it is open; whether anybody had read it, the lines unread there say (`whoseUnread`).
// Owns: what of a place travels and its numbers here. Never: which parts travel or go on (handover.ts), nor when.

import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { OLD_GONE } from '../chat/lifecycle.ts';
import { KvRepo } from '../store/kv.ts';
import { keepStay, type Stay } from './stays.ts';

/** At most this many lines of each kind travel, the newest; what is older than all of them counts as they do. */
export const LINES = 500;
/** At most this many notes, each at most this long. */
const NOTES = 100;
const NOTE_CHARS = 20_000;

type Place = Pick<Stay, 'splitId' | 'conversationId' | 'taskId' | 'since' | 'rests' | 'goesOn' | 'restedAt' | 'notes' | 'called' | 'owner'>;
export interface StayWire extends Place { main: string[]; owed: string[]; read: string[]; open: string[]; gone?: number }

/** The agent's read mark in this chat here; undefined while it is no member. */
const markOf = (db: Db, agentId: string, conversationId: string): number | undefined =>
  db.get<{ seq: number }>('SELECT read_seq AS seq FROM members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL', [conversationId, agentId])?.seq;

/** This place as it leaves with its agent. */
export function placeOut(db: Db, stay: Stay): StayWire {
  const { splitId, agentId, conversationId, taskId, since, from, seen, rung, rests, goesOn, restedAt, notes, called, owner, came = [] } = stay;
  const lines = (after: number, upTo: number, but: string[] = []) => db.all<{ id: string }>(
    `SELECT id FROM messages WHERE conversation_id = ? AND author_id <> ? AND kind <> 'status' AND state <> 'streaming' AND seq > ? AND seq <= ?
     AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT ?`, [conversationId, agentId, after, upTo, JSON.stringify(but), LINES]).map((line) => line.id);
  const ref = db.get<{ chat_ref: string }>('SELECT chat_ref FROM conversations WHERE id = ?', [conversationId])?.chat_ref;
  const gone = ref ? new KvRepo(db).get<number>(OLD_GONE, ref) : undefined;
  return {
    splitId, conversationId, since, rests, notes: notes.slice(-NOTES),
    ...(taskId ? { taskId } : {}), ...(owner ? { owner } : {}), ...(goesOn ? { goesOn } : {}), ...(restedAt !== undefined ? { restedAt } : {}), ...(called !== undefined ? { called } : {}),
    main: lines(0, from), owed: lines(Math.min(markOf(db, agentId, conversationId) ?? from, from), from),
    // `came` has the newest last. A full list ends with one from before `seen`: only what stands before that one was read too.
    // What of `came` has no room comes again there: an unread line may stand before it.
    read: [...came.toReversed().slice(0, LINES - 1), ...lines(from, seen)].slice(0, LINES), open: lines(seen, rung, came),
    ...(gone !== undefined ? { gone } : {}),
  };
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText).slice(0, LINES) : []);

/** The places in a hand-over answer, by their part, each field checked: one without what a place needs is left out. Undefined: the other PC sends none (an older release). */
export function placesIn(wire: unknown): Map<string, StayWire> | undefined {
  if (!Array.isArray(wire)) return undefined;
  const found = new Map<string, StayWire>();
  for (const row of wire as Array<Partial<Record<keyof StayWire, unknown>> | null>) {
    if (!row || !isText(row.splitId) || !isText(row.conversationId) || !isTime(row.since) || typeof row.rests !== 'boolean') continue;
    const notes = (Array.isArray(row.notes) ? row.notes as Array<Partial<Stay['notes'][number]> | null> : [])
      .flatMap((note) => (note && isText(note.text) && isTime(note.at) ? [{ text: note.text.slice(0, NOTE_CHARS), at: note.at }] : [])).slice(-NOTES);
    found.set(row.splitId, {
      splitId: row.splitId, conversationId: row.conversationId, since: row.since, rests: row.rests, notes,
      ...(isText(row.taskId) ? { taskId: row.taskId } : {}), ...(isText(row.owner) ? { owner: row.owner } : {}),
      ...(row.goesOn === true ? { goesOn: true as const } : {}),
      ...(isTime(row.restedAt) ? { restedAt: row.restedAt } : {}), ...(typeof row.called === 'boolean' ? { called: row.called } : {}),
      main: ids(row.main), owed: ids(row.owed), read: ids(row.read), open: ids(row.open), ...(isTime(row.gone) ? { gone: row.gone } : {}),
    });
  }
  return found;
}

/** The number here from which on a list of the wire says of every line what it was; 0 when it holds them all. */
const firstOf = (db: Db, conversationId: string, list: string[]): number => (list.length < LINES ? 0 : Number(db.get<{ seq: number | null }>(
  'SELECT min(seq) AS seq FROM messages WHERE conversation_id = ? AND id IN (SELECT value FROM json_each(?))', [conversationId, JSON.stringify(list)])?.seq ?? 0));

/**
 * Whose a line is here that the main part has not read, by the same rules as placeHere: `owed` – the main part's, its mark waits
 * for it; `part` – the part's; `read` – the part has read it; `passed` – this place counts it as answered. The other PC was only
 * guessing what had been read there (move-reads.ts `unsure`), or the line stands here before all it had room to name: nobody
 * gets it unless a note says so. `unread`: the lines the main part had not read there, in the order of that PC. When not all
 * read ones are named, those between the last owed one and the last one named as read had been read too: that one is from before
 * `seen` (placeOut). Before one kept by name an unread line can stand. With that last one not among `unread`, nothing is known.
 */
export function whoseUnread(db: Db, { conversationId, main, owed, read, open, gone = 0 }: StayWire, unread: string[]): (line: { id: string; seq: number; createdAt: number }) => 'owed' | 'part' | 'read' | 'passed' {
  const [mains, owes, reads, opens] = [main, owed, read, open].map((list) => new Set(list)) as [Set<string>, Set<string>, Set<string>, Set<string>];
  const [mainsFrom, readsFrom] = [firstOf(db, conversationId, main), firstOf(db, conversationId, read)];
  const older = new Set(read.length < LINES ? [] : unread.slice(unread.findLastIndex((id) => owes.has(id)) + 1, Math.max(0, unread.indexOf(read[LINES - 1]!))));
  return ({ id, seq, createdAt }) => (owes.has(id) ? 'owed' : mains.has(id) ? 'passed' : reads.has(id) ? 'read' : seq < mainsFrom ? 'passed'
    : opens.has(id) ? 'part' : older.has(id) ? 'read' : createdAt < gone || seq < readsFrom ? 'passed' : 'part');
}

/**
 * The place as it stands here; it wins over an older one of this part or in this chat. `late`: the agent has worked here
 * since it came (its hand-over was owed), so what its main part has read here meanwhile is answered too.
 */
export function placeHere(s: RuntimeServices, agentId: string, wire: StayWire, late: boolean): void {
  const { main, owed, read, open, gone = 0, ...place } = wire;
  const { conversationId } = wire;
  const mark = markOf(s.db, agentId, conversationId);
  const here = late ? mark ?? 0 : 0;
  const [mains, owes, reads, opens] = [main, owed, read, open].map((list) => new Set(list)) as [Set<string>, Set<string>, Set<string>, Set<string>];
  const [mainsFrom, readsFrom] = [firstOf(s.db, conversationId, main), firstOf(s.db, conversationId, read)];
  let from = Math.max(0, mainsFrom - 1);
  let seen = from;
  let rung = 0;
  let unread = 0; // the first line the main part still owes
  let step: 'main' | 'read' | 'open' = 'main';
  const came: string[] = [];
  for (const line of s.db.all<{ id: string; seq: number; at: number; own: number; streams: number }>(
    `SELECT id, seq, created_at AS at, (author_id = ? OR kind = 'status') AS own, state = 'streaming' AS streams FROM messages WHERE conversation_id = ? AND seq > ? ORDER BY seq`,
    [agentId, conversationId, from])) {
    const { id, seq } = line;
    const owe = owes.has(id) && seq > here;
    const answered = !line.streams && !owe && (mains.has(id) || seq <= here || (line.at < gone && !opens.has(id)));
    const had = answered || (!line.streams && !owe && (reads.has(id) || (seq < readsFrom && !opens.has(id))));
    if (step === 'main' && (line.own || answered || owe)) { from = seen = seq; if (owe) unread ||= seq; continue; }
    if (step !== 'open' && (line.own || had)) { step = 'read'; seen = seq; continue; }
    step = 'open';
    if (line.own) continue;
    if (had) came.push(id);
    else if (owe || opens.has(id)) rung = seq;
  }
  keepStay(s, { ...place, agentId, from, seen, rung: Math.max(seen, rung), ...(came.length ? { came } : {}) });
  // Its read mark came just before (agents/move-reads.ts), but not from an older release, nor late; left behind `from`, the
  // main part would have a turn beside the part's for lines answered long ago.
  if (mark !== undefined) s.chats.markRead(conversationId, agentId, unread ? unread - 1 : from);
}
