// task_k9mr7ep1 (Konrad 02.12.2026): deleting a chat also clears its one-ask marker of the title model
// (kv ns chat.title-ask, key = chat id; src/runtime/chat/title-fallback.ts), and no other chat's marker.
// Owns: this assertion only. Never: a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { TITLE_ASK_NS } from '../../../src/runtime/chat/title-fallback.ts';
import { agent, center } from '../task-center/fixture.ts';

test('removing a chat removes its title-ask marker and keeps the others', () => {
  const h = center({ spaces: [{ id: 'sp_co', name: 'Company', kind: 'company' as const, sort: 0, createdAt: 0 }] });
  h.org.add(agent('ag_lea', 'Lea', { role: 'Web developer', createdAt: 1 }));
  const gone = h.chats.create({ agentIds: ['ag_lea'], humans: true, createdBy: HUMAN_ID });
  const kept = h.chats.create({ agentIds: ['ag_lea'], humans: true, createdBy: HUMAN_ID });
  for (const id of [gone.id, kept.id]) h.s.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', [TITLE_ASK_NS, id, '1', 1]);
  h.chats.remove(gone.id);
  const keys = h.s.db.all<{ key: string }>('SELECT key FROM kv WHERE ns = ?', [TITLE_ASK_NS]).map((row) => row.key);
  assert.deepEqual(keys, [kept.id]);
});
