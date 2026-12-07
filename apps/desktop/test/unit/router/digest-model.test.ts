// Who writes the company picture (07.12.2026): the helper way runs on no account that is billed per use, also where
// paid fallback is allowed for the person's own work.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { plansOnlyRunner } from '../../../src/runtime/router/digest-model.ts';
import type { RouteRequest, RuntimeServices } from '../../../src/runtime/contracts.ts';

test('the helper way leaves every pay-per-use account out and refuses paid use, whatever the setting says', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'picture-model-'));
  const plan = { id: 'acc_local', provider: 'compatible', auth: 'local', label: 'Local', state: 'ok' };
  const key = { id: 'acc_key', provider: 'anthropic', auth: 'api_key', label: 'API key', state: 'ok' };
  const routed: RouteRequest[] = [];
  const turns: Array<{ account: { id: string }; tools: unknown[] }> = [];
  let accountId = plan.id;
  const s = {
    accounts: { list: () => [plan, key], get: (id: string) => [plan, key].find((account) => account.id === id), updateLimits() {}, markLimited() {}, markUnavailable() {} },
    catalog: { get: () => ({ id: 'local/small', model: 'small', efforts: [] }) },
    router: { route: async (request: RouteRequest) => { routed.push(request); return { accountId, modelId: 'local/small', engine: 'http', effort: 'low' }; } },
    engines: { get: () => ({ run: async (turn: never) => { turns.push(turn); return { stop: 'done', text: 'the picture' }; } }) },
    settings: { get: () => ({ routing: { allowPaidFallback: true } }) },
    paths: { temp },
    clock: { now: () => 1_000 },
    log: { info() {} },
    notifications: { notify() {} },
  } as unknown as RuntimeServices;
  const run = plansOnlyRunner(s);

  const answer = await run({ purpose: 'digest', system: 'write', prompt: 'lines' });
  assert.equal(answer.text, 'the picture');
  assert.deepEqual(routed[0].exclude, ['acc_key']);
  assert.deepEqual(turns[0].tools, []);

  accountId = key.id; // a route that names the key anyway is stopped right before the call
  await assert.rejects(run({ purpose: 'digest', system: 'write', prompt: 'lines' }), /Paid use is off/);
  assert.equal(turns.length, 1);
  rmSync(temp, { recursive: true, force: true });
});
