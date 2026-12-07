// A job that runs by itself never pays per use (07.12.2026): with `allowPaid: false` the helper runner runs on no
// account billed per use, also where paid fallback is allowed for the person's own work.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEngineRunner } from '../../../src/runtime/decision/engine-runner.ts';
import type { RouteRequest, RuntimeServices } from '../../../src/runtime/contracts.ts';

test('allowPaid false: an API-key account is never used, whatever the setting says', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'picture-model-'));
  const plan = { id: 'acc_local', provider: 'compatible', auth: 'local', label: 'Local', state: 'ok' };
  const key = { id: 'acc_key', provider: 'anthropic', auth: 'api_key', label: 'API key', state: 'ok' };
  const routed: RouteRequest[] = [];
  const ran: string[] = [];
  let accountId = plan.id;
  const run = createEngineRunner({
    accounts: { list: () => [plan, key], get: (id: string) => [plan, key].find((account) => account.id === id), updateLimits() {}, markLimited() {}, markUnavailable() {} },
    catalog: { get: () => ({ id: 'local/small', model: 'small', efforts: [] }) },
    router: { route: async (request: RouteRequest) => { routed.push(request); return { accountId, modelId: 'local/small', engine: 'http', effort: 'low' }; } },
    engines: { get: () => ({ run: async (turn: { account: { id: string } }) => { ran.push(turn.account.id); return { stop: 'done', text: 'the picture' }; } }) },
    settings: { get: () => ({ routing: { allowPaidFallback: true } }) },
    paths: { temp },
    clock: { now: () => 1_000 },
  } as unknown as RuntimeServices);
  const call = { purpose: 'digest', system: 'write', prompt: 'lines', allowPaid: false as const };

  assert.equal((await run(call)).text, 'the picture');
  assert.deepEqual(routed[0].exclude, ['acc_key']);

  accountId = key.id; // a route that names the key anyway is stopped right before the call
  await assert.rejects(run(call), /Paid use is off/);
  assert.deepEqual(ran, ['acc_local']);

  await run({ purpose: 'digest', system: 'write', prompt: 'lines' }); // without the field the person's setting holds
  assert.deepEqual(ran, ['acc_local', 'acc_key']);
  rmSync(temp, { recursive: true, force: true });
});
