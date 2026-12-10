// An account's on/off switch belongs to one company (10.12.2026, feedback 14D14A2D): two companies on one PC share a plan's login
// home, but each has its own account row. Switched off in one company, routing there never picks it – not even once its own
// plans are used up (it waits like any used-up case) – while the other company still runs on it; accounts.update says the pause
// is this company's only. Fake homes in a temp folder, the account harness's scripted CLIs.
// Owns: these assertions only. Never: a real CLI, account or login.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';
import { runnableAccounts } from '../../../src/runtime/routing/pool.ts';
import { accountSteerTools } from '../../../src/runtime/tools/builtin/account-steer.ts';
import { harness, row } from './harness.ts';

const MODEL = { id: 'claude:opus', engine: 'claude', provider: 'claude', model: 'opus', accounts: [] } as unknown as ModelInfo;

test('a plan switched off in one company is never picked there, also once its other plans are used up, and the other company still runs on it', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'company-switch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const logins = path.join(root, 'logins');
  const home = path.join(logins, 'claude', 'acc_customer');
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, '.autark-login.json'), JSON.stringify({ email: 'customer@example.com' }));
  const company = () => { const h = harness({ accounts: logins, homeDir: path.join(root, 'user') }); h.login.codex = false; return h; };
  const customer = company();
  const own = company();
  const shared = { provider: 'claude' as const, auth: 'cli' as const, home, email: 'customer@example.com' };
  customer.repo.save(row('acc_customer', shared));
  own.repo.save(row('acc_customer', shared));
  own.repo.save(row('acc_own', { provider: 'claude', auth: 'cli', home: path.join(logins, 'claude', 'acc_own'), priority: -1 }));

  const steer = accountSteerTools[0]!;
  const ctx = { services: { accounts: own.service, clock: own.clock, dispatcher: {} } } as never;
  const answer = await steer.run({ accountId: 'acc_customer', enabled: false }, ctx);
  assert.match(JSON.stringify(answer), /Paused in this company only; other companies on this PC keep their own switch/);
  assert.match(steer.description, /in this company only/);

  const ids = (h: ReturnType<typeof company>) => runnableAccounts({ accounts: h.service }, MODEL).map((account) => account.id);
  assert.deepEqual(ids(own), ['acc_own'], 'the own company runs on its own plan only');
  const reset = own.clock.now() + 3_600_000;
  own.repo.save({ ...own.service.get('acc_own')!, limits: { windows: [{ name: 'five-hour', windowMinutes: 300, usedPercent: 100, resetsAt: reset }] } as never });
  assert.deepEqual(ids(own), [], 'its own plan used up: it waits, the switched-off plan does not step in');
  assert.equal(customer.service.get('acc_customer')?.enabled, true, 'the other company\'s switch is untouched');
  assert.deepEqual(ids(customer), ['acc_customer'], 'and that company still runs on the plan');
});
