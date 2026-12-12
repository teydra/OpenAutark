// The rows of the shared tables as kinds of the version-vector sync (identity-sync P6): one kind per table of tables.ts
// (its key, the columns that stay here, how an incoming row is written and announced), in the table order there so what
// a row points at arrives before it, and 'reads' – the owner's read marks of each chat (B-078: the last read message's id
// per member, merged by the furthest, never an edit of the chat). Before, the read mark travelled inside the chat's row
// without a stamp of its own; as a unit of its own it has one, like everything else, and a read never wins over a rename.
// Owns: the table → kind mapping, the services' events per table, the rows that go along (a stored file named by a row).
// Never: versions, access or sending (the engine), or the table rules themselves (tables.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import type { EventName } from '../../../../shared/api/events.ts';
import { compared, placeSchedules, readRow, TABLE, TABLES, upsert, type Table, type Wire as Row } from '../tables.ts';
import { selfId } from '../home.ts';
import type { Changed, Kind, State } from './kind.ts';

/** The services' events per table: [event, removed, the field with the id or ids (default id)]. */
const EVENTS: Readonly<Record<string, ReadonlyArray<readonly [EventName, boolean, string?]>>> = {
  spaces: [['space.upserted', false]],
  people: [['person.upserted', false], ['person.removed', true]],
  conversations: [['conversation.upserted', false], ['conversation.removed', true]],
  agents: [['agent.upserted', false]],
  tasks: [['task.upserted', false], ['task.removed', true]],
  schedules: [['schedule.upserted', false], ['schedule.removed', true]],
  accounts: [['account.upserted', false], ['account.removed', true]],
  messages: [['message.created', false], ['message.updated', false], ['message.removed', true]],
  chat_notes: [['notes.updated', false, 'conversationId']],
  knowledge: [['knowledge.upserted', false], ['knowledge.removed', true, 'ids']],
};

/** A stored file's id (a sha256) in a row's text. */
const FILE_ID = /\b[a-f0-9]{64}\b/g;
/** The stored files a value names (their rows go first). */
export const filesIn = (value: unknown): string[] => [...new Set(JSON.stringify(value ?? null).match(FILE_ID) ?? [])];

/**
 * The keys of a table's rows that have no version yet, in the order they were made – the anti-join reads the key's index,
 * not the rows (each link-up looks again: a row written without its event travels too).
 */
function unstamped(s: RuntimeServices, name: string, key: string): string[] {
  return s.db.all<{ id: unknown; r: number }>(`SELECT ${key} AS id, rowid AS r FROM ${name} t WHERE NOT EXISTS (SELECT 1 FROM sync_units u WHERE u.kind = ? AND u.key = t.${key})`, [name])
    .sort((a, b) => a.r - b.r).map((row) => String(row.id));
}

function rowKind(s: RuntimeServices, table: Table): Kind {
  const key = table.key ?? 'id';
  const kind: Kind = {
    name: table.name,
    read: (id) => readRow(s, table, id, selfId(s.db)),
    compared: (state) => compared(table, state as Row),
    has: (id) => Boolean(s.db.get(`SELECT 1 FROM ${table.name} WHERE ${key} = ?`, [id])),
    keys: () => unstamped(s, table.name, key),
    write: (_id, state, ctx, existed) => (table.write ? table.write(state as Row, { s: ctx.s, first: ctx.first }, existed) : upsert(s.db, table.name, state as Row, [key])),
    drop: (id, ctx) => table.drop(id, { s: ctx.s, first: ctx.first }),
    emit: (id, ctx, existed) => table.emit(id, { s: ctx.s, first: ctx.first }, existed),
    events: EVENTS[table.name],
    ...(table.retract ? { retract: true as const } : {}),
  };
  if (table.name === 'agents') kind.settle = (id) => placeSchedules(s, id); // its home may have moved (here or on another device)
  else if (table.settle) kind.settle = (id) => table.settle!(id, s);
  if (table.name !== 'files') kind.along = (state) => filesIn(state).map((id) => ({ kind: 'files', key: id }));
  if (table.name === 'files') kind.listen = (changed: Changed) => s.bus.on('settings.updated', (settings) => { for (const id of filesIn(settings)) changed('files', id); });
  if (table.name === 'knowledge') {
    // A memory file's old versions name it in `supersedes` (a new one, or all of them when the file moved).
    kind.listen = (changed: Changed) => s.bus.on('knowledge.upserted', (item) => {
      for (const { id } of s.db.all<{ id: string }>('SELECT id FROM knowledge WHERE supersedes = ?', [item.id])) changed('knowledge', id);
    });
  }
  return kind;
}

/** 'reads': the owner's read marks of a chat (tables.ts conversations `merged`): [[member, last read message id], …]. */
function readsKind(s: RuntimeServices): Kind {
  const chats = TABLE.get('conversations')!;
  const merged = chats.merged!;
  return {
    name: 'reads',
    read: (id) => {
      const row = readRow(s, chats, id, selfId(s.db));
      const part = row ? (merged.part!(row) as unknown[]) : [];
      return part.length ? { reads: part } : undefined;
    },
    has: (id) => Boolean(s.db.get('SELECT 1 FROM conversations WHERE id = ?', [id])),
    keys: () => s.db.all<{ id: string }>('SELECT id FROM conversations ORDER BY rowid').map((row) => String(row.id)),
    write: (id, state, ctx) => {
      if (!s.db.get('SELECT 1 FROM conversations WHERE id = ?', [id])) throw new Error('its chat is not here');
      const reads = Array.isArray(state.reads) ? (state.reads as unknown[]) : [];
      const members = reads.flatMap((pair) => (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string' ? [{ member_id: pair[0], read_id: pair[1] }] : []));
      merged.take({ id, members }, { s: ctx.s, first: ctx.first }); // the furthest wins; one naming a message not here yet waits for it
    },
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
