// spend.list (Settings › Models › Spending, 28.12.2026): what agents bought comes back as they noted it, with its task and a sum per
// currency; model tokens are not purchases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Spend } from '../../../src/runtime/spend/ledger.ts';
import { spendTools } from '../../../src/runtime/tools/builtin/spend.ts';
import { agent, harness } from '../chat/harness.ts';

test('spend.list: purchases newest first with receipt, renewal and task; sums per currency; tokens stay out', async () => {
  const h = harness();
  h.org.add(agent('ag_a', 'A'));
  const spend = new Spend({ services: () => h.services as never });
  const services = Object.assign(h.services, { spend });
  const task = h.tasks.create({ title: 'Register the domain', assigneeId: 'ag_a', createdBy: 'ag_a' });
  const note = spendTools[0];
  const ctx = { services, agent: { id: 'ag_a', name: 'A' } };

  assert.deepEqual(spend.list(), { entries: [], totals: [], older: 0 });
  await note.run({ amount: 12.5, currency: 'eur', what: 'Domain for a year', kind: 'subscription', receipt: 'inv-7', renewal: '2027-12-28' }, { ...ctx, taskId: task.id } as never);
  h.clock.advance(1_000);
  await note.run({ amount: 3, currency: 'EUR', what: 'Font licence' }, ctx as never);
  spend.record({ agentId: 'ag_a', amount: 0.4, currency: 'USD', kind: 'tokens' });

  const list = spend.list();
  assert.deepEqual(list.totals, [{ currency: 'EUR', amount: 15.5 }]);
  assert.equal(list.older, 0);
  assert.deepEqual(list.entries.map(({ id: _id, at: _at, ...rest }) => rest), [
    { agentId: 'ag_a', amount: 3, currency: 'EUR', what: 'Font licence' },
    { agentId: 'ag_a', amount: 12.5, currency: 'EUR', what: 'Domain for a year', receipt: 'inv-7', renews: '2027-12-28', repeats: true, taskId: task.id, taskTitle: 'Register the domain' },
  ]);
});

test('spend.list: a long journal hands out the newest 200, the sum counts all of them', () => {
  const h = harness();
  const spend = new Spend({ services: () => h.services as never });
  for (let i = 0; i < 205; i++) spend.record({ agentId: 'ag_a', amount: 1, currency: 'EUR', kind: 'purchase', ref: `item ${i}` });
  const list = spend.list();
  assert.equal(list.entries.length, 200);
  assert.equal(list.older, 5);
  assert.deepEqual(list.totals, [{ currency: 'EUR', amount: 205 }]);
});
