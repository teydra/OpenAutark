// 23.1.108 D (11.12.2026, Sara's student run on a weak PC with a local Ollama model): a first answer took many minutes,
// and the chat header only said "Working" – a beginner read it as broken. A run on a local model that has said nothing for
// three minutes now says it still works, for how long and why; a cloud model, a short wait or any step keeps its line.
// The runtime marks the run `local` from its account (liveRoute → the dispatcher's activity row).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settings } from '../../../src/ui/lib/store.ts';
import { LOCAL_WAIT_MS, doingText, liveStatus, localWaitText } from '../../../src/ui/chat/live-text.ts';
import { liveRoute } from '../../../src/runtime/agents/turn-attempt.ts';
import { RunningTurns } from '../../../src/runtime/agents/dispatch-runs.ts';
import { groupWakes } from '../../../src/runtime/agents/dispatch-groups.ts';
import type { LiveStatus } from '../../../src/runtime/agents/dispatch-live.ts';
import type { RoutedTurn, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { RuntimeServices, Wake } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const MIN = 60_000;
const ago = (ms: number) => Date.now() - ms;

test('a local model silent for 3 minutes says it still works, for how long and why; the minutes count on', () => {
  settings.value = null;
  assert.equal(LOCAL_WAIT_MS, 3 * MIN);
  assert.equal(doingText({ local: true, startedAt: ago(4 * MIN + 5_000) }), 'Still working · 4 min – local models are slow');
  assert.equal(doingText({ local: true, startedAt: ago(11 * MIN) }), localWaitText(11));
  assert.equal(doingText({ local: true, startedAt: ago(2 * MIN) }), 'Working', 'a short wait stays plain');
  assert.equal(doingText({ startedAt: ago(20 * MIN) }), 'Working', 'a cloud model never says it is slow');
  assert.equal(doingText({ local: true, startedAt: ago(20 * MIN), step: 'Reading rechnung.pdf' }), 'Reading rechnung.pdf', 'a step stays the line');
});

test('the header line: a 1:1 says it as it is, a group after the name', () => {
  settings.value = null;
  const run = { agentId: 'ag_a', local: true as const, startedAt: ago(5 * MIN) };
  assert.equal(liveStatus('ag_a', [run], () => 'Tom'), 'Still working · 5 min – local models are slow');
  assert.equal(liveStatus(undefined, [run], () => 'Tom'), 'Tom: still working · 5 min – local models are slow');
});

test('the route of a turn on a local account carries local; a cloud account does not', () => {
  const turn = (provider: string, baseUrl?: string) => ({
    route: { modelId: 'm', effort: 'medium' }, modelName: 'M', engine: { id: 'compatible' }, model: 'm',
    account: { id: 'acc', provider, ...(baseUrl ? { baseUrl } : {}) },
  }) as unknown as RoutedTurn;
  assert.equal(liveRoute(turn('ollama'), undefined).local, true);
  assert.equal(liveRoute(turn('openrouter', 'http://127.0.0.1:8080/v1'), undefined).local, true, 'any server on this PC');
  assert.equal('local' in liveRoute(turn('openrouter', 'https://openrouter.ai/api/v1'), undefined), false);
});

test('the dispatcher keeps local on the activity row, and a route without it clears it', async () => {
  const services = {
    clock: { now: () => 1_000 }, tasks: { get: () => undefined },
    log: { info() {}, warn() {}, error() {}, debug() {} }, wakes: { done() {}, release() {} },
    runs: { get: () => ({ status: 'running' }), finish() {} },
  } as unknown as RuntimeServices;
  let request!: TurnRequest;
  const live = { awake() {}, emit() {} } as unknown as LiveStatus;
  const turns = new RunningTurns({ services: () => services, executor: { execute: (next: TurnRequest) => { request = next; return new Promise(() => {}); } } }, live, () => {});
  const wake: Wake = { id: 'wk_1', agentId: 'ag_tom', reason: 'message', conversationId: 'cv_a', dueAt: 10, createdAt: 10, attempts: 0 };
  turns.start(services, { id: 'ag_tom' } as Agent, groupWakes([wake])[0]!);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const GEMMA = { model: 'ollama:gemma4:12b', modelName: 'gemma4:12b', effort: 'medium', engine: 'compatible' } as const;
  request.onRoute?.({ ...GEMMA, local: true });
  assert.equal(turns.activity()[0]!.local, true);
  request.onRoute?.(GEMMA); // a failover to a cloud model on the same engine
  assert.equal('local' in turns.activity()[0]!, false);
});
