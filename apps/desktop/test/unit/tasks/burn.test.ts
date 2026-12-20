// Build list 8-L11: a plan whose weekly quota resets soon with much left offers work planned for later to the manager.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from '../agents/fixture.ts';
import { account } from '../models/harness.ts';
import { BURN_AHEAD_MS, burnPass, expiringPlans } from '../../../src/runtime/tasks/burn.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const H = 3_600_000;

function plan(id: string, now: number, resetIn: number, usedPercent: number, patch: Partial<Account> = {}): Account {
  return account(id, 'claude', { label: id, limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent, resetsAt: now + resetIn }], readAt: now }, ...patch });
}

test('8-L11 expiringPlans: only an included plan resetting within BURN_AHEAD_MS with enough left counts', () => {
  const now = 1_000_000_000;
  const picked = expiringPlans([
    plan('late', now, 3 * 24 * H, 10),
    plan('used', now, 6 * H, 90),
    plan('soon', now, 6 * H, 50),
    plan('sooner', now, 2 * H, 40),
    plan('extra', now, 2 * H, 40, { extraUsage: true }),
    plan('api', now, 2 * H, 40, { plan: 'api' }),
    plan('off', now, 2 * H, 40, { enabled: false }),
    plan('edge', now, BURN_AHEAD_MS + 1, 0),
  ], now);
  assert.deepEqual(picked.map((p) => p.account.id), ['sooner', 'soon']);
  assert.equal(picked[1]!.left, 50);
});

test('8-L11 burnPass: the manager is offered queued work once per plan and reset; nothing queued or nothing expiring offers nothing', () => {
  const h = setup();
  const now = h.clock.now();
  const accounts: Account[] = [];
  const s = { ...h.services, accounts: { list: () => accounts } } as never;
  const offers = () => h.wakes.list(h.tom.id).filter((w) => w.reason === 'event');

  accounts.push(plan('acc_week', now, 6 * H, 50));
  assert.equal(burnPass(s, now), 0, 'nothing queued for later: no offer');
  assert.equal(offers().length, 0);

  h.tasks.create({ title: 'Write the quarterly report', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human', at: now + 24 * H });
  assert.equal(burnPass(s, now), 1);
  const [offer] = offers();
  assert.ok(offer, 'the manager got an event wake');
  const note = JSON.stringify(offer);
  assert.match(note, /acc_week \(50 % left, resets in 6 h\)/);
  assert.match(note, /Write the quarterly report/);

  assert.equal(burnPass(s, now + H), 0, 'the same reset is offered once');

  accounts.splice(0, 1, plan('acc_week', now, 5 * 24 * H, 10));
  assert.equal(burnPass(s, now + 2 * H), 0, 'a plan far from its reset offers nothing');
});
