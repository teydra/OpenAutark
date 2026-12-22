// 09.12.2026, Sara's 0.3.42 finding (task 21.4.33): with the local Ollama server stopped, Settings › Models said "Paused briefly"
// and still listed its model – an unanswered local server was booked as the same 5-minute pause as an overload.
// Now: the engine marks a request that got no answer (details.unreachable; a timeout is a busy server, not a missing one),
// accounts/failure.ts books a server on this PC as state 'unreachable' (one place: AccountService.markUnavailable), the row says
// "Not running" with one way out, no model of it looks usable, and the monitor's own queue finds the server again.
// 09.12.2026 (Sara 0.3.43, task 22.4.6, Felix's review of #500): a cloud provider that did not answer pauses nothing for one or two
// requests in a row; the third without a success between is an outage and gets the short cooling; a success resets the count.
// Owns: these assertions only. Never: a real Ollama, the network or timers (a closed-port fetch and a manual clock).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountMonitor, UNREACHABLE_MS } from '../../../src/runtime/accounts/monitor.ts';
import { NO_ANSWERS_TO_COOL, recordAccountFailure, recordAccountSuccess } from '../../../src/runtime/accounts/failure.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { HttpEngineError, postJson } from '../../../src/runtime/engines/http/common.ts';
import { accountOrder } from '../../../src/shared/model/account-order.ts';
import { isUsableState } from '../../../src/shared/model/plan-roles.ts';
import { SHORT_PAUSE_LABEL, stateLabel, unreachableHint } from '../../../src/ui/settings/providers.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { ManualClock } from '../fakes.ts';

const T0 = Date.UTC(2026, 11, 9, 9, 0);
const server = (patch: Partial<Account> = {}): Account => ({
  id: 'acc_ollama', provider: 'ollama', label: 'Ollama', auth: 'local', baseUrl: 'http://127.0.0.1:11434', state: 'ok', priority: 0,
  enabled: true, detected: true, createdAt: T0, ...patch,
});
const cloud = (): Account => ({ ...server({ id: 'acc_or', provider: 'openrouter', label: 'OpenRouter', auth: 'api_key', baseUrl: 'https://openrouter.ai/api/v1' }) });

/** What a refused connection looks like to fetch: a TypeError whose cause is ECONNREFUSED. */
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' }) });
const noAnswer: EngineTurnResult = { text: '', stop: 'error', error: { code: 'unavailable', message: 'Could not reach the model. Check the connection before retrying.', details: { unreachable: true } } };

test('a request nobody answers is marked unreachable; a timeout is not', async () => {
  const none = new AbortController().signal;
  const caught = async (error: unknown) => {
    try { await postJson(async () => { throw error; }, 'http://127.0.0.1:1/v1/chat/completions', {}, {}, none); } catch (thrown) { return thrown as HttpEngineError; }
    throw new Error('did not throw');
  };
  assert.equal((await caught(refused())).data.details?.unreachable, true);
  assert.equal((await caught(new DOMException('timed out', 'TimeoutError'))).data.details?.unreachable, undefined, 'a slow server is busy, not missing');
});

function bookings(account: Account, result: EngineTurnResult) {
  const calls: string[] = [];
  const accounts = {
    get: () => account,
    markLimited: () => { calls.push('markLimited'); },
    markUnavailable: (_id: string, state: string) => { calls.push(`markUnavailable:${state}`); return true; },
  };
  const failure = recordAccountFailure({ accounts: accounts as never, clock: new ManualClock(T0) }, account, 'llama3.2:3b', result);
  return { failure, calls };
}

test('Ollama that does not answer is booked as "unreachable", not as a short pause – and the turn still fails over once', () => {
  const done = bookings(server(), noAnswer);
  assert.deepEqual(done.calls, ['markUnavailable:unreachable'], 'no cooling: nothing to wait out');
  assert.equal(done.failure, 'overload', 'the caller keeps its one failover');
});

test('one request a cloud provider never answered (Sara 0.3.43: 0.6 s) pauses nothing – a provider that said "overloaded" still does', () => {
  const one = bookings(cloud(), noAnswer);
  assert.deepEqual(one.calls, [], 'no cooling, no state change: the account stays usable, the wake backs off (againAt)');
  assert.equal(one.failure, 'overload', 'the caller keeps its one failover');
  const said: EngineTurnResult = { ...noAnswer, error: { code: 'unavailable', message: 'The provider is overloaded.' } };
  assert.deepEqual(bookings(cloud(), said).calls, ['markLimited'], 'what the provider said still cools');
  assert.deepEqual(bookings(server(), { ...noAnswer, error: { ...noAnswer.error!, details: undefined } }).calls, ['markLimited'], 'without the engine\'s marker nothing changes');
});

test('Settings › Models: "Not running" with one way out – never "Paused briefly", never usable, last in the order', () => {
  const down = server({ state: 'unreachable' });
  assert.equal(stateLabel(down, T0), 'Not running');
  assert.notEqual(stateLabel(down, T0), SHORT_PAUSE_LABEL);
  assert.equal(isUsableState(down), false);
  const other = server({ id: 'acc_lm', provider: 'lmstudio', label: 'LM Studio', priority: 5 });
  assert.deepEqual(accountOrder([down, other], T0).map((one) => one.id), ['acc_lm', 'acc_ollama']);
  assert.equal(unreachableHint('Ollama'), 'Ollama is not running on this PC. Start Ollama, then this row turns Connected by itself.');
});

test('the monitor\'s own queue finds the server again: unreachable → ok without a click, no second loop', async () => {
  const clock = new ManualClock(T0);
  const bus = new Bus((error) => { throw error; });
  const accounts = new Map<string, Account>([['acc_ollama', server({ state: 'unreachable', checkedAt: T0 })]]);
  const reads: string[] = [];
  let up = false;
  let timer: { run: () => void; at: number } | undefined;
  const monitor = new AccountMonitor({ clock, bus,
    schedule: (run, delay) => { const scheduled = { run, at: clock.now() + delay }; timer = scheduled; return () => { if (timer === scheduled) timer = undefined; }; },
    accounts: { list: () => [...accounts.values()], get: (id) => accounts.get(id),
      check: async (id) => {
        reads.push(id);
        const next: Account = { ...accounts.get(id)!, state: up ? 'ok' : 'unreachable', checkedAt: clock.now() };
        accounts.set(id, next); bus.emit('account.upserted', next); return next;
      },
    },
  });
  monitor.start(); await monitor.idle();
  assert.deepEqual(reads, ['acc_ollama'], 'asked at start (still down)');
  clock.advance(UNREACHABLE_MS); timer?.run(); await monitor.idle();
  assert.equal(reads.length, 2, 'asked again after UNREACHABLE_MS');
  assert.equal(accounts.get('acc_ollama')!.state, 'unreachable');
  up = true;
  clock.advance(UNREACHABLE_MS); timer?.run(); await monitor.idle();
  assert.equal(accounts.get('acc_ollama')!.state, 'ok', 'Ollama answers: the row is connected again');
  const before = reads.length;
  clock.advance(5 * UNREACHABLE_MS); timer?.run(); await monitor.idle();
  assert.equal(reads.length, before, 'a connected local server is not polled');
  monitor.stop();
});

test('a cloud provider that does not answer NO_ANSWERS_TO_COOL times in a row cools (an outage); a success between resets the count', () => {
  const account = { ...cloud(), id: 'acc_down' };
  for (let n = 1; n < NO_ANSWERS_TO_COOL; n++) assert.deepEqual(bookings(account, noAnswer).calls, [], `no-answer ${n}: no cooling`);
  assert.deepEqual(bookings(account, noAnswer).calls, ['markLimited'], 'the third in a row: the short cooling, so helper calls skip it and the banner says why');
  assert.deepEqual(bookings(account, noAnswer).calls, ['markLimited'], 'still no answer after it: the outage goes on, so another model stands in (2.1.112)');
  const flaky = { ...cloud(), id: 'acc_flaky' };
  for (let round = 0; round < 3; round++) {
    for (let n = 1; n < NO_ANSWERS_TO_COOL; n++) assert.deepEqual(bookings(flaky, noAnswer).calls, []);
    recordAccountSuccess({ accounts: { get: () => flaky } as never }, flaky);
  }
});
