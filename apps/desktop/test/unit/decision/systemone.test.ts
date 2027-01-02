// The decision protocol as a connection (runtime/decision/systemone.ts): what goes over the wire for each question
// type, how an answer reads, the key and address rules, which connection answers, and a failing connection resting while the next
// backend answers.
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decisionConnection, SystemOneBackend, tryDecisionConnection } from '../../../src/runtime/decision/systemone.ts';
import { PACE } from '../../../src/shared/flow/again.ts';
import { DecisionHub } from '../../../src/runtime/decision/service.ts';
import type { DecisionRequest } from '../../../src/runtime/contracts.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const choice: DecisionRequest = { purpose: 'other', type: 'choice', question: 'Which?', context: 'ctx', options: ['alpha', 'none'] };
const connection: Account = {
  id: 'typesafe', provider: 'decision-api', label: 'TypeSafe', auth: 'api_key', baseUrl: 'https://api.typesafe.ai/v1', secretId: 'secret://k', state: 'unknown',
  priority: 0, enabled: true, detected: false, createdAt: 1,
};
const services = (decision: string, models: string[] = [], list: Account[] = [connection]) => ({
  accounts: { list: () => list, get: (id: string) => list.find(a => a.id === id), apiKey: async () => 'sk-test' },
  settings: { get: () => ({ routing: { decision, allowPaidFallback: true }, providers: { typesafe: { models } } }) },
}) as never;

test('which connection answers: the named one, on auto the first with a model; none without', () => {
  assert.deepEqual(decisionConnection(services('typesafe:jev-latest')), { account: connection, model: 'jev-latest' });
  assert.equal(decisionConnection(services('openai:gpt-small')), undefined, 'another model is named: the LLM backend answers');
  assert.equal(decisionConnection(services('auto')), undefined, 'no model known yet');
  assert.deepEqual(decisionConnection(services('auto', ['jev-1']))?.model, 'jev-1');
  assert.equal(decisionConnection(services('typesafe:x', [], [{ ...connection, enabled: false }])), undefined);
});

test('the call: its address, its key, no redirect; Baseten\'s own word', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ answers: { q: { choice: 'alpha', confidence: 0.8 } } })); }) as unknown as typeof fetch;
  const backend = new SystemOneBackend({ services: () => services('typesafe:jev'), fetch: fetchFn });
  assert.ok(backend.available());
  const answer = await backend.decide(choice, new AbortController().signal);
  assert.deepEqual(answer, { choice: 'alpha', confidence: 0.8, by: 'typesafe:jev' });
  assert.equal(calls[0].url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer sk-test');
  assert.equal(calls[0].init.redirect, 'error');
  const baseten = { ...connection, baseUrl: 'https://inference.baseten.co/v1/' };
  await new SystemOneBackend({ services: () => services('typesafe:elephant', [], [baseten]), fetch: fetchFn }).decide(choice, new AbortController().signal);
  assert.equal(calls[1].url, 'https://inference.baseten.co/v1/systemone');
  assert.equal((calls[1].init.headers as Record<string, string>).Authorization, 'Api-Key sk-test');
});

test('a failing connection rests while the next backend answers; a stopped caller does not count', async () => {
  let now = 1000;
  let healthy = false;
  const fetchFn = (async () => (healthy ? new Response(JSON.stringify({ answers: { q: { noul: 1 } } })) : new Response('{}', { status: 500 }))) as unknown as typeof fetch;
  const backend = new SystemOneBackend({ services: () => services('typesafe:jev'), fetch: fetchFn, now: () => now });
  const next = { id: 'llm', available: () => true, decide: async () => ({ value: false, confidence: 0.6, by: 'llm' }) };
  const hub = new DecisionHub({ backends: [backend, next] });
  const question: DecisionRequest = { purpose: 'other', type: 'predicate', question: 'Yes?' };
  assert.equal((await hub.decide(question)).by, 'llm');
  assert.equal(backend.available(), false);
  now += PACE.work.first + 1;
  assert.equal(backend.available(), true);
  healthy = true;
  assert.equal((await hub.decide(question)).by, 'typesafe:jev');
  healthy = false;
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(backend.decide(question, stopped.signal));
  assert.equal(backend.available(), true, 'the caller ended it');
});

test('account test of a connected key asks its question, also with paid use off', async () => {
  let sends = 0;
  const s = { accounts: { get: () => connection, apiKey: async () => 'sk-test' }, settings: { get: () => ({ routing: { decision: 'typesafe:jev', allowPaidFallback: false } }) } } as never;
  const result = await tryDecisionConnection(s, connection, async () => { sends++; return new Response(JSON.stringify({ answers: { q: { noul: 0.99 } } })); });
  assert.equal(result.ok, true);
  assert.equal(sends, 1);
});

test('account test does not send if its previously free account was removed while credentials were pending', async () => {
  const free = { ...connection, auth: 'local' as const };
  let live: Account | undefined = free;
  let release!: (key: string) => void, entered!: () => void;
  const waiting = new Promise<void>(r => { entered = r; });
  const key = new Promise<string>(r => { release = r; });
  let sends = 0;
  const s = { accounts: { get: () => live, apiKey: async () => { entered(); return key; } }, settings: { get: () => ({ routing: { decision: 'typesafe:jev' } }) } } as never;
  const pending = tryDecisionConnection(s, free, async () => { sends++; return new Response('{}'); });
  await waiting; live = undefined; release('key');
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal((result as { reason: string }).reason, 'error');
  assert.equal(sends, 0);
});
