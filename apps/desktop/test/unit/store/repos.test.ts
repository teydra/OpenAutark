import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { SpaceRepo } from '../../../src/runtime/store/spaces.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { RunItemRepo, RunRepo } from '../../../src/runtime/store/runs.ts';
import { FeedbackRepo } from '../../../src/runtime/store/feedback.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { memoryDb } from './helpers.ts';

test('agent rows round-trip including JSON columns and optional fields', () => {
  const db = memoryDb();
  const repo = new AgentRepo(db);
  const agent: Agent = {
    id: 'ag_1', name: 'Mara', role: 'Web developer', avatar: { kind: 'initials', value: 'M', color: 3 },
    mode: 'web', skills: ['a', 'b'], modelPolicy: { effort: 'high' },
    status: 'idle', createdBy: 'human', createdAt: 1, updatedAt: 2,
  };
  repo.save(agent);
  assert.deepEqual(repo.get('ag_1'), agent);
  repo.save({ ...agent, team: 'Web', updatedAt: 3 });
  assert.equal(repo.get('ag_1')?.team, 'Web');
  assert.equal(repo.count(), 1);
  repo.save({ ...agent, status: 'paused', updatedAt: 4 });
  assert.equal(repo.get('ag_1')?.status, 'paused');
  // A per-step status an older version left reads as 'idle' (whether an agent works is never stored), its note not at all.
  db.run(`UPDATE agents SET status = 'working', status_note = 'deploying' WHERE id = 'ag_1'`);
  assert.equal(repo.get('ag_1')?.status, 'idle');
  assert.equal('statusNote' in repo.get('ag_1')!, false);
  repo.save({ ...agent, archivedAt: 5 });
  assert.equal(repo.list().length, 0);
  assert.equal(repo.list(true).length, 1);
});

test('spaces and kv rows', () => {
  const db = memoryDb();
  const spaces = new SpaceRepo(db);
  spaces.upsert({ id: 'sp_1', name: 'Company', kind: 'company', sort: 0, createdAt: 1 });
  assert.deepEqual(spaces.list(), [{ id: 'sp_1', name: 'Company', kind: 'company', sort: 0, createdAt: 1 }]);
  assert.equal(spaces.maxSort(), 0);

  const kv = new KvRepo(db);
  kv.set('legacy', 'connections', [{ id: 'openai' }], 1);
  assert.deepEqual(kv.get('legacy', 'connections'), [{ id: 'openai' }]);
  assert.equal(kv.list('legacy').length, 1);
  assert.ok(kv.delete('legacy', 'connections'));
  assert.equal(kv.get('legacy', 'connections'), undefined);
});

test('files keep the first metadata and distinguish "not extracted" from "no text"', () => {
  const repo = new FileRepo(memoryDb());
  const id = 'a'.repeat(64);
  repo.insert({ id, name: 'a.txt', mime: 'text/plain', size: 3, createdAt: 1 });
  repo.insert({ id, name: 'other.txt', mime: 'text/plain', size: 3, createdAt: 2 });
  assert.equal(repo.get(id)?.name, 'a.txt');
  assert.equal(repo.cachedText(id), undefined);
  repo.setText(id, '');
  assert.equal(repo.cachedText(id), '');
  repo.setText(id, 'x'.repeat(1000));
  assert.equal(repo.get(id)?.textPreview?.length, 400);
});

test('runs and run items; idempotency key is unique', () => {
  const db = memoryDb();
  const runs = new RunRepo(db);
  const items = new RunItemRepo(db);
  runs.save({ id: 'run_1', agentId: 'ag_1', trigger: 'message', status: 'running', startedAt: 1, route: { reason: 'pin', by: 'rules', category: 'chat' } });
  assert.deepEqual(runs.get('run_1')?.route, { reason: 'pin', by: 'rules', category: 'chat' });
  items.insert({ id: 'ri_1', runId: 'run_1', seq: 1, kind: 'effect', data: { a: 1 }, effectStatus: 'pending', idemKey: 'k1', createdAt: 1 });
  assert.throws(() => items.insert({ id: 'ri_2', runId: 'run_1', seq: 2, kind: 'effect', data: {}, idemKey: 'k1', createdAt: 1 }));
  assert.equal(items.nextSeq('run_1'), 2);
  assert.equal(items.byIdemKey('k1')?.id, 'ri_1');
  assert.deepEqual(runs.interruptRunning(9), ['run_1']);
  assert.equal(runs.get('run_1')?.status, 'interrupted');
  assert.equal(items.markPendingUnknown().length, 1);
  assert.equal(items.get('ri_1')?.effectStatus, 'unknown');
});

test('a run keeps its cached tokens, cache writes, model calls and where its effort came from, also over a later save of the read run', () => {
  const runs = new RunRepo(memoryDb());
  runs.save({ id: 'run_1', agentId: 'ag_tom', trigger: 'message', status: 'running' });
  const fresh = runs.get('run_1')!;
  assert.deepEqual([fresh.cachedTokens, fresh.cacheWriteTokens, fresh.modelCalls], [undefined, undefined, undefined], 'no report: none stored');
  runs.save({ ...fresh, status: 'done', inputTokens: 1_009_000, cachedTokens: 900_000, cacheWriteTokens: 100_000, outputTokens: 640, modelCalls: 7,
    route: { reason: 'test', by: 'rules', category: 'chat', effortBy: 'agent' } });
  const read = runs.get('run_1')!;
  assert.deepEqual([read.inputTokens, read.cachedTokens, read.cacheWriteTokens, read.outputTokens, read.modelCalls], [1_009_000, 900_000, 100_000, 640, 7]);
  assert.equal(read.route?.effortBy, 'agent');
  runs.save(read); // the journal's finish saves the merged run: the values stay
  assert.deepEqual(runs.get('run_1'), read);
});

test('feedback rows', () => {
  const db = memoryDb();
  const feedback = new FeedbackRepo(db);
  feedback.save({ id: 'fb_1', kind: 'bug', text: 'Broken', author: 'human', context: { version: '0.2.0', os: 'win32' }, status: 'local', createdAt: 1 });
  feedback.save({ ...feedback.get('fb_1')!, status: 'sent', sentAt: 2 });
  assert.equal(feedback.list()[0].status, 'sent');
});
