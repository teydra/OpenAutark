// A split part's model choice (agents/split-turn.ts planSplit): it starts on the model its origin is on and, from its second
// turn on, stays on its own session's; a named model and effort come from the part. Split runs never feed another scope's
// recaps (context/recent-actions.ts – also when many split runs fill the journal). Pure functions with small fakes.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchedFrom } from '../../../src/runtime/agents/route-line.ts';
import { planSplit } from '../../../src/runtime/agents/split-turn.ts';
import { recentActions } from '../../../src/runtime/context/recent-actions.ts';
import type { Run, RunItem } from '../../../src/shared/model/runs.ts';

const log = { debug() {}, info() {}, warn() {}, error() {} };

test("decision 10 (real run 18.11.2026): a part of a turn that waits for it starts on its origin's model, which only the origin's session names yet", () => {
  // The waiting parent run is still running: its row has no model (runs get it when they end). Its session on the parent
  // thread is on Terra. Before the fix the part asked for no model, and the router gave it the kind's default (Sonnet).
  const session = { agent_id: 'ag_tes', conversation_id: 'main', engine: 'codex', account_id: 'acc_1', session_ref: 'thr_1', cursor_seq: 0, generation: 1,
    context_tokens: 18_000, context_window: 475_000, model: 'codex:gpt-6.1-terra', prompt_key: null, mode: null, updated_at: 0 };
  const db = { get: (sql: string, params: unknown[]) => (params[1] === 'main' ? (sql.startsWith('SELECT engine') ? { engine: 'codex' } : session) : undefined) };
  const services = { org: { get: () => ({ id: 'ag_tes', name: 'Tessa', mode: 'general' }) }, runs: { get: () => ({ id: 'run_parent', status: 'running' }) }, log, clock: { now: () => 0 }, db } as never;
  const split = { splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 2, title: 'A', parentRunId: 'run_parent', parentThread: 'main', context: 'fork' as const, firstTurn: true, effort: 'low' as const };
  const plan = planSplit(services, { agentId: 'ag_tes', runId: 'run_s', reason: 'split', notes: [], split } as never, () => ({ key: 'general' }) as never);
  assert.deepEqual([plan?.on, plan?.effort], ['codex:gpt-6.1-terra', 'low']);
});

test('B-083: a part\'s temperature goes on its plan like a model.set request\'s; without one the plan has none', () => {
  const services = { org: { get: () => ({ id: 'ag_ava', name: 'Ava', mode: 'general' }) }, runs: { get: () => ({ model: 'claude:opus', effort: 'high' }) }, log, clock: { now: () => 0 }, db: { get: () => undefined } } as never; // db: no session of the part yet
  const split = { splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 2, title: 'A', parentRunId: 'run_parent', parentThread: 'ch_1', context: 'fork' as const, firstTurn: true };
  const request = (temperature?: number) => ({ agentId: 'ag_ava', runId: 'run_s', reason: 'split', notes: [], split: { ...split, ...(temperature !== undefined ? { temperature } : {}) } }) as never;
  const mode = () => ({ key: 'general' }) as never;
  assert.equal(planSplit(services, request(0.3), mode)?.temperature, 0.3);
  assert.equal(planSplit(services, request(0), mode)?.temperature, 0, 'zero is a temperature too');
  assert.equal('temperature' in (planSplit(services, request(), mode) ?? {}), false);
  assert.deepEqual([planSplit(services, request(), mode)?.on, planSplit(services, request(), mode)?.effort], ['claude:opus', 'high'], 'the origin\'s model and effort');
});

test('the main part\'s last turn is its own, however many turns a part had since', () => {
  const own = { id: 'run_own', model: 'claude:opus', effort: 'high', status: 'done', startedAt: 1 };
  const crowd = Array.from({ length: 400 }, (_, i) => ({ id: `run_${i}`, splitId: 'sp_1', model: 'claude:haiku', effort: 'low', status: 'done', startedAt: 2 + i }));
  const runs = { list: (_agentId: string, limit: number) => [...crowd, own].slice(0, limit), listTopLevel: (_agentId: string, limit: number) => [own].slice(0, limit) };
  assert.deepEqual(switchedFrom({ runs, log } as never, { agent: { id: 'ag_tom' } } as never), { modelId: 'claude:opus', effort: 'high', at: 1 });
});

test('split runs never feed another scope\'s recap', () => {
  const run = (id: string, patch: Partial<Run>): Run => ({ id, agentId: 'ag_tom', trigger: 'message', status: 'done', startedAt: 1, ...patch } as Run);
  const call = (runId: string): RunItem => ({ id: `ri_${runId}`, runId, seq: 1, kind: 'tool_call', name: 'files.read', data: { callId: 'c1', args: 'notes.md', own: true }, effectStatus: 'none', createdAt: 5 } as RunItem);
  const journal = [
    run('run_split_failed', { status: 'failed', splitId: 'sp_1', origin: { source: 'mail:inbox' } as never }),
    run('run_mail_failed', { status: 'failed', origin: { source: 'mail:inbox' } as never }),
  ];
  const s = { runs: { list: () => journal, items: (runId: string) => [call(runId)], get: () => undefined }, secrets: { redact: (text: string) => text } } as never;
  assert.deepEqual(recentActions(s, { agentId: 'ag_tom', source: 'mail:inbox' }).map((action) => action.runId), ['run_mail_failed'], 'the source scope leaves the split out');
  assert.deepEqual(recentActions(s, { agentId: 'ag_tom', splitId: 'sp_1' }).map((action) => action.runId), ['run_split_failed'], 'a split sees only its own runs');

  // A group's many split runs never push the agent's own unfinished run out of the recap window.
  const crowd = Array.from({ length: 40 }, (_, i) => run(`run_part_${i}`, { status: 'failed', splitId: `sp_${i}` }));
  const own = run('run_own_cut', { status: 'interrupted', conversationId: 'ch_1' });
  const journal2 = {
    list: (_agentId: string, limit: number) => [...crowd, own].slice(0, limit),
    listTopLevel: (_agentId: string, limit: number) => [own].slice(0, limit),
    listBySplit: (ids: readonly string[]) => crowd.filter((item) => ids.includes(item.splitId!)),
    items: (runId: string) => [call(runId)], get: () => undefined,
  };
  const s2 = { runs: journal2, secrets: { redact: (text: string) => text } } as never;
  assert.deepEqual(recentActions(s2, { agentId: 'ag_tom', conversationId: 'ch_1' }).map((action) => action.runId), ['run_own_cut']);
  assert.deepEqual(recentActions(s2, { agentId: 'ag_tom', splitId: 'sp_7' }).map((action) => action.runId), ['run_part_7']);
});
