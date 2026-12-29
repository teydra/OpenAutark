// 06.12.2026 (owner, Settings › Accounts: "Plans in current use should be on top … You should see much better who is
// running now … It would be cool if the AI could set which account is used"): the accounts stand in the router's own
// order (shared/model/account-order.ts – the one comparator selectCandidates uses), usable first, then waiting, then
// switched off (labelled "Switched off", never a quota); a running account says "Running now · N turns" (RunningTurns.accountsInUse, never in activity());
// accounts.update shows that order to an agent and pauses or prefers an account.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountOrder } from '../../../src/shared/model/account-order.ts';
import { selectCandidates } from '../../../src/runtime/accounts/candidates.ts';
import { groupAccounts, runningFirst, runningLabel, stateLabel } from '../../../src/ui/settings/providers.ts';
import { RunningTurns } from '../../../src/runtime/agents/dispatch-runs.ts';
import { groupWakes } from '../../../src/runtime/agents/dispatch-groups.ts';
import { accountTools } from '../../../src/runtime/tools/builtin/accounts.ts';
import { inWords, orderText } from '../../../src/runtime/tools/builtin/account-steer.ts';
import type { LiveStatus } from '../../../src/runtime/agents/dispatch-live.ts';
import type { TurnOutcome, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { RuntimeServices, Wake } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Account, LimitWindow } from '../../../src/shared/model/providers.ts';

const NOW = Date.UTC(2026, 11, 6, 13, 43);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const win = (name: string, usedPercent: number, resetsAt: number): LimitWindow => ({ name, windowMinutes: name === '5h' ? 300 : 10080, usedPercent, resetsAt });
function claude(id: string, label: string, priority: number, patch: Partial<Account> = {}): Account {
  return { id, provider: 'claude', label, auth: 'cli', state: 'ok', priority, enabled: true, detected: false, createdAt: NOW - priority * DAY, ...patch };
}
const ids = (accounts: readonly Account[]) => accounts.map((account) => account.id);

// The screen the owner looked at: Team plan on top (priority 0), hello, … and Claude Code 5 (priority 4,
// its week resets in 7 hours with 19 % left) at the very bottom.
const team = claude('acc_team', 'Team plan', 0, { limits: { windows: [win('5h', 10, NOW + 3 * HOUR), win('weekly', 40, NOW + 4 * DAY)], readAt: NOW } });
const hello = claude('acc_hello', 'hello', 1, { limits: { windows: [win('weekly', 55, NOW + 3 * DAY)], readAt: NOW } });
const usedUp = claude('acc_cc2', 'Claude Code 2', 2, { limits: { windows: [win('weekly', 100, NOW + DAY)], readAt: NOW } });
const off = claude('acc_off', 'Claude Code 3', 3, { enabled: false, state: 'disabled' });
const expiring = claude('acc_cc5', 'Claude Code 5', 4, { limits: { windows: [win('5h', 0, NOW + 5 * HOUR), win('weekly', 81, NOW + 7 * HOUR)], readAt: NOW } });
const all = [team, hello, usedUp, off, expiring];

test('the plan whose week resets first stands on top, whatever its priority; waiting and switched-off ones follow', () => {
  assert.deepEqual(ids(accountOrder(all, NOW)), ['acc_cc5', 'acc_hello', 'acc_team', 'acc_cc2', 'acc_off']);
  assert.deepEqual(ids(groupAccounts(all, NOW)[0]!.accounts), ['acc_cc5', 'acc_hello', 'acc_team', 'acc_cc2', 'acc_off'], 'Settings shows the same');
});

test('one order: the usable part of what Settings shows is exactly what routing picks, in its order', () => {
  const key: Account = { ...claude('acc_key', 'Anthropic key', -5), provider: 'anthropic', auth: 'api_key' };
  for (const at of [NOW, NOW + 8 * HOUR, NOW + 2 * DAY]) {
    assert.deepEqual(ids(accountOrder(all, at)).slice(0, selectCandidates(all, 'claude', at).length), ids(selectCandidates(all, 'claude', at)));
  }
  assert.deepEqual(ids(accountOrder([key, team], NOW)), ['acc_team', 'acc_key'], 'a key paying per use stays behind a plan, even with priority -5');
  assert.deepEqual(ids(accountOrder(all, NOW + 8 * HOUR)).slice(0, 2), ['acc_hello', 'acc_team'], 'once its week has reset (no reading yet) the plan ranks by priority behind the read ones');
});

test('a switched-off account reads "Switched off" – never a quota or "Connected", even with quota left or used up', () => {
  const offWithQuota: Account = { ...expiring, id: 'acc_codex2', provider: 'codex', label: 'Codex 2', enabled: false, state: 'ok' }; // enabled off, state never changed
  const offUsedUp: Account = { ...usedUp, enabled: false, state: 'disabled' };
  assert.deepEqual([stateLabel(offWithQuota, NOW), stateLabel(offUsedUp, NOW), stateLabel(off, NOW)], ['Switched off', 'Switched off', 'Switched off']);
  assert.equal(stateLabel(usedUp, NOW).startsWith('Used up until'), true, 'switched on and used up still says so');
});

test('the marker names the turns an account carries now', () => {
  assert.equal(runningLabel(undefined), undefined);
  assert.equal(runningLabel(0), undefined);
  assert.equal(runningLabel(1), 'Running now · 1 turn');
  assert.equal(runningLabel(3), 'Running now · 3 turns');
});

test('running turns are counted per account from their route, and only there – the activity rows never name it', async () => {
  const services = {
    clock: { now: () => NOW }, tasks: { get: () => undefined }, log: { info() {}, warn() {}, error() {}, debug() {} },
    wakes: { done() {}, release() {} }, runs: { get: () => ({ status: 'running' }), finish() {} },
  } as unknown as RuntimeServices;
  const requests: TurnRequest[] = [];
  const live = { awake() {}, emit() {} } as unknown as LiveStatus;
  const turns = new RunningTurns({ services: () => services, executor: { execute: (next) => { requests.push(next); return new Promise<TurnOutcome>(() => {}); } } }, live, () => {});
  const wake = (id: string, agentId: string, conversationId: string): Wake => ({ id, agentId, reason: 'message', conversationId, dueAt: 10, createdAt: 10, attempts: 0 });
  turns.start(services, { id: 'ag_tom' } as Agent, groupWakes([wake('wk_1', 'ag_tom', 'cv_a')])[0]!);
  turns.start(services, { id: 'ag_ann' } as Agent, groupWakes([wake('wk_2', 'ag_ann', 'cv_b')])[0]!);
  turns.start(services, { id: 'ag_max' } as Agent, groupWakes([wake('wk_3', 'ag_max', 'cv_c')])[0]!);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 3);
  assert.deepEqual(turns.accountsInUse(), {}, 'still routing: no account yet');
  const route = { model: 'claude:claude-opus-5-5', modelName: 'Claude Opus 5.5', effort: 'high', engine: 'claude' } as const;
  requests[0]!.onRoute?.({ ...route, accountId: 'acc_cc5' });
  requests[1]!.onRoute?.({ ...route, accountId: 'acc_cc5' });
  requests[2]!.onRoute?.({ ...route, accountId: 'acc_hello' });
  assert.deepEqual(turns.accountsInUse(), { acc_cc5: 2, acc_hello: 1 });
  requests[2]!.onRoute?.({ ...route, accountId: 'acc_team' }); // a failover moves the turn
  assert.deepEqual(turns.accountsInUse(), { acc_cc5: 2, acc_team: 1 });
  assert.ok(turns.activity().every((row) => !JSON.stringify(row).includes('acc_')), 'phones hear no account');
});

test('accounts.update: shows the order with what runs now, pauses or prefers one, and touches nothing else', async () => {
  const stored = new Map(all.map((account) => [account.id, { ...account }]));
  const patches: Array<[string, unknown]> = [];
  const ctx = { services: {
    accounts: {
      list: () => [...stored.values()], get: (id: string) => stored.get(id),
      update: (id: string, patch: Partial<Account>) => { patches.push([id, patch]); const next = { ...stored.get(id)!, ...patch }; stored.set(id, next); return next; },
    },
    dispatcher: { accountsInUse: () => ({ acc_cc5: 2 }) }, clock: { now: () => NOW },
  } } as unknown as ToolContext;
  const tool = accountTools.find((entry) => entry.name === 'accounts.update')!;
  const shown = await tool.run({}, ctx);
  const first = JSON.stringify(shown);
  assert.match(first, /1\. Claude Code 5 \(acc_cc5\) – ok, 19 % left, week resets in 7 h, running now · 2 turns, priority 4/);
  assert.ok(first.indexOf('acc_cc5') < first.indexOf('acc_team'));
  assert.match(first, /Claude Code 2 \(acc_cc2\) – waits, free again in 24 h, 0 % left, week resets in 24 h/);
  assert.deepEqual(patches, [], 'only shown');

  await tool.run({ account: 'acc_hello', enabled: false }, ctx);
  await tool.run({ account: 'acc_team', priority: -1 }, ctx);
  assert.deepEqual(patches, [['acc_hello', { enabled: false }], ['acc_team', { priority: -1 }]]);
  const missing = JSON.stringify(await tool.run({ account: 'acc_nope', enabled: false }, ctx));
  assert.match(missing, /No account \\"acc_nope\\"/);
  const nothing = JSON.stringify(await tool.run({ account: 'acc_hello' }, ctx));
  assert.match(nothing, /Name priority, enabled or reservePercent/);
  assert.equal(patches.length, 2);
  const schema = tool.inputSchema as { properties: Record<string, unknown> };
  assert.deepEqual(Object.keys(schema.properties).sort(), ['account', 'enabled', 'priority', 'reservePercent'], 'never credentials, extra usage or credits');
});

test('the order text in plain words', () => {
  assert.deepEqual([inWords(10 * 60_000), inWords(7 * HOUR), inWords(3 * DAY)], ['in 10 min', 'in 7 h', 'in 3 days']);
  assert.match(orderText([off], {}, NOW), /^claude: 1\. Claude Code 3 \(acc_off\) – switched off, priority 3$/);
});


test('8-L7 (CEO 20.12.2026): the accounts running now stand first, the rest keep the router order', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  assert.deepEqual(runningFirst(list, { c: 2, d: 1 }).map((item) => item.id), ['c', 'd', 'a', 'b']);
  assert.deepEqual(runningFirst(list, {}).map((item) => item.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(runningFirst(list, { b: 0 }).map((item) => item.id), ['a', 'b', 'c', 'd']);
});
