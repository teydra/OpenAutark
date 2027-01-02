// F28/F02 (16.11.2026, routing/unfit.ts accountsReason): when every fitting account is out, the turn's reason names the
// accounts – used up or paused until when (soonest first), signed out, failing or switched off – instead of "Every account
// that can run a suitable model is limited right now", which read as wrong while plans with quota left were switched off
// (live in the older company: Codex at 100 % of its week, all three Claude Code plans switched off).
// Owns: these assertions only. Never: real engines, accounts, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, account, agent, mode, standardSetup } from '../models/harness.ts';
import { accountsReason } from '../../../src/runtime/routing/unfit.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const week = (resetsAt: number) => ({ windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 100, resetsAt }], readAt: T0 });
const services = (accounts: Account[]) => ({ accounts: { list: () => accounts }, settings: { get: () => ({ profile: { timezone: 'UTC' } }) } }) as never;

test('the live case: Codex at 100 % of its week, the three Claude Code plans switched off – named, with the time Codex is back', async () => {
  const h = await standardSetup();
  h.accounts.upsert(account('acc_codex', 'codex', { label: 'Codex', limits: week(T0 + DAY) }), false);
  h.accounts.upsert(account('acc_claude', 'claude', { label: 'Claude Code', enabled: false, state: 'disabled' }), false);
  h.accounts.upsert(account('acc_claude2', 'claude', { label: 'Claude Code 2', enabled: false, state: 'disabled' }), false);
  h.accounts.upsert(account('acc_claude3', 'claude', { label: 'Claude Code 3', enabled: false, state: 'disabled' }), false);
  await h.catalog.refresh({ force: true });
  await assert.rejects(h.router.route({ agent: agent('ag_konrad'), mode: mode('chat') }), (error: unknown) => {
    assert.ok(error instanceof WorkforceError && error.code === 'unavailable', String(error));
    assert.equal(error.message, 'Waiting for GPT-6.1 Sol: Codex used up until 18 Oct 09:00 · Claude Code, Claude Code 2, Claude Code 3 switched off');
    assert.equal(error.retryAfterMs, DAY, 'the retry still waits for the account back first');
    return true;
  });
});

test('a failing account says why, one group per reason (07.12.2026: "failing" alone hid a missing program for an hour)', () => {
  const failing = (id: string, label: string, checkMessage?: string) => account(id, 'claude', { label, state: 'error', ...(checkMessage ? { checkMessage } : {}) });
  const accounts = [
    failing('acc_c1', 'Claude Code', 'Claude Code is not installed.'),
    account('acc_key', 'openai', { label: 'OpenAI key', enabled: false, state: 'disabled' }),
    failing('acc_c2', 'Claude Code 2', 'Claude Code is not installed.'),
    failing('acc_c3', 'Claude Code 3', 'Claude Code did not answer the account check.'),
    account('acc_out', 'claude', { label: 'Claude Code 4', state: 'needs_login' }),
  ];
  assert.equal(accountsReason(services(accounts), [], T0),
    'Claude Code 4 signed out · Claude Code, Claude Code 2 failing: Claude Code is not installed · Claude Code 3 failing: Claude Code did not answer the account check · OpenAI key switched off');
});
