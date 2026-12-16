// A 'fork' part forks its parent's session only while that session is within the size a session may carry (agents/compact.ts,
// with the window the engine reported for the worker's model, else the catalog's); past it the part starts from text.
// Owns: these checks. Never: a real engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { applyFold, HARD_TOKENS } from '../../../src/runtime/agents/compact.ts';
import { seedSplitSession } from '../../../src/runtime/splits/fork.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { Account, RouteDecision } from '../../../src/shared/model/providers.ts';
import type { SplitTurn } from '../../../src/shared/model/splits.ts';
import { CHAT, HANDOVER, PARENT, T, world } from './fixture.ts';

/** A handover long enough for the compact guard (at least 200 characters). */
const HANDOVER = 'Check the release notes. ' + 'The goal, what is done, what is open and what comes next stay in this handover so the part can go on. '.repeat(2);

const LIMIT = "native: the parent session exceeds the worker model's limit";

/** A 'fork' part of Ava's codex/acc_1 turn whose session held `parentTokens`; the worker runs `modelId` on Codex. */
async function seedOn(modelId: string, parentTokens: number, setup: { reported?: number; catalog?: number } = {}) {
  const w = world();
  applyFold(w.db, 'ag_ava', CHAT, { handover: HANDOVER }, [], T);
  w.runs.finish(PARENT, { status: 'done', endedAt: T, engine: 'codex', accountId: 'acc_1', model: 'codex:gpt-6.1-sol' });
  Object.assign(w.services, {
    catalog: { get: (id: string) => (id === modelId && setup.catalog ? { id, caps: { contextTokens: setup.catalog } } : undefined), list: () => [] },
  });
  // Another agent's thread on the same model: the window Codex reported there.
  if (setup.reported) {
    new SessionStore(w.db).save({ agentId: 'ag_ben', conversationId: 'task:other', engine: 'codex', accountId: 'acc_2', ref: 'thr_ben', generation: 1,
      cursorSeq: 0, model: modelId, contextWindow: setup.reported, updatedAt: T - 60_000 });
  }
  const split: SplitTurn = {
    splitId: 'spl_w', groupId: 'sgr_w', idx: 1, of: 1, title: 'Repair run', parentRunId: PARENT, parentThread: CHAT, parentConversationId: CHAT,
    context: 'fork', firstTurn: true, parentSession: { engine: 'codex', accountId: 'acc_1', ref: 'thr_parent', contextTokens: parentTokens },
  };
  const forks: string[] = [];
  const engine = { id: 'codex', caps: { fork: true }, async fork(input: { parentRef: string }) { forks.push(input.parentRef); return { ref: 'thr_fork' }; } } as unknown as Engine;
  const result = await seedSplitSession(w.services, {
    plan: { agent: { id: 'ag_ava' } } as unknown as TurnPlan, split,
    route: { route: { modelId } as RouteDecision, engine, account: { id: 'acc_1' } as Account, model: modelId.split(':')[1], effort: 'medium' },
    cwd: 'C:/work/repo', runId: 'run_w',
  });
  return { result, forks };
}

test('a parent session within the size a session may carry is forked natively', async () => {
  const { result, forks } = await seedOn('codex:gpt-6.1-terra', HARD_TOKENS, { reported: 475_000 });
  assert.equal(result.how, 'native');
  assert.equal(result.fellBack, undefined);
  assert.deepEqual(forks, ['thr_parent']);
});

test('a parent past the hard limit starts from the text seed, however large the window', async () => {
  const { result, forks } = await seedOn('codex:gpt-6.1-sol', HARD_TOKENS + 1, { catalog: 1_050_000 });
  assert.equal(result.how, 'text');
  assert.deepEqual(result.fellBack, [LIMIT]);
  assert.match(result.inputPrefix ?? '', /Check the release notes\./);
  assert.deepEqual(forks, []);
});

test('a small window lowers the limit: the window the engine reported beats the catalog', async () => {
  assert.equal((await seedOn('codex:gpt-6-luna', 45_000, { reported: 50_000, catalog: 1_050_000 })).result.how, 'text');
  assert.equal((await seedOn('codex:gpt-6-luna', 45_000, { catalog: 1_050_000 })).result.how, 'native');
});
