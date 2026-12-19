// The person's words to me, word for word (CEO 15.12.2026 19:22: a kept line is "einfach nur User-Nachricht mit einer ID so
// und so aus Chat so und so"; the AI "nimmt raus, was sie nicht mehr braucht, kann aber auch diesen Chat wieder später
// aufrufen"). Every line the person wrote in my chats and I have read stays in my live prompt as written, under its id and
// chat, until I take it out (compact done) or mark a newer line of theirs as replacing it (compact replaced); once the
// person edits it, it is open again. No handover, hide, engine compaction or restart touches it: each new session reads the
// lines back from the chat store, and a resumed one already holds them (agents/volatile-delta.ts ONCE). Compaction loses how-to-work and must-not lines most (arxiv
// 2610.31778). Read from every chat of mine, however old or busy (a standing order must not fall out of a window of my
// newest chats); bounded only by the newest OPEN lines and ORDERS_CHARS.
// Owns: which lines, their rendering and kv 'orders' (per agent: the ids taken out, which replaced which). Never: a copy of a line.

import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Row } from '../db/database.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import { KvRepo } from '../store/kv.ts';
import { renderContext } from './delta.ts';
import { lineLabel } from './render.ts';
import { itemText } from './items.ts';

/** What the person's lines take word for word together, and one of them; the rest come as one line each with its id. */
export const ORDERS_CHARS = 24_000;
const LINE_CHARS = 8_000;
/** The most open lines read at once – far more than the section shows; only the count of the oldest depends on it. */
const OPEN_LINES = 2_000;
const REFS = 30;
const NS = 'orders';

/** done and the keys of replaced are lines as they were then (revision); replaced: older line → the id of the newer one. */
interface Settled { done: string[]; replaced: Record<string, string> }
export interface OrdersChange { done?: string[]; replaced?: Array<{ id: string; by: string }> }

const isPersons = (message: Message) => message.authorKind === 'human' && (message.kind === 'text' || message.kind === 'answer') && !message.meta.recording;
const settled = (s: RuntimeServices, agentId: string): Settled => new KvRepo(s.db).get<Settled>(NS, agentId) ?? { done: [], replaced: {} };
/** A line's id, with the time of its last edit when it has one: edited words are not the ones that were settled. */
const revision = (m: Message) => (m.editedAt === undefined ? m.id : `${m.id}@${m.editedAt}`);
const idOf = (key: string) => key.split('@')[0]!;

/** The replaced lines that still say what they said then: id → the id of the newer line. */
export function replacedLines(s: RuntimeServices, agentId: string): Map<string, string> {
  return new Map(Object.entries(settled(s, agentId).replaced).flatMap(([key, by]): Array<[string, string]> => {
    const m = s.chats.message(idOf(key));
    return m && revision(m) === key ? [[m.id, by]] : [];
  }));
}

/** The person's lines I have read in the chats I am in, not taken out or replaced, newest first. */
function openLines(s: RuntimeServices, agentId: string, out: string[]): Message[] {
  return s.db.all<Row>(
    `SELECT x.* FROM members m JOIN messages x ON x.conversation_id = m.conversation_id AND x.seq <= m.read_seq
     WHERE m.member_id = ? AND m.left_at IS NULL AND x.author_kind = 'human' AND x.kind IN ('text', 'answer') AND x.state <> 'streaming'
       AND json_extract(x.meta, '$.recording') IS NULL
       AND x.id || ifnull('@' || x.edited_at, '') NOT IN (SELECT value FROM json_each(?))
     ORDER BY x.created_at DESC, x.conversation_id, x.seq DESC LIMIT ?`,
    [agentId, JSON.stringify(out), OPEN_LINES],
  ).map(toMessage);
}

export function ordersSection(s: RuntimeServices, agentId: string): string {
  const { done, replaced } = settled(s, agentId);
  const replaces = new Map<string, string[]>();
  for (const [old, by] of replacedLines(s, agentId)) replaces.set(by, [...(replaces.get(by) ?? []), old]);
  const lines = openLines(s, agentId, [...done, ...Object.keys(replaced)]);
  if (!lines.length) return '';
  const ctx = renderContext(s, agentId);
  const whole: string[] = [];
  const refs: string[] = [];
  let used = 0;
  for (const m of lines) { // newest first: what fits comes whole
    let text = itemText(s, agentId, { id: m.id, at: m.createdAt, message: m }, true);
    if (text.length > LINE_CHARS) text = `${text.slice(0, LINE_CHARS)}… [shortened – context.restore ${m.id}]`;
    const line = `${m.id}${replaces.has(m.id) ? ` (replaces ${replaces.get(m.id)!.join(', ')})` : ''} ${text}`;
    if (used + line.length <= ORDERS_CHARS) { used += line.length; whole.push(line); }
    else refs.push(`${m.id} ${lineLabel(ctx, m)} ${m.body.replace(/\s+/g, ' ').slice(0, 100)}…`);
  }
  return ['## The person\'s words to me',
    'Word for word, oldest first, each under its id and chat; no compaction drops one. A finished line I take out (compact done), a newer one that replaces an older I mark (compact replaced) – chat.read and context.restore still read both.',
    ...whole.reverse(),
    ...(refs.length ? ['Only by id, for space (context.restore reads one; taking finished lines out brings the rest back whole):', ...refs.slice(0, REFS).reverse()] : []),
    ...(refs.length > REFS ? [`(${refs.length - REFS} older lines: chat.read)`] : []),
  ].join('\n');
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
    if (a && b && (b.createdAt > a.createdAt || (b.createdAt === a.createdAt && b.conversationId === a.conversationId && b.seq > a.seq))) replaced.push([revision(a), by]);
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
