// 29.12.2026 (a person's ask: a plan not under 31 % of its week): the share of a plan's week its owner keeps
// (shared/model/plan-reserve.ts). Agents leave the plan there and take others – on Codex 10 points earlier, so that their
// work does not use up the person's voice –, live calls at the share itself; dictation asks nobody here. A plan that may
// go on past its limit (extra usage) keeps it too. Set in Settings or by an agent, stored, and named as what it is.
// Owns: these assertions only. Never: a real CLI, account or login.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reserveOf, reserveUntil } from '../../../src/shared/model/plan-reserve.ts';
import type { Account, EngineId, LimitWindow, ProviderId } from '../../../src/shared/model/providers.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { blockedUntil, isHealthy, selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { holdOf, holdState } from '../../../src/runtime/accounts/plan-hold.ts';
import { cloudAccount } from '../../../src/runtime/compose/cloud.ts';
import { accountTools } from '../../../src/runtime/tools/builtin/accounts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { HandlerTable, secureScope, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register as registerProviders } from '../../../src/runtime/rpc/handlers/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { aiNotice } from '../../../src/ui/onboarding/ai-notice.ts';
import { resetClock } from '../../../src/ui/lib/limits.ts';
import { reserveHint, stateLabel } from '../../../src/ui/settings/providers.ts';
import { harness, row } from './harness.ts';

const T0 = Date.UTC(2026, 10, 9, 12, 0);
const RESET = Date.UTC(2026, 10, 12, 7, 0);
const MINUTES: Record<string, number> = { '5h': 300, monthly: 43_200 };
const win = (name: string, usedPercent: number, resetsAt: number | undefined = RESET): LimitWindow => ({ name, windowMinutes: MINUTES[name.slice(0, 2) === '5h' ? '5h' : name] ?? 10_080, usedPercent, resetsAt });
const plan = (id: string, provider: ProviderId, windows: LimitWindow[], patch: Partial<Account> = {}): Account =>
  row(id, { provider, auth: 'cli', limits: { windows, readAt: T0 }, ...patch });
const codex = (used: number, patch: Partial<Account> = {}) => plan('acc_codex', 'codex', [win('5h', 3, T0 + 3_600_000), win('weekly', used)], { reservePercent: 31, ...patch });

test('Codex at 31 %: agents stop at 41 % left, live calls at 31 %; without a reserve both go on', () => {
  assert.equal(blockedUntil(codex(58), T0), undefined, '42 % left: agents work');
  assert.equal(blockedUntil(codex(59), T0), RESET, '41 % left: agents wait for the new week');
  assert.equal(blockedUntil(codex(59), T0, undefined, 'calls'), undefined, 'the person\'s voice still has the 10 points');
  assert.equal(blockedUntil(codex(68), T0, undefined, 'calls'), undefined);
  assert.equal(blockedUntil(codex(69), T0, undefined, 'calls'), RESET, '31 % left: calls stop too');
  assert.equal(blockedUntil(codex(99, { reservePercent: undefined }), T0), undefined);
});

test('agents\' work goes to the other plan, and comes back with the new week', () => {
  const claude = plan('acc_claude', 'claude', [win('weekly', 20)], { priority: 5 });
  const ids = (accounts: Account[], provider: EngineId, now: number) => selectCandidates(accounts, provider, now).map((one) => one.id);
  const second = { ...codex(10), id: 'acc_codex2', reservePercent: undefined };
  assert.deepEqual(ids([codex(70), second, claude], 'codex', T0), ['acc_codex2']);
  assert.equal(isHealthy(codex(70), T0), false);
  assert.equal(isHealthy(codex(70), RESET), true, 'the reading of the old week no longer counts');
});

test('any other plan has one number; one that may use paid extra usage keeps its share all the same', () => {
  const claude = plan('acc_claude', 'claude', [win('weekly', 69), win('weekly-opus', 99)], { reservePercent: 31 });
  assert.equal(reserveOf(claude), 31);
  assert.equal(blockedUntil(claude, T0), RESET);
  assert.equal(blockedUntil({ ...claude, extraUsage: true }, T0), RESET);
  const free = { ...claude, limits: { windows: [win('5h', 90), win('weekly', 60), win('weekly-opus', 99)], readAt: T0 } };
  assert.equal(blockedUntil(free, T0, 'claude-opus-5-5'), undefined, 'the week counts, not the 5 hours or one model\'s share');
});

test('Antigravity: each pool keeps its own share; a plan that counts by the month keeps it of the month', () => {
  const two = plan('acc_agy', 'antigravity', [win('weekly', 80), win('weekly-claude-and-gpt', 10)], { reservePercent: 30 });
  assert.equal(blockedUntil(two, T0, 'gemini-3.5-pro'), RESET);
  assert.equal(blockedUntil(two, T0, 'claude-sonnet-5'), undefined);
  assert.equal(blockedUntil(two, T0), undefined, 'one pool still runs');
  const monthly = plan('acc_free', 'codex', [win('monthly', 75)], { reservePercent: 20 });
  assert.equal(blockedUntil(monthly, T0), RESET);
});

test('no reading, no reset time or a key: nothing is held on a guess', () => {
  assert.equal(reserveUntil({ ...codex(90), limits: undefined }, T0), undefined);
  assert.equal(reserveUntil(codex(90, { limits: { windows: [{ name: 'weekly', windowMinutes: 10_080, usedPercent: 90 }], readAt: T0 } }), T0), undefined);
  assert.equal(reserveUntil({ ...codex(90), auth: 'api_key', provider: 'openai' }, T0), undefined);
});

test('the hold says it is the reserve – unless the plan is used up or pauses longer', () => {
  assert.equal(holdState(codex(70), T0, 'UTC'), 'at its reserve until 12 Nov 07:00');
  assert.equal(holdState(codex(100), T0, 'UTC'), 'at its limit until 12 Nov 07:00');
  assert.deepEqual(holdOf(codex(65), T0), { until: RESET, limited: true, reserve: true });
  assert.equal(holdOf(codex(65), T0, undefined, 'calls'), undefined);
  assert.equal(holdOf(codex(65, { coolingUntil: RESET + 1 }), T0)?.reserve, undefined);
});

test('a new cloud machine never starts on a Claude plan at its reserve, and says why when it is the only one', () => {
  const claude = plan('acc_claude', 'claude', [win('weekly', 80)], { reservePercent: 31 });
  const pick = (...accounts: Account[]) => cloudAccount({ accounts: { list: () => accounts }, clock: { now: () => T0 }, settings: { get: () => ({ profile: { timezone: 'UTC' } }) } } as unknown as RuntimeServices);
  assert.throws(() => pick(claude), /^WorkforceError: This Claude plan is at the reserve set in Settings › Models – goes on at 12 Nov 07:00\.$/);
  assert.equal(pick(claude, { ...claude, id: 'acc_two', reservePercent: undefined, priority: 9 }), 'acc_two');
});

test('it is stored, survives a restart, and 0 clears it; a key or a wrong number is refused', () => {
  const h = harness();
  h.repo.save(codex(10, { reservePercent: undefined }));
  h.repo.save(row('acc_key', { provider: 'openai' }));
  assert.equal(h.service.update('acc_codex', { reservePercent: 31 }).reservePercent, 31);
  assert.equal(harness({ db: h.db }).service.get('acc_codex')?.reservePercent, 31);
  h.service.update('acc_codex', { label: 'Codex' });
  assert.equal(h.repo.get('acc_codex')?.reservePercent, 31, 'another change leaves it');
  for (const [id, reservePercent] of [['acc_key', 31], ['acc_codex', 81], ['acc_codex', 30.5], ['acc_codex', -1]] as const) {
    assert.throws(() => h.service.update(id, { reservePercent }), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request', `${id} ${reservePercent}`);
  }
  assert.equal('reservePercent' in h.service.update('acc_codex', { reservePercent: 0 }), false);
  assert.equal(h.repo.get('acc_codex')?.reservePercent, undefined);
});

test('Settings and an agent set it: the call takes a number, the tool shows it in the order', async () => {
  const h = harness();
  h.repo.save(codex(70, { reservePercent: undefined, limits: { windows: [win('weekly', 70, h.clock.now() + 86_400_000)], readAt: h.clock.now() } }));
  const table = new HandlerTable();
  registerProviders(table);
  const services = { accounts: h.service, clock: h.clock, dispatcher: {} } as unknown as RuntimeServices;
  const scope: ClientScope = { kind: 'owner', person: true };
  const ctx = { scope, services, extras: {}, topics: new Set(), signal: new AbortController().signal, secure: secureScope(scope) } as unknown as HandlerContext;
  const call = async (params: unknown) => table.get('accounts.update')!.handler(params as never, ctx) as Promise<Account>;
  assert.equal((await call({ id: 'acc_codex', reservePercent: 20 })).reservePercent, 20);
  assert.equal((await call({ id: 'acc_codex', reservePercent: null })).reservePercent, 20, 'null says nothing');
  await assert.rejects(call({ id: 'acc_codex', reservePercent: 90 }));

  const tool = accountTools.find((entry) => entry.name === 'accounts.update')!;
  const shown = JSON.stringify(await tool.run({ account: 'acc_codex', reservePercent: 31 }, { services } as unknown as ToolContext));
  assert.match(shown, /at its reserve, free again in 24 h/);
  assert.match(shown, /keeps 31 % for the person \(agents stop at 41 % left\)/);
  assert.equal(h.service.get('acc_codex')?.reservePercent, 31);
  await tool.run({ account: 'acc_codex', reservePercent: 0 }, { services } as unknown as ToolContext);
  assert.equal(h.service.get('acc_codex')?.reservePercent, undefined);
});

test('what the person reads: the chip, the line under the number and the notice', () => {
  const clock = resetClock(RESET, T0);
  assert.equal(stateLabel(codex(70), T0), `At its reserve until ${clock}`);
  assert.equal(stateLabel(codex(100), T0), `Used up until ${clock}`);
  assert.equal(stateLabel(codex(50), T0), 'Connected');
  assert.equal(reserveHint(codex(0), 31), 'Agents stop at 41% of the week left, calls at 31%. Dictation goes on.');
  assert.equal(reserveHint(plan('acc_c', 'claude', [win('weekly', 1)]), 31), 'Agents stop at 31% of the week left.');
  assert.equal(reserveHint(codex(0), 0), 'Agents may use the whole week.');
  const text = (account: Account) => aiNotice({ onboarding: { completed: true, step: 'done' }, tasks: true, loaded: true, readable: true, models: [], accounts: [account] }, () => {}, T0)?.text;
  assert.equal(text(codex(70)), `Model accounts at their limit or reserve until ${clock}`);
  assert.equal(text(codex(100, { reservePercent: undefined })), `Model accounts used up until ${clock}`);
});
