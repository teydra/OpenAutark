// 16.1.16: in the running app the full text of a long tool answer is stored as an output (compose/services.ts keepOutput):
// marked for its journal row, outside the media library, removed in the quiet round before the trace goes. The rule itself: output-cleanup.test.ts.
// Owns: this assertion only. Never: writes outside its temp folder.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createNodeHost } from '../../../src/runtime/host-node.ts';
import { createRuntime } from '../../../src/runtime/main.ts';
import { outputsKnown } from '../../../src/runtime/files/tool-outputs.ts';
import type { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import type { Journal } from '../../../src/runtime/runs/journal.ts';

test('the running app stores a long answer outside the media library and cleans both output and trace after a turn', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-output-compose-'));
  const options = { dataDir: dir, resourcesDir: dir, workspaceDir: path.join(dir, 'workspace'), staticDir: dir, version: 'test', launchToken: 'test', fakeEngine: true, peer: 'off' as const };
  const runtime = await createRuntime({ ...options, host: createNodeHost(options) });
  t.after(async () => {
    await runtime.shutdown('quit');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const { db, files, runs } = runtime.services;
  runs.start({ id: 'run_1', agentId: 'ag_a', trigger: 'message' });
  const item = runs.item('run_1', { kind: 'tool_result', name: 'Bash', data: { callId: 'c', output: 'y'.repeat(5_000) } });
  await (runs as unknown as Journal).settled();
  assert.deepEqual(db.all('SELECT f.name, o.item_id AS item FROM tool_outputs o JOIN files f ON f.id = o.file_id').map((row) => ({ ...row })), [{ name: 'Bash-output.txt', item: item.id }]);
  const note = await files.put(new TextEncoder().encode('a file'), 'a.txt', 'text/plain');
  assert.deepEqual(db.all('SELECT file_id AS id FROM media').map((row) => ({ ...row })), [{ id: note.id }], 'only the file somebody made');
  // Age that answer past both limits and outside the agent's recent context. Only the real end event below starts a round.
  const { id } = db.get<{ id: string }>('SELECT file_id AS id FROM tool_outputs WHERE item_id = ?', [item.id])!;
  const old = Date.now() - 40 * 86_400_000;
  db.run('UPDATE tool_outputs SET at = ? WHERE file_id = ?', [old, id]);
  db.run('UPDATE run_items SET created_at = ? WHERE id = ?', [old, item.id]);
  for (let i = 0; i < 60; i++) db.run(
    "INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at) VALUES (?, 'ag_a', 'message', 'done', ?, ?)",
    ['run_recent_' + i, old + i + 1, old + i + 1]);
  db.run('UPDATE runs SET started_at = ? WHERE id = ?', [old, 'run_1']); // the end of a turn never moves its start
  // Nothing goes before the notes were read. The app does that by itself after its start: wait for the end of it, not for a time.
  const { knowledge, rootWatcher } = runtime.services as typeof runtime.services & { knowledge: KnowledgeStore };
  for (let tries = 0; !knowledge.notesKnown() && tries < 1000; tries++) {
    rootWatcher!.flush('memory');
    await knowledge.notesSettled();
    await new Promise<void>((resolve) => { setImmediate(resolve); });
  }
  assert.ok(knowledge.notesKnown(), 'the running app has read its notes');
  assert.ok(files.get(id) && existsSync(files.path(id)));
  runs.finish('run_1', { endedAt: old });
  await runtime.services.dataLifecycle!.settled();
  assert.ok(outputsKnown(db), 'the journal was read');
  assert.equal(files.get(id), undefined, 'the output card went');
  assert.equal(existsSync(files.path(id)), false, 'the bytes went');
  assert.equal(db.get('SELECT 1 FROM run_items WHERE id = ?', [item.id]), undefined, 'the trace went');
  assert.ok(runs.get('run_1') && files.get(note.id) && existsSync(files.path(note.id)), 'the turn and a regular file stay');
});
