// Migration 117 (rebuild tasks P2, 30.11.2026 – tasks never enter chats) on a database at schema 116 as the owner's four
// companies have it: the hand-over chat becomes the origin (`chat:<id>`) and gives its space; the chat link goes with the
// card it pointed to (the card stays in the chat as history); a to-do made from an ask block keeps its message's chat;
// an origin already there stays; `ledger.givenIn` goes; nothing is deleted.
// Owns: these assertions only. Never: the owner's real databases (they are never opened here).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';

const T = 1_790_000_000_000;

function at116() {
  const db = new Db(':memory:');
  migrate(db, { until: 116 });
  db.exec('ALTER TABLE tasks ADD COLUMN requester TEXT'); // today's TaskRepo writes it (migration 140)
  const chat = (id: string, title: string, space: string | null) => db.run(
    `INSERT INTO conversations (id, title, space_id, created_by, created_at, updated_at) VALUES (?, ?, ?, 'human', ?, ?)`, [id, title, space, T, T]);
  let seq = 0;
  const message = (id: string, chatId: string, kind: string) => db.run(
    `INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, created_at) VALUES (?, ?, ?, 'ag_ava', 'agent', ?, 'x', ?)`, [id, chatId, ++seq, kind, T]);
  const repo = new TaskRepo(db);
  /** A row as a build before 117 stored it: its chat, no space of its own (the chat's), no origin. */
  const old = (id: string, extra: Partial<Task> & { ledger?: Task['ledger'] } = {}, clientId?: string) => {
    repo.insert({ id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human', requester: 'human', priority: 0, ledger: {}, sort: 0, rev: 0, createdAt: T, updatedAt: T, ...extra }, clientId);
    db.run('UPDATE tasks SET space_id = NULL, source = NULL, source_label = NULL WHERE id = ?', [id]);
    if (extra.origin) db.run('UPDATE tasks SET source = ?, source_label = ? WHERE id = ?', [extra.origin.source, extra.origin.label, id]);
  };
  return { db, chat, message, old };
}

const row = (db: Db, id: string) => db.get<{ conversation_id: string | null; message_id: string | null; space_id: string | null; source: string | null; source_label: string | null; ledger: string }>(
  'SELECT conversation_id, message_id, space_id, source, source_label, ledger FROM tasks WHERE id = ?', [id])!;

test('migration 117: the hand-over chat becomes the origin and gives its space; the card link goes; a block to-do keeps its message\'s chat', () => {
  const { db, chat, message, old } = at116();
  chat('ch_launch', 'Launch', 'sp_brand');
  chat('ch_direct', '', null);
  message('msg_card', 'ch_launch', 'task');
  message('msg_ask', 'ch_launch', 'text');
  old('task_card', { conversationId: 'ch_launch', messageId: 'msg_card' });
  old('task_step', { conversationId: 'ch_launch', parentId: 'task_card' });
  old('task_ask', { conversationId: 'ch_launch', messageId: 'msg_ask', assigneeKind: 'human', assigneeId: undefined }, 'blk:msg_ask:0');
  old('task_direct', { conversationId: 'ch_direct', ledger: { givenIn: 'ch_launch', facts: ['kept'] } as Task['ledger'] });
  old('task_mail', { conversationId: 'ch_direct', origin: { source: 'app:mail', label: 'New mail' } });
  old('task_free', {});
  const messages = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages')!.n;

  migrate(db, { until: 117 }); // 117 alone (118 follows in its own test)

  assert.deepEqual({ ...row(db, 'task_card') }, { conversation_id: null, message_id: null, space_id: 'sp_brand', source: 'chat:ch_launch', source_label: 'Chat "Launch"', ledger: '{}' });
  assert.deepEqual([row(db, 'task_step').conversation_id, row(db, 'task_step').source, row(db, 'task_step').space_id], [null, 'chat:ch_launch', 'sp_brand'], 'a step that took its quest\'s chat');
  assert.deepEqual([row(db, 'task_ask').conversation_id, row(db, 'task_ask').message_id, row(db, 'task_ask').source, row(db, 'task_ask').space_id], ['ch_launch', 'msg_ask', null, 'sp_brand'], 'a block to-do keeps the chat of the message it points to');
  assert.deepEqual([row(db, 'task_direct').conversation_id, row(db, 'task_direct').source, row(db, 'task_direct').source_label], [null, 'chat:ch_direct', 'Chat']);
  assert.deepEqual(JSON.parse(row(db, 'task_direct').ledger), { facts: ['kept'] }, 'givenIn goes, the rest stays');
  assert.deepEqual([row(db, 'task_mail').conversation_id, row(db, 'task_mail').source], [null, 'app:mail'], 'an origin already there stays');
  assert.deepEqual({ ...row(db, 'task_free') }, { conversation_id: null, message_id: null, space_id: null, source: null, source_label: null, ledger: '{}' }, 'a chat-free row is untouched');
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages')!.n, messages, 'the card stays in the chat as history');
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks')!.n, 6, 'nothing is deleted');
  assert.equal(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)!.value, '117');
});

test('migration 117 on a database without tasks, and a broken ledger, is a no-op that does not fail', () => {
  const { db, chat, old } = at116();
  chat('ch_x', 'X', null);
  old('task_bad', { conversationId: 'ch_x' });
  db.run(`UPDATE tasks SET ledger = 'not json' WHERE id = 'task_bad'`);
  migrate(db, { until: 117 }); // 117 alone (118 follows in its own test)
  assert.deepEqual([row(db, 'task_bad').conversation_id, row(db, 'task_bad').source, row(db, 'task_bad').ledger], [null, 'chat:ch_x', 'not json']);
  const empty = new Db(':memory:');
  migrate(empty, { until: 116 });
  migrate(empty, { until: 117 });
  assert.equal(empty.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)!.value, '117');
});
