// 11.12.2026 (3.4.24 proof on 0.3.52): a model the provider says is gone for the account ("no longer available to new users") fails
// over in the same turn to the account's next model – never the same refused model again, and not "no other account": the account
// is the only one, the model alone stays out of the route. Same fixtures as turn-failover-chain.test.ts.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { AccountServiceImpl, type AccountServiceDeps } from '../../../src/runtime/accounts/service.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { goneError } from '../../../src/runtime/engines/http/common.ts';
import { account } from '../models/harness.ts';
import { setup } from './fixture.ts';

const GONE: EngineTurnResult = { text: '', stop: 'error', error: goneError() };
const FIRST = 'claude:claude-opus-5-5';
const SECOND = 'claude:claude-sonnet-5-5';

function oneAccount() {
  const h = setup();
  const unused = () => { throw new Error('not used in this test'); };
  const service = new AccountServiceImpl({
    db: h.db, bus: h.bus, clock: h.clock, paths: { accounts: 'accounts' }, engines: unused,
    finder: {} as AccountServiceDeps['finder'], supervisor: {} as AccountServiceDeps['supervisor'], secrets: {} as AccountServiceDeps['secrets'],
  });
  new AccountRepo(h.db).save(account('acc_1', 'claude', { label: 'Only key', priority: 0, createdAt: h.clock.now() }));
  const asked: string[] = [];
  const excluded: string[][] = [];
  h.state.script = async (input) => { asked.push(input.model); return input.model === 'claude-opus-5-5' ? GONE : { text: 'Done.', stop: 'done' }; };
  Object.assign(h.services, {
    accounts: service,
    router: {
      route: async (request: RouteRequest) => {
        excluded.push([...(request.exclude ?? [])]);
        const modelId = [FIRST, SECOND].find((id) => !request.exclude?.includes(id));
        if (!modelId) throw new WorkforceError('unavailable', 'No other model is available right now.');
        return { ...h.route, modelId, accountId: 'acc_1' };
      },
    },
  });
  return { ...h, service, asked, excluded, run: () => new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_1' })) };
}

test('the gone model goes out of the route, the account stays, the turn goes on with the next model and answers', async () => {
  const h = oneAccount();
  const outcome = await h.run();
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.asked, ['claude-opus-5-5', 'claude-sonnet-5-5'], 'the refused model was asked once');
  assert.deepEqual(h.excluded, [[], [FIRST]], 'the next route leaves out that model – not the account');
  assert.equal(h.service.get('acc_1')?.state, 'ok');
  const switched = h.items.filter((item) => item.kind === 'note' && (item.data as { failover?: unknown }).failover).map((item) => (item.data as { failover: { from: string; to: string; reason: string } }).failover);
  assert.deepEqual(switched.map((one) => [one.from, one.to, one.reason]), [[FIRST, SECOND, 'unavailable']]);
});

test('the provider\'s own words are logged once for the gone model – on the one line every failed turn already has', async () => {
  const h = oneAccount();
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const log = (message: string, data?: Record<string, unknown>) => { lines.push({ message, data }); };
  Object.assign(h.services, { log: { debug: log, info: log, warn: log, error: log } });
  h.state.script = async (input) => input.model === 'claude-opus-5-5'
    ? { text: '', stop: 'error', error: { ...goneError(), details: { modelGone: true, refused: 404, providerSaid: 'models/x is no longer available to new users' } } }
    : { text: 'Done.', stop: 'done' };
  await h.run();
  const failed = lines.filter((line) => line.message === 'a turn failed on this account');
  assert.equal(failed.length, 1, 'one line, not two');
  assert.equal(failed[0].data?.said, 'models/x is no longer available to new users');
  assert.equal(failed[0].data?.failure, 'gone');
  assert.equal(lines.filter((line) => JSON.stringify(line.data ?? {}).includes('no longer available')).length, 1, 'the raw words appear once in the whole log');
});

test('the gone model stays out of later turns of that account (its window), without any pause of the account', async () => {
  const h = oneAccount();
  await h.run();
  const later = h.service.candidates('claude', 'claude-opus-5-5');
  assert.deepEqual(later.map((one) => one.id), [], 'not for the refused model');
  assert.deepEqual(h.service.candidates('claude', 'claude-sonnet-5-5').map((one) => one.id), ['acc_1'], 'the other model is free');
});
