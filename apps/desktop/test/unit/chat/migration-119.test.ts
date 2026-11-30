// Migration 119 (rebuild tasks P6, 30.11.2026 – message threads go) on a database at schema 118: every thread becomes a
// plain sub-chat by losing its anchorId – under its chat, beside a chat that is itself a sub-chat (one level), on top when
// its chat is gone; other settings, sub-chats, plain chats and invalid JSON stay as they are; members and lines stay.
// Owns: these assertions only. Never: the owner's real databases (they are never opened here).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

const T = 1_790_000_000_000;

function at118() {
  const db = new Db(':memory:');
  migrate(db, { until: 118 });
  const put = (id: string, settings: Record<string, unknown> | string) => db.run(
    `INSERT INTO conversations (id, title, created_by, settings, created_at, updated_at) VALUES (?, ?, 'human', ?, ?, ?)`,
    [id, id, typeof settings === 'string' ? settings : JSON.stringify(settings), T, T]);
  const settings = (id: string) => db.get<{ settings: string }>('SELECT settings FROM conversations WHERE id = ?', [id])!.settings;
  return { db, put, settings: (id: string) => { try { return JSON.parse(settings(id)) as Record<string, unknown>; } catch { return settings(id); } } };
}

test('migration 119: a thread becomes a sub-chat of its chat; one under a sub-chat goes beside it; one whose chat is gone goes on top', () => {
  const { db, put, settings } = at118();
  put('ch_top', { history: 'full' });
  put('ch_sub', { parentId: 'ch_top' });
  put('ch_thread', { parentId: 'ch_top', anchorId: 'msg_1', hiddenFromList: true });
  put('ch_deep', { parentId: 'ch_sub', anchorId: 'msg_2' });
  put('ch_orphan', { parentId: 'ch_gone', anchorId: 'msg_3' });
  put('ch_bad', '{not json');
  db.run(`INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('ch_thread', 'human', 'human', ?)`, [T]);
  db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES ('msg_9', 'ch_thread', 1, 'human', 'human', 'hi', ?)`, [T]);
  migrate(db);
  assert.deepEqual(settings('ch_thread'), { parentId: 'ch_top', hiddenFromList: true }, 'under its chat, the rest kept');
  assert.deepEqual(settings('ch_deep'), { parentId: 'ch_top' }, 'beside a sub-chat: one level');
  assert.deepEqual(settings('ch_orphan'), {}, 'its chat is gone: on top');
  assert.deepEqual(settings('ch_sub'), { parentId: 'ch_top' }, 'a sub-chat stays');
  assert.deepEqual(settings('ch_top'), { history: 'full' });
  assert.equal(settings('ch_bad'), '{not json', 'invalid JSON is left alone');
  assert.equal(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM members WHERE conversation_id = 'ch_thread'`)!.n, 1, 'members stay');
  assert.equal(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = 'ch_thread'`)!.n, 1, 'lines stay');
  assert.equal(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM conversations WHERE CASE WHEN json_valid(settings) THEN json_extract(settings, '$.anchorId') IS NOT NULL ELSE 0 END`)!.n, 0);
});
