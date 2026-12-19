// 16.12.2026 (owner: "sie ist sie selbst, deswegen darf sie sich selbst die Entscheidungen treffen"): a person's model pick is
// one line to the agent – into its running turn, else a new turn – and only an engine that does not come up switches without it.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { askModel, dropAsk, pendingAsk, withdrawAsk } from '../../../src/runtime/agents/model-ask.ts';
import { AccountServiceImpl, type AccountServiceDeps } from '../../../src/runtime/accounts/service.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import type { RouteRequest, WakeRequest } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import { goneError } from '../../../src/runtime/engines/http/common.ts';
import { account } from '../models/harness.ts';
import { setup } from './fixture.ts';

const OPUS = 'claude:claude-opus-5-5';
const SONNET = 'claude:claude-sonnet-5-5';

function asking(running?: { runId: string; split?: unknown }) {
  const h = setup();
  const wakes: WakeRequest[] = [];
  const told: Array<[string, string, string]> = [];
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log = (message: string, data?: Record<string, unknown>) => { lines.push({ message, data }); };
  Object.assign(h.services, {
    wakes: { wake: (request: WakeRequest) => { wakes.push(request); } },
    dispatcher: {
      activity: () => (running ? [{ agentId: h.tom.id, ...running }] : []),
      tell: async (agentId: string, runId: string, text: string) => { told.push([agentId, runId, text]); },
    },
    log: { debug: log, info: log, warn: log, error: log },
  });
  return { ...h, wakes, told, lines };
}

test('an idle agent is woken with one line: who, which model, their words, and how to switch', () => {
  const h = asking();
  askModel(h.services, h.tom.id, { modelId: SONNET, by: 'Stanislaus', text: 'cheaper for this' });
  assert.equal(h.wakes.length, 1);
  assert.equal(h.wakes[0].agentId, h.tom.id);
  assert.equal(h.wakes[0].reason, 'manual');
  assert.equal(h.wakes[0].note, `Stanislaus asks me to switch to ${SONNET}: "cheaper for this". My call: models.set {model: "${SONNET}", now: true} switches; if I keep my model, I tell Stanislaus why in one line.`);
  assert.deepEqual(pendingAsk(h.services, h.tom.id), { modelId: SONNET, by: 'Stanislaus', at: h.services.clock.now(), text: 'cheaper for this' });
  assert.equal(h.tom.modelPolicy?.pin, undefined, 'no pin is written');
});

test('a running main turn hears the line inside it – no second turn; a running part is not the agent', async () => {
  const h = asking({ runId: 'run_main' });
  askModel(h.services, h.tom.id, { modelId: SONNET, by: 'Stanislaus' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(h.told.map(([agentId, runId]) => [agentId, runId]), [[h.tom.id, 'run_main']]);
  assert.match(h.told[0][2], /^Stanislaus asks me to switch to claude:claude-sonnet-5-5\. My call/);
  assert.equal(h.wakes.length, 0);
  const part = asking({ runId: 'run_part', split: { groupId: 'g' } });
  askModel(part.services, part.tom.id, { modelId: SONNET, by: 'Stanislaus' });
  assert.equal(part.told.length, 0);
  assert.equal(part.wakes.length, 1, 'a part runs: the agent itself gets a new turn');
});

test('the ask ends when the agent answered: model.set, or a turn begun after it that ended well', () => {
  const h = asking();
  askModel(h.services, h.tom.id, { modelId: SONNET, by: 'Stanislaus' });
  const at = pendingAsk(h.services, h.tom.id)!.at;
  dropAsk(h.services, h.tom.id, at - 1);
  assert.ok(pendingAsk(h.services, h.tom.id), 'a turn begun before the ask did not read it');
  dropAsk(h.services, h.tom.id, at);
  assert.equal(pendingAsk(h.services, h.tom.id), undefined);
  askModel(h.services, h.tom.id, { modelId: SONNET, by: 'Stanislaus' });
  dropAsk(h.services, h.tom.id);
  assert.equal(pendingAsk(h.services, h.tom.id), undefined, 'model.set: always');
});

test('a pick set without the agent withdraws the older ask and the turn that would tell it; its other turns stay', () => {
  const h = asking();
  const queue = new WakeQueueImpl({ db: h.db, clock: h.clock });
  Object.assign(h.services, { wakes: queue });
  queue.wake({ agentId: h.tom.id, reason: 'manual', note: 'other work', coalesceKey: 'other' });
  askModel(h.services, h.tom.id, { modelId: SONNET, by: 'Stanislaus' });
  assert.equal(queue.hasKey(h.tom.id, `model-ask:${h.tom.id}`), true);
  withdrawAsk(h.services, h.tom.id);
  assert.equal(pendingAsk(h.services, h.tom.id), undefined);
  assert.equal(queue.hasKey(h.tom.id, `model-ask:${h.tom.id}`), false);
  assert.deepEqual(queue.list(h.tom.id).map((wake) => wake.note), ['other work']);
});

/** The router follows the agent's start model (pin) unless it is left out, like the real one. */
function engineDown(down: 'route' | 'engine') {
  const h = asking();
  const unused = () => { throw new Error('not used in this test'); };
  const service = new AccountServiceImpl({
    db: h.db, bus: h.bus, clock: h.clock, paths: { accounts: 'accounts' }, engines: unused,
    finder: {} as AccountServiceDeps['finder'], supervisor: {} as AccountServiceDeps['supervisor'], secrets: {} as AccountServiceDeps['secrets'],
  });
  new AccountRepo(h.db).save(account('acc_1', 'claude', { label: 'Only key', priority: 0, createdAt: h.clock.now() }));
  const ran: string[] = [];
  h.state.script = async (input) => { ran.push(input.model); return input.model === 'claude-opus-5-5' ? { text: '', stop: 'error', error: goneError() } : { text: 'Done.', stop: 'done' }; };
  Object.assign(h.services, {
    accounts: service,
    router: {
      route: async (request: RouteRequest) => {
        const pin = request.agent.modelPolicy?.pin;
        if (down === 'route' && pin !== SONNET) throw new WorkforceError('unavailable', 'The engine did not start.');
        const modelId = [pin, OPUS, SONNET].find((id) => id && !request.exclude?.includes(id))!;
        return { ...h.route, modelId, accountId: 'acc_1' };
      },
    },
  });
  const org = h.org as typeof h.org & { update(id: string, patch: Partial<Agent>): Agent };
  org.update = (id, patch) => { const next = { ...h.org.get(id)!, ...patch }; h.org.agents.set(id, next); return next; };
  org.update(h.tom.id, { modelPolicy: { pin: OPUS } });
  return { ...h, ran, run: () => new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_1' })) };
}

for (const down of ['route', 'engine'] as const) {
  test(`the engine does not come up (${down}): the asked model is taken without the agent, with one log line, and the turn answers`, async () => {
    const h = engineDown(down);
    askModel(h.services, h.tom.id, { modelId: SONNET, by: 'Stanislaus' });
    const outcome = await h.run();
    assert.equal(outcome.status, 'done');
    assert.deepEqual(h.ran, down === 'route' ? ['claude-sonnet-5-5'] : ['claude-opus-5-5', 'claude-sonnet-5-5']);
    assert.deepEqual(h.org.get(h.tom.id)?.modelPolicy, { pin: SONNET, pinBy: { name: 'Stanislaus', at: h.services.clock.now() } });
    const switched = h.lines.filter((line) => line.message.startsWith('engine did not start'));
    assert.equal(switched.length, 1);
    assert.equal(switched[0].message, `engine did not start – switched to ${SONNET}, the model Stanislaus asked for`);
    assert.deepEqual([switched[0].data?.from, switched[0].data?.to], [OPUS, SONNET]);
    assert.equal(pendingAsk(h.services, h.tom.id), undefined, 'done once');
  });
}

test('without an ask an engine that does not start fails the turn as before; the pin stays', async () => {
  const h = engineDown('route');
  const outcome = await h.run();
  assert.notEqual(outcome.status, 'done');
  assert.equal(h.org.get(h.tom.id)?.modelPolicy?.pin, OPUS);
  assert.equal(h.lines.filter((line) => line.message.startsWith('engine did not start')).length, 0);
});
