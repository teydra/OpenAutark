// The rows of the shared tables as kinds of the sync: one kind per table of tables.ts
// (its key, the columns that stay here, how an incoming row is written and announced), in the table order there so what
// a row points at arrives before it, and 'reads' – the owner's read marks of each chat (B-078: the last read message's id
// per member, merged by the furthest, never an edit of the chat; migration 150: with the device it was read on, by its key) – its
// own line, so a read never wins over a rename. A PC from before reads the first two of each mark and leaves the rest.
// Owns: the table → kind mapping, the services' events per table, which stored files a row names (they go first).
// Never: versions, access or sending (pull.ts), or the table rules themselves (tables.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import type { EventName } from '../../../../shared/api/events.ts';
import { compared, readRow, TABLE, TABLES, upsert, type Table, type Wire as Row } from '../tables.ts';
import { chatDeleted } from '../deleted-chats.ts';
import { selfId } from '../home.ts';
import { ConversationRepo } from '../../../chat/conversation-repo.ts';
import type { Kind, State } from './kind.ts';

/** The services' events per table: [event, removed, the field with the id or ids (default id)]. */
const EVENTS: Readonly<Record<string, ReadonlyArray<readonly [EventName, boolean, string?]>>> = {
  spaces: [['space.upserted', false]],
  people: [['person.upserted', false], ['person.removed', true]],
  conversations: [['conversation.upserted', false], ['conversation.removed', true]],
  agents: [['agent.upserted', false]],
  tasks: [['task.upserted', false], ['task.removed', true]],
  calendar_events: [['calendar.upserted', false], ['calendar.removed', true]],
  accounts: [['account.upserted', false], ['account.removed', true]],
  messages: [['message.created', false], ['message.updated', false], ['message.removed', true]],
  chat_notes: [['notes.updated', false, 'conversationId']],
};

/** A stored file's id (a sha256) in a row's text. */
const FILE_ID = /\b[a-f0-9]{64}\b/g;
/** The stored files a value names (their rows go first). */
export const filesIn = (value: unknown): string[] => [...new Set(JSON.stringify(value ?? null).match(FILE_ID) ?? [])];

function rowKind(s: RuntimeServices, table: Table): Kind {
  const key = table.key ?? 'id';
  return {
    name: table.name,
    read: (id) => readRow(s, table, id, selfId(s.db)),
    compared: (state) => compared(table, state as Row),
    has: (id) => Boolean(s.db.get(`SELECT 1 FROM ${table.name} WHERE ${key} = ?`, [id])),
    keys: () => [], // the change list's triggers note every row (feed.ts)
    write: (_id, state, ctx, existed) => (table.write ? table.write(state as Row, { s: ctx.s, first: ctx.first, marks: ctx.marks, at: ctx.at }, existed) : upsert(s.db, table.name, state as Row, [key])),
    skips: (_id, _ctx, state) => Boolean(state && table.chat) && chatDeleted(s.db, String(state![table.chat!])),
    stands: (id, state, gone, me) => table.stands?.(id, state as Row | null, gone, s.db, me),
    drop: (id, ctx) => table.drop(id, { s: ctx.s, first: ctx.first }),
    emit: (id, ctx, existed) => table.emit(id, { s: ctx.s, first: ctx.first, from: ctx.from.id }, existed),
    again: (_id, state, from) => table.again?.(state as Row, { s, first: false, from: from.id }),
    events: EVENTS[table.name],
  };
}

/**
 * Migration 150: where the person read, after a pair – [the device's key, the line before the run or '', its last line]: a devices
 * row's id is this PC's, the key is the device's on every PC. Back here as this PC's row id; a device not known here is none.
 */
function readOnOut(s: RuntimeServices, chat: string, member: string): string[] {
  const [device, from, to] = new ConversationRepo(s.db).readOn(chat, member);
  const key = device ? s.numbers?.deviceByRef(device)?.key : undefined;
  return key && to ? [key, from ?? '', to] : [];
}
function readOnIn(s: RuntimeServices, pair: readonly unknown[]): { read_on?: string[] } {
  const [key, from, to] = pair.slice(2);
  const device = typeof key === 'string' && key ? s.numbers?.deviceByKey(key)?.ref : undefined;
  return device && typeof from === 'string' && typeof to === 'string' ? { read_on: [device, from, to] } : {};
}

/**
 * 'reads': the owner's read marks of a chat (tables.ts conversations `merged`): [[member, last read message id, …where (readOnOut)], …].
 * The furthest counts, whichever change is the newer one: a PC that was away can hold a newer mark on an earlier line. One
 * that is further here goes back as this PC's change – against the same mark only once, as two PCs can hold two lines in
 * another order and would answer each other for ever.
 */
function readsKind(s: RuntimeServices): Kind {
  const chats = TABLE.get('conversations')!;
  const merged = chats.merged!;
  const answered = new Set<string>();
  return {
    name: 'reads',
    joins: true,
    read: (id) => {
      const row = readRow(s, chats, id, selfId(s.db));
      const part = row ? (merged.part(row) as string[][]).map((pair) => [...pair, ...readOnOut(s, id, pair[0])]) : [];
      return part.length ? { reads: part } : undefined;
    },
    has: (id) => Boolean(s.db.get('SELECT 1 FROM conversations WHERE id = ?', [id])),
    keys: () => s.db.all<{ id: string }>('SELECT id FROM conversations ORDER BY rowid').map((row) => String(row.id)),
    write: (id, state, ctx) => {
      if (!s.db.get('SELECT 1 FROM conversations WHERE id = ?', [id])) throw new Error('its chat is not here');
      const reads = Array.isArray(state.reads) ? (state.reads as unknown[]) : [];
      const members = reads.flatMap((pair) => (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string' ? [{ member_id: pair[0], read_id: pair[1], ...readOnIn(s, pair) }] : []));
      if (!merged.take({ id, members }, { s: ctx.s, first: ctx.first, at: ctx.at })) return; // one naming a message not here yet waits for it
      const pair = [...new ConversationRepo(s.db).syncMembers(id), ...members].map((member) => member.read_id ?? '').join(' ');
      if (answered.has(pair)) return;
      answered.add(pair);
      return 'kept';
    },
    skips: (id, _ctx, state) => state !== null && chatDeleted(s.db, id),
    drop: () => {},
    emit: (id, ctx) => chats.emit(id, { s: ctx.s, first: ctx.first }, true),
    events: [['conversation.upserted', false]],
  };
}

/** Every row kind in apply order, then the read marks (after the messages they name). */
export function rowKinds(s: RuntimeServices): Kind[] {
  return [...TABLES.map((table) => rowKind(s, table)), readsKind(s)];
}

/** The state of a row kind as tables.ts reads it (for the member rules in access.ts). */
export type { Row, State };
