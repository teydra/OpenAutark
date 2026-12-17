// context.restore of a result with several text parts (research 47 F, 16.12.2026): the registry stores only the large parts
// aside, so a restore must not replace the whole answer with them.
// Owns: this check, over the registry's last step (finalizeOutput), the journal and originalItem. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { originalItem } from '../../../src/runtime/context/items.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { journalResult } from '../../../src/runtime/tools/journal.ts';
import { finalizeOutput } from '../../../src/runtime/tools/outputs.ts';
import { ManualClock } from '../fakes.ts';
import { memoryDb, recordingBus } from '../store/helpers.ts';

const AGENT = 'ag_ava';

test('context.restore: the small text before and after a large part comes back with it, in order', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'restore-parts-'));
  const db = memoryDb();
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Ava', '{}', 'human', 0, 0)`, [AGENT]);
  const clock = new ManualClock(Date.UTC(2026, 11, 16, 10));
  const runs = new Journal({ db, clock, bus: recordingBus().bus });
  const files = {
    put: async (data: Uint8Array) => {
      const id = createHash('sha256').update(data).digest('hex');
      writeFileSync(path.join(dir, id), data);
      return { id };
    },
    path: (id: string) => path.join(dir, id),
  };
  const services = {
    db, clock, runs, files, secrets: { redact: (value: string) => value },
    chats: { message: () => undefined }, log: { warn(message: string) { throw new Error(message); } },
  } as unknown as RuntimeServices;
  runs.start({ id: 'run_1', agentId: AGENT, trigger: 'manual' });
  runs.item('run_1', { kind: 'tool_call', name: 'check', data: { callId: 'mix', args: '{}' } });
  const parts = ['Preface: two builds ran.', `Log start\n${'a long line of the log\n'.repeat(1500)}Log end`, 'Conclusion: the second one failed.'];
  const { output, blobIds } = await finalizeOutput({ content: parts.map((text) => ({ type: 'text' as const, text })) }, services, 'check');
  journalResult(services, 'run_1', 'check', 'mix', 'mix', output, blobIds);
  await runs.settled();

  const restored = originalItem(services, AGENT, runs.items('run_1').at(-1)!.id) ?? '';
  const at = ['Preface: two builds ran.', 'Log start', 'Log end', 'Conclusion: the second one failed.'].map((words) => restored.indexOf(words));
  assert.ok(at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])), `every part, in order: ${at}`);
  const stored = /files\.read path: ("[^"]+")/.exec(restored);
  assert.equal(readFileSync(JSON.parse(stored![1]) as string, 'utf8'), parts.join('\n'), 'the file to read on in is the whole answer, uncut');
});
