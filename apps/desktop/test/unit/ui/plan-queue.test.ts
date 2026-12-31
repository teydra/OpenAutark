// Several plans picked at once (feedback 30.12.2026): each gets its turn, and a second pick never cancels the first one's sign-in.
// Owns: the order of plan-queue.ts and what a tile says while its plan waits (planTileTurn). Never: a flow's steps (plan-setup.test.ts), a real CLI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planQueue } from '../../../src/ui/onboarding/plan-queue.ts';
import { planTileBusy, planTileTurn, type PlanFlowState } from '../../../src/ui/onboarding/plan-status.ts';
import type { PlanProvider, PlanResult, PlanView } from '../../../src/ui/onboarding/plan-setup.ts';

const flush = () => new Promise((resolve) => setImmediate(resolve));
type Fake = { provider: PlanProvider; cancelled: boolean; show(view: Partial<PlanView>): void; end(result: PlanResult): Promise<unknown> };

function harness() {
  const state: { value: PlanFlowState } = { value: { running: null } };
  const flows: Fake[] = [];
  let finished = 0;
  const queue = planQueue({
    state,
    finished: () => { finished += 1; },
    start: (provider, show) => {
      let settle!: (result: PlanResult) => void;
      const done = new Promise<PlanResult>((resolve) => { settle = resolve; });
      const flow: Fake = {
        provider, cancelled: false,
        show: (view) => show({ provider, step: 'install', text: `${provider} step`, ...view } as PlanView),
        end: (result) => { settle(result); return flush(); },
      };
      flows.push(flow);
      flow.show({});
      return { done, again: () => Promise.resolve(provider), cancel: () => { flow.cancelled = true; settle({ ok: false, reason: 'cancelled' } as PlanResult); } };
    },
  });
  return { state, flows, queue, started: () => flows.map((flow) => flow.provider), finished: () => finished };
}
const ok = (accountId: string) => ({ ok: true, accountId }) as PlanResult;
const refused = { ok: false, reason: 'install', message: 'no Codex' } as PlanResult;
const browser: Partial<PlanView> = { step: 'sign-in', browser: true };

test('plans picked while one installs wait their turn, each starts once, and none is cancelled', async () => {
  const h = harness();
  h.queue.pick('codex');
  h.queue.pick('claude');
  h.queue.pick('claude');
  h.queue.pick('codex');
  h.queue.pick('antigravity');
  assert.deepEqual(h.started(), ['codex'], 'one program installs at a time; repeated presses start nothing');
  assert.deepEqual(h.state.value.queued, ['claude', 'antigravity']);
  assert.deepEqual(['codex', 'claude', 'grok-cli'].map((tile) => planTileTurn(h.state.value, tile)), [undefined, 'next', undefined]);
  await h.flows[0].end(ok('a'));
  assert.deepEqual([h.started(), h.state.value.running, h.state.value.queued], [['codex', 'claude'], 'claude', ['antigravity']]);
  await h.flows[1].end(ok('b'));
  await h.flows[2].end(ok('c'));
  assert.deepEqual([h.started(), h.state.value.running, h.finished()], [['codex', 'claude', 'antigravity'], null, 3]);
  assert.deepEqual(h.flows.map((flow) => flow.cancelled), [false, false, false]);
});

test('a pick while the running plan waits for its browser starts at once, and that sign-in goes on beside it', async () => {
  const h = harness();
  h.queue.pick('codex');
  h.queue.pick('claude');
  h.flows[0].show(browser);
  assert.equal(planTileTurn(h.state.value, 'claude'), 'now', 'the waiting plan need not wait for the browser');
  h.queue.pick('claude');
  assert.deepEqual([h.started(), h.flows[0].cancelled, h.state.value.queued], [['codex', 'claude'], false, []]);
  h.flows[0].show({ text: 'late' });
  assert.equal(h.state.value.view?.provider, 'claude', 'the one beside it no longer writes the line');
  await h.flows[0].end(ok('a'));
  assert.deepEqual([h.finished(), h.state.value.running], [1, 'claude'], 'its finished sign-in is scanned, the running one stays');
  await h.flows[1].end(ok('b'));
  assert.deepEqual([h.state.value.running, h.finished(), h.started().length], [null, 2, 2]);
});

test('the same plan pressed in its browser wait opens one fresh sign-in, whether it runs or stands aside', async () => {
  const h = harness();
  h.queue.pick('codex');
  h.flows[0].show(browser);
  h.queue.pick('codex');
  await flush();
  assert.deepEqual([h.started(), h.flows[0].cancelled, h.state.value.running, h.finished()], [['codex', 'codex'], true, 'codex', 0]);
  h.flows[1].show(browser);
  h.queue.pick('claude');
  h.flows[2].show(browser);
  h.queue.pick('codex');
  await flush();
  assert.deepEqual([h.started().length, h.flows[1].cancelled, h.flows[2].cancelled], [4, true, false], 'never two waits for one plan');
});

test('a refusal lets the next plan start and is shown once all had their turn', async () => {
  const h = harness();
  h.queue.pick('codex');
  h.queue.pick('claude');
  h.flows[0].show({ step: 'done', tone: 'error', text: 'no Codex' });
  await h.flows[0].end(refused);
  assert.equal(h.state.value.running, 'claude');
  await h.flows[1].end(ok('b'));
  assert.deepEqual([h.state.value.running, h.state.value.view?.text, h.state.value.queued], [null, 'no Codex', undefined]);
  h.queue.pick('codex');
  await h.flows[2].end(ok('a'));
  assert.notEqual(h.state.value.view?.text, 'no Codex', 'a new try clears the old refusal');
});

test('a waiting tile is not busy itself: only the running one is', () => {
  const flow: PlanFlowState = { running: 'codex', queued: ['claude'] };
  assert.deepEqual([planTileBusy(flow, 'codex'), planTileBusy(flow, 'claude')], [true, false]);
  assert.equal(planTileTurn({ running: null, queued: ['claude'] }, 'claude'), undefined);
});
