// What an agent has read goes along when it moves to another PC (move.ts). Its read mark (members.read_seq) is a number, and a
// number means nothing on another PC: each PC counts the lines of a chat as they come to it. The mark itself never travelled, so
// on a PC that joined while a line was unread that line counted as read (the first sync is history, devices/sync/tables.ts), and
// lines read on the old PC after the join counted as new. So the lines travel by their ids: per chat those of others it had not
// read, and the newest it had. The mark here falls out of them in this PC's order: just before the first line that was unread
// there or that the other PC did not know. If a read line stands later here, the mark must go on past it: the agent must
// not act on a request twice. The unread lines it leaves behind come as a note instead.
// - The newest read lines are the newest by their time, and `since` is the time of the newest one left out. So a line that is not
//   named and not newer than `since` had been read, wherever it stands here: a line written on one PC while it was offline, or an
//   old one changed later, stands hundreds of lines apart on the two. The price: a line only this PC has counts as read when it
//   is that old.
// - In time (the agent still arrives, no turn of it ran here): the mark is set exactly, also back.
// - Late (the hand-over was owed, and it has worked here since): the mark only goes forward. What stood before it as the agent
//   came (`marksHere`, kept until the hand-over is in) was never given here, and neither was a line whose arrival by first
//   sync advanced the mark automatically. Of those lines the ones that were unread there
//   come as a note: with a wake when one of them is meant for the agent, else in its next turn. In a chat with a part that stays
//   its place moves the mark (splits/stay-move.ts). The note names what that place gives to nobody: what it counts as answered
//   and this PC has not read, and what is unread there but stands behind the mark here.
// - In time too, that part is given its unread lines by its place. A note would have the main part answer them as well, so it
//   names only the main part's, and the mark waits before the first that is the part's. An unread line that the place counts as
//   answered always goes into the note: nobody else is given it.
// - All lines for the next turn go into one note, because only the newest few notes are kept (turn-finish.ts). It names every
//   chat, with the place to read on from where its lines do not fit.
// - A PC that never got the hand-over it was owed (the PC before it is off, or gone for good) knows only what the agent read
//   since it came: its marks for older lines are the guess this file is about. So it names no older guess as read OR unread and says up to
//   when it is `unsure`; for unnamed lines up to then the mark of the PC that hears it decides. A PC can still name what
//   it knew it had read when it left. When it hears an unsure answer and still has lines pending from that departure,
//   it can name them too. Neither these older reads nor reads during a partition can rely on `since`: they
//   travel by id, in pages if needed.
// An answer without the field (an older release) changes nothing, and leaves this PC unsure. Each PC removes old messages by itself (chat/old-lines.ts):
// `gone` says up to which time the other PC cannot name what still stands here; that was over there.
// Owns: which read lines travel, and the agent's marks here after a move. Never: when a hand-over comes, wakes that travel by themselves.

import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Message } from '../../shared/model/chat.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import '../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)
import { ConversationRepo } from '../chat/conversation-repo.ts';
import { OLD_GONE } from '../chat/lifecycle.ts';
import { isPauseLine } from '../chat/line-pause.ts';
import { MARKS_NS, clearFirstRanges, firstRanges, trimFirstRanges } from '../devices/sync/first-reads.ts';
import { membership, visibleFrom } from '../people/access.ts';
import { KvRepo } from '../store/kv.ts';
import { stayIn } from '../splits/stays.ts';
import { whoseUnread, type StayWire } from '../splits/stay-move.ts';
import { nameOf } from '../tasks/names.ts';
import { saveRepairNotes } from './turn-finish.ts';

/** Per chat: this many unread lines per page (oldest first), and this many read ones (the newest). */
const UNREAD = 500;
const READ = 100;
/** Over all chats of one answer; those with something unread go first, then the newest. Without room a chat still names FEW of its unread lines. */
const TOTAL = 20_000;
const FEW = 20;
/** What a note shows of the lines the mark has passed: per chat, of one line, and in all (move.ts cuts a note that travels on at 4,000). */
const SHOWN = 10;
const SHOWN_CHARS = 400;
const NOTE_CHARS = 3_400;
/** Kept free in a note for each chat, to say where to read on; of more chats than NAMED it says only how many. */
const PLACE_CHARS = 40;
const NAMED = 60;

export interface ReadsWire { id: string; read: string[]; unread: string[]; since?: number; gone?: number; unsure?: number; more?: true; moreRead?: true }
export interface ReadsPage { id: string; after?: string; newer?: number }
type Extra = Pick<ReadsWire, 'read' | 'unread'>;

interface Mark { id: string; seq: number; last: number }
/** On departure: both ends of the unread interval. Older snapshots knew only the read prefix. */
type Left = Record<string, number | { seq: number; last: number }>;
/** On arrival: marks and ends by chat. Only older releases guessed first-sync advances by time (`first`).
 * `returned`: chats reconciled with an unsure peer, not those still waiting for its answer. */
interface Came { at: number; first?: boolean; seqs: Record<string, number>; ends?: Record<string, number>; returned?: string[] }
/** Lines of one chat the mark has passed; `target`: the newest one certainly meant for the agent. */
interface Unseen { id: string; lines: Message[]; target?: Message }

/** The agent's marks on this PC, the chat with the newest line first. */
const marksOf = (db: Db, agentId: string): Mark[] => db.all<Mark>(
  `SELECT m.conversation_id AS id, m.read_seq AS seq, c.last_seq AS last FROM members m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.member_id = ? AND m.left_at IS NULL ORDER BY c.last_message_at DESC`, [agentId]);

/** A PC can get the agent back without learning anything about its earlier stay. Keep the last certain
 * marks locally, never the guessed mark of a PC still owed an answer. First sync can advance a mark while
 * the agent is elsewhere, so taking the snapshot on the way back instead would not be safe. */
export function leavingMarks(s: RuntimeServices, agentId: string): void {
  const kv = new KvRepo(s.db);
  if (kv.has(MARKS_NS, agentId)) return;
  const known: Left = Object.fromEntries(marksOf(s.db, agentId).map(({ id, seq, last }) => [id, { seq: Number(seq), last: Number(last) }]));
  kv.set(MARKS_NS, `left:${agentId}`, known, s.clock.now());
}

/** Keeps where the agent's marks stand as it comes here from `from`: a hand-over that comes late is read against them. */
export function marksHere(s: RuntimeServices, agentId: string, _from: string): void {
  const kv = new KvRepo(s.db);
  const marks = marksOf(s.db, agentId);
  const came: Came = {
    at: s.clock.now(),
    seqs: Object.fromEntries(marks.map(({ id, seq }) => [id, Number(seq)])),
    ends: Object.fromEntries(marks.map(({ id, last }) => [id, Number(last)])),
  };
  clearFirstRanges(s.db, agentId);
  kv.set(MARKS_NS, agentId, came, came.at);
}

export function dropMarks(db: Db, agentId: string): void {
  new KvRepo(db).delete(MARKS_NS, agentId);
  clearFirstRanges(db, agentId);
}

/** Before the first-sync flag, the row itself was just the marks. Its write time is the arrival time. */
function cameHere(kv: KvRepo, agentId: string): Came | undefined {
  const row = kv.list<Came | Record<string, number>>(MARKS_NS, agentId).find(({ key }) => key === agentId);
  if (!row?.value) return undefined;
  return typeof row.value.seqs === 'object' ? row.value as Came : { at: row.updatedAt, first: true, seqs: row.value as Record<string, number> };
}

export const arrivedAt = (db: Db, agentId: string): number | undefined => cameHere(new KvRepo(db), agentId)?.at;

/** What the agent has read here and what not, for the PC it went to; `person`: that PC is this employee's and holds only what the person may read.
 * A continuation names the last id already sent, never this PC's seq. It goes through the very same membership and history checks. */
export function readsOut(s: RuntimeServices, agentId: string, person?: string, total = TOTAL, page?: unknown): ReadsWire[] {
  const cursor = page as ReadsPage | undefined;
  if (page !== undefined && (!cursor || !isId(cursor.id) || (cursor.newer === undefined
    ? !isId(cursor.after) : !isTime(cursor.newer) || (cursor.after !== undefined && !isId(cursor.after))))) return [];
  const kv = new KvRepo(s.db);
  const convs = new ConversationRepo(s.db);
  const came = cameHere(kv, agentId); // still kept: no hand-over told this PC what the agent had read before
  const known = came && kv.get<Left>(MARKS_NS, `left:${agentId}`);
  const returned = new Set(came?.returned);
  /** From when that PC has the lines of this chat; undefined: it does not have the chat. */
  const heldFrom = (id: string): number | undefined => {
    if (person === undefined) return 0;
    const [chat, member] = [convs.get(id), membership(s.db, person, id)];
    return chat && member && visibleFrom(chat, member.joinedAt);
  };
  const all = marksOf(s.db, agentId).flatMap(({ id, seq }) => {
    if (cursor && cursor.id !== id) return [];
    const held = heldFrom(id);
    if (held === undefined) return [];
    const lines = (where: string, params: Array<number | string>) => s.db.all<{ id: string; at: number }>(
      `SELECT id, created_at AS at FROM messages
        WHERE conversation_id = ? AND author_id <> ? AND created_at >= ? AND kind <> 'status' AND state <> 'streaming' AND ${where} LIMIT ?`,
      [id, agentId, held, ...params]);
    // When unsure, vouch only for a prefix known on departure and what it got since returning.
    const left = known?.[id];
    const prefix = typeof left === 'number' ? left : left?.seq ?? 0;
    const ranges = came ? firstRanges(s.db, agentId, id) : [];
    const automatic = ranges.length ? "AND NOT EXISTS (SELECT 1 FROM json_each(?) r WHERE messages.seq BETWEEN json_extract(r.value, '$[0]') AND json_extract(r.value, '$[1]'))" : '';
    const certain = [prefix, came?.seqs[id] ?? 0, came?.first ? came.at : -1, ...(ranges.length ? [JSON.stringify(ranges)] : [])];
    // A stale mark can be too low: do not call lines from before arrival unread, even if they synced later.
    // But after reconciling with an unsure peer, preserve the part of our own last certain backlog still
    // above the mark. Otherwise its stale HIGH mark swallows that backlog on an immediate move back.
    const pending = returned.has(id) && typeof left === 'object' ? left.last : 0;
    const start = [came?.ends?.[id] ?? 0, came?.at ?? -1];
    const seek = 'FROM messages WHERE id = ? AND conversation_id = ? AND created_at >= ?';
    const args = cursor?.after ? [cursor.after, id, held] : [];
    const after = cursor?.after ? `AND seq > (SELECT seq ${seek})` : '';
    const unread = cursor?.newer !== undefined ? [] : lines(
      `seq > ? AND ((seq > ? AND seq <= ?) OR (seq > ? AND created_at > ?)) ${after} ORDER BY seq`,
      [seq, prefix, pending, ...start, ...args, UNREAD + 1]);
    // The first answer may have had no room for even one read id. Otherwise keep its order, including ties.
    const older = cursor?.after ? `AND (created_at, seq) < (SELECT created_at, seq ${seek})` : '';
    const read = cursor && cursor.newer === undefined ? [] : lines(
      `seq <= ? AND (seq <= ? OR (seq > ? AND created_at > ? ${automatic})) AND created_at > ? ${older} ORDER BY created_at DESC, seq DESC`,
      [seq, ...certain, cursor?.newer ?? -1, ...args, READ + 1]);
    // A first sync can carry a request answered on the departing PC after this one
    // started waiting. We cannot vouch for it either way. On a move back the other
    // PC's mark must still decide, even if the request has a later timestamp.
    const automaticAt = ranges.length ? s.db.get<{ at: number | null }>(
      `SELECT max(created_at) AS at FROM messages WHERE conversation_id = ? AND created_at >= ?
        AND EXISTS (SELECT 1 FROM json_each(?) r WHERE messages.seq BETWEEN json_extract(r.value, '$[0]') AND json_extract(r.value, '$[1]'))`,
      [id, held, JSON.stringify(ranges)])?.at : undefined;
    const unsure = came && Math.max(came.at, Number(automaticAt ?? 0));
    return [{ id, unread, read, unsure }];
  }).filter((chat) => came || chat.unread.length || chat.read.length);
  let room = total;
  return [...all.filter((chat) => chat.unread.length), ...all.filter((chat) => !chat.unread.length)].map((chat): ReadsWire => {
    const unread = chat.unread.slice(0, Math.min(UNREAD, Math.max(room, FEW)));
    room = Math.max(0, room - unread.length);
    const read = chat.read.slice(0, Math.min(room, READ));
    room -= read.length;
    const ref = convs.get(chat.id)?.chatRef;
    const [since, gone] = [chat.read[read.length]?.at, ref ? kv.get<number>(OLD_GONE, ref) : undefined];
    return {
      id: chat.id, unread: unread.map((line) => line.id), read: read.map((line) => line.id),
      ...(unread.length < chat.unread.length ? { more: true } : {}),
      ...(since !== undefined ? { since: Number(since), moreRead: true } : {}), ...(gone !== undefined ? { gone } : {}), ...(chat.unsure !== undefined ? { unsure: chat.unsure } : {}),
    };
  });
}

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
const ids = (value: unknown, most: number): value is string[] => Array.isArray(value) && value.length <= most && value.every(isId);
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Only a complete, well-formed list (including []) can end uncertainty. A malformed list is not an empty one. */
function readsIn(wire: unknown): ReadsWire[] | undefined {
  if (!Array.isArray(wire) || wire.length > TOTAL) return undefined;
  const seen = new Set<string>();
  for (const row of wire as Array<Partial<ReadsWire> | null>) {
    if (!isId(row?.id) || seen.has(row.id) || !ids(row.read, READ) || !ids(row.unread, UNREAD)
      || new Set([...row.read, ...row.unread]).size !== row.read.length + row.unread.length
      || [row.since, row.gone, row.unsure].some((time) => time !== undefined && !isTime(time))
      || (row.more !== undefined && (row.more !== true || !row.unread.length))
      || (row.moreRead !== undefined && (row.moreRead !== true || row.since === undefined))) return undefined;
    seen.add(row.id);
  }
  return wire as ReadsWire[];
}

/** A late answer cannot use a time to cover lines since arrival: the new PC may have its own lines then.
 * An unsure answer cannot use a time for old reads either: the receiving mark might still be too low. */
const needsIds = (chat: ReadsWire, arrival?: number) => chat.unsure !== undefined ? -1 : arrival ?? Infinity;
const moreReads = (row: ReadsWire, newer: number) => row.moreRead && row.since! > newer;

/** Finish both lists before applying either. The caller bounds the exchange in time. Old peers without
 * moreRead need no new calls. A missing page or repeated id leaves the hand-over owed. */
export async function readPages(wire: unknown, ask: (page: ReadsPage) => Promise<unknown>, arrival?: number): Promise<Map<string, Extra> | undefined> {
  const pages = new Map<string, Extra>();
  for (const chat of readsIn(wire) ?? []) {
    const newer = needsIds(chat, arrival);
    if (!chat.more && !moreReads(chat, newer)) continue;
    const seen = new Set([...chat.read, ...chat.unread]);
    const rest: Extra = { read: [], unread: [] };
    for (const kind of ['unread', 'read'] as const) {
      let page = chat;
      while (kind === 'unread' ? page.more : moreReads(page, newer)) {
        const after = page[kind].at(-1);
        const rows = readsIn(await ask({ id: chat.id, ...(after ? { after } : {}), ...(kind === 'read' ? { newer } : {}) }));
        if (rows?.length !== 1 || rows[0]!.id !== chat.id || !rows[0]![kind].length) return undefined;
        page = rows[0]!;
        for (const id of page[kind]) {
          if (seen.has(id)) return undefined;
          seen.add(id);
          rest[kind].push(id);
        }
      }
    }
    pages.set(chat.id, rest);
  }
  return pages;
}

/**
 * Where the mark belongs in this PC's order, looking at the lines after `after`; `early`: the unread lines it leaves behind.
 * `mark`: where it stands, which decides for a line the other PC is unsure of. `old`: any other line that is not named and no
 * newer than this had been read. Undefined: there is no line after `after`.
 */
function markFor(db: Db, agentId: string, chat: ReadsWire, { after, mark, old }: { after: number; mark: number; old: number }): { to: number; early: string[] } | undefined {
  const rule = [JSON.stringify(chat.unread), JSON.stringify(chat.read), chat.unsure ?? -1, mark, old];
  const ended = "FROM messages WHERE conversation_id = ? AND seq > ? AND state <> 'streaming'"; // one that still streams gets its place when it ends
  const others = `${ended} AND author_id <> ? AND kind <> 'status'`;
  const isNew = `(id IN (SELECT value FROM json_each(?))
    OR (id NOT IN (SELECT value FROM json_each(?)) AND CASE WHEN created_at <= ? THEN seq > ? ELSE created_at > ? END))`;
  const one = (sql: string, params: Array<string | number>): number | undefined => {
    const seq = db.get<{ seq: number | null }>(`SELECT ${sql}`, params)?.seq;
    return seq === undefined || seq === null ? undefined : Number(seq);
  };
  const next = (behind: number) => one(`min(seq) AS seq ${others} AND ${isNew}`, [chat.id, behind, agentId, ...rule]);
  const last = one(`max(seq) AS seq ${ended}`, [chat.id, after]);
  if (last === undefined) return undefined;
  const first = next(after);
  if (first === undefined) return { to: last, early: [] };
  // Every read line stays behind the mark, even just one. Only the unread ones it passed go in the note.
  const far = one(`max(seq) AS seq ${others} AND NOT ${isNew}`, [chat.id, first, agentId, ...rule]);
  if (far === undefined) return { to: first - 1, early: [] };
  const early = db.all<{ id: string }>(`SELECT id ${others} AND seq <= ? AND ${isNew} ORDER BY seq`, [chat.id, after, agentId, far, ...rule]);
  return { to: (next(far) ?? last + 1) - 1, early: early.map((line) => line.id) };
}

/** Only recover definite addressees. Don't guess a group's lead, top agents or task owner after a move: unaddressed
 * lines travel with their original wakes (chat/delivery-route.ts), or wait for the next turn. */
function meant(agentId: string, line: Message, other?: string): boolean {
  if (line.kind !== 'text' || line.state !== 'final' || line.authorId === agentId || line.authorKind === 'system' || line.meta?.call) return false;
  if (line.authorKind === 'human' && isPauseLine(line.body)) return false;
  return line.mentions.includes(agentId) || (!line.silent && line.authorId === other && (line.authorKind === 'agent' || !line.mentions.length));
}

// A note may have crossed several CEO PCs before the next turn. It can contain private text from several chats and
// different times in each: no such note goes to an employee's PC. Keep the prefix used before this filter, too.
const READ_NOTE = 'Lines I had not read on ';
export const isMovedReadNote = (note: string): boolean => note.startsWith(READ_NOTE) || /^Lines in chat \S+ I had not read on /.test(note);

/** Show the request that starts a turn even behind pages of quiet lines, then the earliest lines while there is room,
 * with the first omitted line and count for chat.read. */
function noteOf(s: RuntimeServices, chats: Unseen[], there: string): string {
  const parts: string[] = [];
  const rest: string[] = [];
  let room = Math.max(0, NOTE_CHARS - PLACE_CHARS * Math.min(chats.length, NAMED));
  for (const { id, lines, target } of chats) {
    const shown: string[] = [];
    const first = lines.slice(0, SHOWN);
    const order = target ? [target, ...first.filter((line) => line !== target)].slice(0, SHOWN) : first;
    for (const line of order) {
      const body = line.body.length > SHOWN_CHARS ? `${line.body.slice(0, SHOWN_CHARS)} …` : line.body;
      const text = `#${line.seq} ${nameOf(s, line.authorId)}: ${body}`;
      if ((room -= text.length + 1) < 0) break;
      shown.push(text);
    }
    if (shown.length) parts.push(`Chat ${id}:`, ...shown);
    const included = new Set(order.slice(0, shown.length));
    const left = lines.find((line) => !included.has(line));
    if (left) rest.push(`${id} from #${left.seq} (${lines.length - shown.length})`);
  }
  return [`${READ_NOTE}${there} before I moved here; they count as read on this PC, so no turn gives them to me:`, ...parts,
    ...(rest.length ? [`More of them for chat.read, each chat from its first line (how many): ${rest.slice(0, NAMED).join(', ')}${rest.length > NAMED ? ` and ${rest.length - NAMED} more chats` : ''}`] : [])].join('\n');
}

/** Gives the agent the lines the marks here have passed: a wake for each chat that needs one, one note for all others. */
function giveUnseen(s: RuntimeServices, agentId: string, chats: Unseen[], there: string): void {
  const quiet = chats.filter((chat) => !chat.target);
  if (quiet.length) saveRepairNotes(s, agentId, MAIN_THREAD, [noteOf(s, quiet, there)]);
  // A plain message wake would be discarded as stale behind the mark. With its own note it reaches the turn;
  // sync/wakes.ts only passes wakes to CEO links, never to an employee.
  for (const chat of chats.filter((one) => one.target)) {
    s.wakes.wake({ agentId, reason: 'message', conversationId: chat.id, note: noteOf(s, [chat], there), coalesceKey: `moved:${chat.id}` });
  }
}

/**
 * Takes what a hand-over answer says the agent had read. `late`: it has worked here since it came; `there`: the old PC's name;
 * `placed`: the place of a part that stays, by its chat, whose mark it brings. From then on this PC vouches for the marks here,
 * unless the other one was unsure itself. Never throws.
 */
export function takeReads(s: RuntimeServices, agentId: string, wire: unknown, { late, there, placed, pages }: {
  late: boolean; there: string; placed: ReadonlyMap<string, StayWire>; pages?: ReadonlyMap<string, Extra>;
}): void {
  const failed = (error: unknown, conversationId?: string) => s.log.warn('read lines of a moved agent not taken', { agentId, conversationId, error: String(error) });
  try {
    const chats = readsIn(wire);
    const kv = new KvRepo(s.db);
    const arrival = cameHere(kv, agentId);
    const came = late ? arrival : undefined; // none kept: it came under an older release
    if (!chats || chats.some((chat) => (chat.more || moreReads(chat, needsIds(chat, came?.at))) && !pages?.has(chat.id))) return;
    const here = new Map(marksOf(s.db, agentId).map(({ id, seq }) => [id, Number(seq)]));
    const convs = new ConversationRepo(s.db);
    const unseen: Unseen[] = [];
    let moved = 0;
    let certain = true;
    for (const row of chats) {
      const extra = pages?.get(row.id);
      const chat = extra ? { ...row, unread: row.unread.concat(extra.unread), read: row.read.concat(extra.read) } : row;
      try {
        const mark = here.get(chat.id);
        if (mark === undefined) continue; // not in this chat here
        const place = placed.get(chat.id);
        if (late && !place && stayIn(s.db, agentId, chat.id)) continue;
        const linesOf = (list: string[]) => list.flatMap((id) => s.chats.message(id) ?? [])
          .filter((line) => line.conversationId === chat.id && line.authorId !== agentId && line.kind !== 'status' && line.state !== 'streaming')
          .sort((a, b) => a.seq - b.seq);
        const ranges = came ? firstRanges(s.db, agentId, chat.id) : [];
        const passed = (line: Message) => came !== undefined && line.seq <= mark
          && (line.seq <= (came.seqs[chat.id] ?? 0) || (came.first && line.createdAt <= came.at)
            || ranges.some(([from, to]) => line.seq >= from && line.seq <= to));
        const whose = place && whoseUnread(s.db, place, chat.unread);
        const passedOver = (line: Pick<Message, 'id' | 'seq' | 'createdAt'>) => whose?.(line) === 'passed';
        const missed = came ? linesOf(chat.unread).filter((line) => passed(line) && whose?.(line) !== 'read') : [];
        // An unsure peer paged every confirmed read id. Its first page's time is
        // only a cursor, never evidence that a line only this PC holds was read.
        const since = chat.unsure !== undefined && chat.moreRead ? -1 : chat.since ?? -1;
        const old = Math.max(since, (chat.gone ?? 0) - 1);
        // late: a line written here since it came is none of there, however far the reading there went on
        const set = markFor(s.db, agentId, chat, { after: late ? mark : 0, mark, old: came ? Math.min(old, came.at) : old });
        const early = linesOf(set?.early ?? []);
        // The part that stays is given its first line by its place, which names the read ones after it; the mark waits before
        // that line, so that it is still unread when the part ends first. All lines after `set.to` are unread.
        const later = place && set ? s.db.all<{ id: string; seq: number; createdAt: number }>(
          'SELECT id, seq, created_at AS createdAt FROM messages WHERE conversation_id = ? AND seq > ?', [chat.id, set.to]).filter(passedOver) : [];
        const parts = early.find((line) => ['part', 'read'].includes(whose?.(line) ?? ''))?.seq;
        const left = late && place !== undefined; // the place moves the mark after this
        const to = left ? undefined : parts === undefined ? set?.to : parts - 1;
        if (to !== undefined && late) s.chats.markRead(chat.id, agentId, to);
        else if (to !== undefined && convs.setRead(chat.id, agentId, to)) {
          // If we wound a guessed mark back, a turn that reads those lines now is a real read.
          if (arrival && to < mark) {
            arrival.seqs[chat.id] = Math.min(arrival.seqs[chat.id] ?? 0, to);
            trimFirstRanges(s.db, agentId, chat.id, to);
          }
          moved++;
          s.bus.emit('conversation.upserted', s.chats.summary(chat.id));
        }
        if (arrival && chat.unsure !== undefined) (arrival.returned ??= []).push(chat.id);
        const lines = [...missed, ...early.filter((line) => passedOver(line) || (!left && (parts === undefined || line.seq < parts))),
          ...linesOf(later.map((line) => line.id))];
        if (!lines.length) continue;
        const members = s.chats.members(chat.id).filter((member) => !member.leftAt);
        const other = members.length === 2 ? members.find((member) => member.memberId !== agentId)?.memberId : undefined;
        // A line of the part's that has not rung there is no reason for a turn of the main part.
        const target = lines.findLast((line) => meant(agentId, line, other) && (whose?.(line) !== 'part' || place!.open.includes(line.id)));
        unseen.push({ id: chat.id, lines, ...(target ? { target } : {}) });
      } catch (error) { certain = false; failed(error, chat.id); } // the other chats go on
    }
    if (moved) s.bus.emit('sync.seen', {}); // a phone reads the ticks again (chat/service.ts markRead)
    giveUnseen(s, agentId, unseen, there);
    if (certain && !chats.some((chat) => chat.unsure !== undefined)) dropMarks(s.db, agentId);
    else if (arrival) kv.set(MARKS_NS, agentId, arrival, arrival.at);
  } catch (error) { failed(error); }
}
