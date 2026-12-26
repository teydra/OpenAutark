// The person's words to me, word for word (CEO 15.12.2026 19:22: a kept line is "einfach nur User-Nachricht mit einer ID so
// und so aus Chat so und so"; the AI "nimmt raus, was sie nicht mehr braucht, kann aber auch diesen Chat wieder später
// aufrufen"). Every line the person wrote in my chats and I have read stays in my context as written, under its chat and
// number ("1.1.2 #57", message-ref.ts), until I take it out (compact done) or mark a newer line of theirs as replacing it (compact replaced); once the
// person edits it, it is open again. No handover, hide, engine compaction or restart touches it: a new session starts with the
// lines as user turns from the chat store (fresh-start.ts), a resumed one gets as a block those it was not given (its mark:
// agents/volatile-delta.ts; after the engine compacted itself, all of them – the turn it happened in too, agents/live-again.ts). Compaction loses how-to-work and must-not lines most (arxiv
// 2610.31778). Read from every chat of mine, however old or busy (a standing order must not fall out of a window of my
// newest chats); bounded only by the newest OPEN lines and ORDERS_CHARS. While a part of me stays in a chat (splits/stays.ts), the
// lines there since its begin are its to answer: they stand in its list and in none of my other turns.
// What I took out stays out when I move to another PC: kv does not sync, so the ids go along with the hand-over (settledOut,
// takeSettled; agents/move.ts) – else every finished line would stand open again there. Each PC removes a chat's old messages by
// itself (chat/old-lines.ts) and forgets their ids: up to which time they went goes along too, for the PC that still has them.
// Owns: which lines, their rendering and kv 'orders' (per agent: the ids taken out, which replaced which). Never: a copy of a line.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Row } from '../db/database.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import { oldRemoved } from '../chat/old-lines.ts';
import { KvRepo } from '../store/kv.ts';
import { heldFrom, stayOf } from '../splits/stays.ts';
import { renderContext } from './delta.ts';
import { bodyText, lineLabel } from './render.ts';
import { itemText } from './items.ts';
import { messageRef, shownIdOf } from './message-ref.ts';
import { hasMarks, MARKS_LEGEND } from '../../shared/voice/marks.ts';

/** What the person's lines take word for word together, and one of them; the rest come as one short line each. */
export const ORDERS_CHARS = 24_000;
const LINE_CHARS = 8_000;
/** The most open lines read at once – far more than the section shows; only the count of the oldest depends on it. */
const OPEN_LINES = 2_000;
const REFS = 30;
const NS = 'orders';
/** How the person's lines stay and go, beside them wherever they stand. */
export const ORDERS_RULE = 'The person\'s open lines stand word for word, each under its chat and number, and stay until I take one out or their chat removes it as old – what is to hold for longer I write into my notes. A finished line I take out (compact done), a newer one that replaces an older I mark (compact replaced) – chat.read and context.restore still read both, as long as the chat keeps them.';

/** done and the keys of replaced are lines as they were then (revision); replaced: older line → the id of the newer one. */
export interface Settled { done: string[]; replaced: Record<string, string> }
export interface OrdersChange { done?: string[]; replaced?: Array<{ id: string; by: string }> }

const isPersons = (message: Message) => message.authorKind === 'human' && (message.kind === 'text' || message.kind === 'answer') && !message.meta.recording;
const settled = (s: RuntimeServices, agentId: string): Settled => new KvRepo(s.db).get<Settled>(NS, agentId) ?? { done: [], replaced: {} };
/** A line's id, with the time of its last edit when it has one: edited words are not the ones that were settled. */
const revision = (m: Message) => (m.editedAt === undefined ? m.id : `${m.id}@${m.editedAt}`);
/** The revision of a person's line as it stands, for a line a turn saw whole (chat.read seq); undefined for any other message. */
export const personRevision = (m: Message): string | undefined => (isPersons(m) && m.state !== 'streaming' ? revision(m) : undefined);
const idOf = (key: string) => key.split('@')[0]!;
const asJson = (map?: ReadonlyMap<string, number>) => JSON.stringify(Object.fromEntries(map ?? []));

/** The replaced lines that still say what they said then: id → the id of the newer line. */
export function replacedLines(s: RuntimeServices, agentId: string): Map<string, string> {
  return new Map(Object.entries(settled(s, agentId).replaced).flatMap(([key, by]): Array<[string, string]> => {
    const m = s.chats.message(idOf(key));
    return m && revision(m) === key ? [[m.id, by]] : [];
  }));
}

/** The person's lines I have read in the chats I am in, not taken out or replaced, newest first. `reached`: how far a running turn
 *  has a chat (chat id → seq), before its read cursor moves there at the turn's end. Without `forPart` none that a staying part
 *  answers; with it (a split's id) only those that part has read in its own chat since it began – none when it stays nowhere. */
function openLines(s: RuntimeServices, agentId: string, out: string[], reached?: ReadonlyMap<string, number>, forPart?: string): Message[] {
  const stay = forPart === undefined ? undefined : stayOf(s.db, forPart);
  if (forPart !== undefined && stay?.agentId !== agentId) return [];
  const [range, bounds] = stay
    ? ['m.conversation_id = ? AND x.seq > ? AND x.seq <= ?', [stay.conversationId, stay.from, Math.max(stay.seen, reached?.get(stay.conversationId) ?? 0)]]
    : [`x.seq <= min(max(m.read_seq, ifnull((SELECT value FROM json_each(?) WHERE key = m.conversation_id), 0)),
           ifnull((SELECT value FROM json_each(?) WHERE key = m.conversation_id), ${Number.MAX_SAFE_INTEGER}))`, [asJson(reached), asJson(heldFrom(s.db, agentId))]];
  return s.db.all<Row>(
    `SELECT x.* FROM members m JOIN messages x ON x.conversation_id = m.conversation_id AND ${range}
     WHERE m.member_id = ? AND m.left_at IS NULL AND x.author_kind = 'human' AND x.kind IN ('text', 'answer') AND x.state <> 'streaming'
       AND json_extract(x.meta, '$.recording') IS NULL
       AND x.id || ifnull('@' || x.edited_at, '') NOT IN (SELECT value FROM json_each(?))
     ORDER BY x.created_at DESC, x.conversation_id, x.seq DESC LIMIT ?`,
    [...bounds, agentId, JSON.stringify(out), OPEN_LINES],
  ).map(toMessage);
}

/** The person's open lines as a fresh start shows them, oldest first. */
export interface OpenOrders {
  /** Word for word, each under its chat and number. */
  whole: Array<{ message: Message; text: string }>;
  /** Those that did not fit, one short line each (id: the store's, for `shown`), and how many more there are. */
  refs: Array<{ id: string; text: string }>;
  more: number;
  /** Every open line read, also those left out, as revisions: once this is shown, a session holds them all. */
  all?: string[];
}

/**
 * Without those in `given` (ids) or `held` (revisions a session holds). Word for word while they fit ORDERS_CHARS, the newest
 * served first; the dictation marks are explained once by the reader (MARKS_LEGEND). `reached`, `forPart`: openLines.
 */
export function openOrders(s: RuntimeServices, agentId: string, given: ReadonlySet<string> = new Set(), held?: ReadonlySet<string>, reached?: ReadonlyMap<string, number>, forPart?: string): OpenOrders {
  const { done, replaced } = settled(s, agentId);
  const replaces = new Map<string, string[]>();
  for (const [old, by] of replacedLines(s, agentId)) replaces.set(by, [...(replaces.get(by) ?? []), old]);
  const ctx = renderContext(s, agentId);
  const whole: OpenOrders['whole'] = [];
  const refs: OpenOrders['refs'] = [];
  const all: string[] = [];
  let used = 0;
  for (const m of openLines(s, agentId, [...done, ...Object.keys(replaced)], reached, forPart)) { // newest first: what fits comes whole
    all.push(revision(m));
    if (given.has(m.id) || held?.has(revision(m))) continue;
    let text = itemText(s, agentId, { id: m.id, at: m.createdAt, message: m }, true).replace(`\n${MARKS_LEGEND}`, '');
    if (text.length > LINE_CHARS) text = `${text.slice(0, LINE_CHARS)}… [shortened – context.restore ${messageRef(m)}]`;
    const line = `${replaces.has(m.id) ? `(replaces ${replaces.get(m.id)!.map((id) => shownIdOf(s.chats, id)).join(', ')}) ` : ''}${text}`;
    if (used + line.length <= ORDERS_CHARS) { used += line.length; whole.push({ message: m, text: line }); }
    else refs.push({ id: m.id, text: `${lineLabel(ctx, m)} ${m.body.replace(/\s+/g, ' ').slice(0, 100)}…` });
  }
  return { whole: whole.reverse(), refs: refs.slice(0, REFS).reverse(), more: Math.max(0, refs.length - REFS), all };
}

/** The current revisions of the person's lines among `ids`. */
export function revisionsOf(s: RuntimeServices, ids: readonly string[]): string[] {
  return ids.flatMap((id) => { const m = s.chats.message(id); return m && isPersons(m) ? [revision(m)] : []; });
}

/** The revisions of the person's lines in a chat after seq `after` up to `upTo`; `uncut`: only those a page of chat.read shows
 *  whole – one past BODY_CAP it shows cut, so it comes once more, whole, in the block. */
export function personLines(s: RuntimeServices, conversationId: string, after: number, upTo: number, uncut = false): string[] {
  if (upTo <= after) return [];
  return s.db.all<Row>(
    `SELECT * FROM messages WHERE conversation_id = ? AND seq > ? AND seq <= ?
       AND author_kind = 'human' AND kind IN ('text', 'answer') AND state <> 'streaming'`, [conversationId, after, upTo]).map(toMessage)
    .filter((m) => !uncut || bodyText(m) === bodyText(m, Infinity)).map(revision);
}

/** What did not fit, under its heading and without the lines `shown` elsewhere; '' when all of it did. */
export function orderRefs({ refs, more }: OpenOrders, shown?: ReadonlySet<string>): string {
  const lines = refs.filter((ref) => !shown?.has(ref.id)).map((ref) => ref.text);
  return [
    ...(lines.length ? ['Only their first words, for space (context.restore with the chat and number reads one whole):', ...lines] : []),
    ...(more ? [`(${more} older lines: chat.read)`] : []),
  ].join('\n');
}

/** The open lines as one block of the live part, for a session that does not hold them (agents/turn-prepare.ts); `given`: ids this turn's new lines show. */
export function ordersSection(s: RuntimeServices, agentId: string, given: readonly string[] = []): string {
  return ordersText(openOrders(s, agentId, new Set(given)));
}

/** That block of lines read already; '' when there are none. */
export function ordersText(open: OpenOrders): string {
  if (!open.whole.length && !open.refs.length) return '';
  return ['## The person\'s words to me', ORDERS_RULE,
    ...open.whole.map((line) => line.text),
    orderRefs(open),
    open.whole.some((line) => hasMarks(line.text)) && MARKS_LEGEND,
  ].filter(Boolean).join('\n');
}

/** At most this many finished lines travel, the newest. */
const TRAVEL = 20_000;

/** gone: per chat of the agent, the time before which every message went from this PC as old. */
export interface SettledWire extends Settled { gone?: Array<{ conversationId: string; before: number }> }

/** What of the agent's lines is finished, for the PC it moves to (agents/move.ts); undefined when nothing is. */
export function settledOut(s: RuntimeServices, agentId: string): SettledWire | undefined {
  const { done, replaced } = settled(s, agentId);
  const pairs = Object.entries(replaced);
  const gone = oldRemoved(s.db).filter((chat) => s.chats.members(chat.conversationId).some((member) => member.memberId === agentId));
  return done.length || pairs.length || gone.length ? { done: done.slice(-TRAVEL), replaced: Object.fromEntries(pairs.slice(-TRAVEL)), ...(gone.length ? { gone } : {}) } : undefined;
}

/** What was finished on the PC the agent came from is finished here too, beside what this PC knows; each entry is checked. */
export function takeSettled(s: RuntimeServices, agentId: string, wire: unknown): void {
  const { done, replaced, gone } = (wire ?? {}) as { done?: unknown; replaced?: unknown; gone?: unknown };
  const isKey = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
  const theirs = Array.isArray(done) ? done.filter(isKey).slice(-TRAVEL) : [];
  const pairs = replaced && typeof replaced === 'object' ? Object.entries(replaced).filter((pair): pair is [string, string] => pair.every(isKey)).slice(-TRAVEL) : [];
  const old = (Array.isArray(gone) ? gone as Array<{ conversationId?: unknown; before?: unknown } | null> : []).flatMap((chat) => (
    isKey(chat?.conversationId) && typeof chat.before === 'number' ? s.db.all<{ key: string }>(
      `SELECT id || ifnull('@' || edited_at, '') AS key FROM messages WHERE conversation_id = ? AND author_kind = 'human' AND ifnull(edited_at, created_at) < ?`,
      [chat.conversationId, chat.before]).map((line) => line.key) : []));
  if (!theirs.length && !pairs.length && !old.length) return;
  s.db.tx(() => {
    const mine = settled(s, agentId);
    new KvRepo(s.db).set(NS, agentId, { done: [...new Set([...theirs, ...old, ...mine.done])], replaced: { ...Object.fromEntries(pairs), ...mine.replaced } }, s.clock.now());
  });
}

/** Takes the person's lines out (done) or marks a newer one as replacing an older (replaced); returns what names no line of theirs in my chats. */
export function settleOrders(s: RuntimeServices, agentId: string, change: OrdersChange): string[] {
  const wrong: string[] = [];
  const line = (id: string) => {
    const m = s.chats.message(id);
    if (m && isPersons(m) && s.chats.members(m.conversationId).some((member) => member.memberId === agentId)) return m;
    wrong.push(id);
    return undefined;
  };
  const old = settled(s, agentId);
  const done = (change.done ?? []).map(line).flatMap((m) => (m ? [revision(m)] : []));
  const replaced = Object.entries(old.replaced);
  for (const { id, by } of change.replaced ?? []) {
    const [a, b] = [line(id), line(by)];
    // On the same clock tick the sequence number decides, within one chat only: two chats count separately.
    if (a && b && (b.createdAt > a.createdAt || (b.createdAt === a.createdAt && b.conversationId === a.conversationId && b.seq > a.seq))) replaced.push([revision(a), b.id]);
    else if (a && b) wrong.push(`${by} (not newer than ${id})`);
  }
  if (change.done?.length || change.replaced?.length) {
    // A line stays settled while it is still in a chat of mine (it could come back as open); no count drops one.
    const all = [...new Set([...old.done, ...done, ...replaced.map(([key]) => key)].map(idOf))];
    const kept = new Set(s.db.all<{ id: string }>(
      `SELECT x.id FROM messages x JOIN members m ON m.conversation_id = x.conversation_id AND m.member_id = ? AND m.left_at IS NULL
       WHERE x.id IN (SELECT value FROM json_each(?))`, [agentId, JSON.stringify(all)]).map((row) => row.id));
    new KvRepo(s.db).set(NS, agentId, { done: [...new Set([...old.done, ...done])].filter((key) => kept.has(idOf(key))), replaced: Object.fromEntries(replaced.filter(([key]) => kept.has(idOf(key)))) }, s.clock.now());
  }
  return wrong;
}
