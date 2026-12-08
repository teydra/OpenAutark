// 08.12.2026 – copies of one name are ranked as the router ranks accounts (routing/pins.ts routeOrder): the ones that can
// run now first, then shared/model/account-order.ts compareAccounts of each copy's best account – a key billed per use and
// a plan on its extra usage last, wherever the catalog lists them.
// Owns: these assertions only. Never: a real engine, account or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, account } from '../models/harness.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { modelMatches, routeOrder } from '../../../src/runtime/routing/pins.ts';
import type { Account, EngineId, ModelInfo, ProviderId } from '../../../src/shared/model/providers.ts';

const DAY = 86_400_000;
const week = (usedPercent: number, days: number) => ({ readAt: T0, windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent, resetsAt: T0 + days * DAY }] });
const copy = (provider: ProviderId, engine: EngineId) =>
  ({ id: `${provider}:m-1`, provider, engine, model: 'm-1', name: 'M 1', available: true, accounts: [`acc_${provider}`] }) as unknown as ModelInfo;
const KEY = copy('anthropic', 'anthropic');
const CLAUDE = copy('claude', 'claude');
const CODEX = copy('codex', 'codex');

/** The ids of "M 1" in the order the lookup takes them, from the copies as the catalog lists them. */
function ranked(listed: ModelInfo[], accounts: Account[], paid: boolean): string[] {
  const order = routeOrder({
    accounts: { list: () => accounts, candidates: (engine: EngineId, model?: string) => selectCandidates(accounts, engine, T0, model) },
    settings: { get: () => ({ routing: { allowPaidFallback: paid } }) },
    clock: { now: () => T0 },
  } as unknown as Parameters<typeof routeOrder>[0]);
  return modelMatches(listed, 'M 1', order).map((model) => model.id);
}

test('a pay-per-use key that stands first in the catalog comes last, also while paid use is on', () => {
  const accounts = [account('acc_anthropic', 'anthropic'), account('acc_claude', 'claude', { limits: week(10, 3) })];
  assert.deepEqual(ranked([KEY, CLAUDE], accounts, true), [CLAUDE.id, KEY.id]);
  assert.deepEqual(ranked([KEY, CLAUDE], accounts, false), [CLAUDE.id, KEY.id]);
});

test('a plan on its extra usage counts as paying: it comes after a plan with quota, though its week resets first', () => {
  const accounts = [account('acc_claude', 'claude', { limits: week(100, 1), extraUsage: true }), account('acc_codex', 'codex', { limits: week(10, 3) })];
  assert.deepEqual(ranked([CLAUDE, CODEX], accounts, true), [CODEX.id, CLAUDE.id]);
  assert.deepEqual(ranked([CLAUDE, CODEX], accounts, false), [CODEX.id, CLAUDE.id]);
});

test('among plans with quota the one whose week resets first goes first, wherever the catalog lists it', () => {
  const accounts = [account('acc_claude', 'claude', { limits: week(10, 3) }), account('acc_codex', 'codex', { limits: week(10, 1) })];
  assert.deepEqual(ranked([CLAUDE, CODEX], accounts, false), [CODEX.id, CLAUDE.id]);
});
