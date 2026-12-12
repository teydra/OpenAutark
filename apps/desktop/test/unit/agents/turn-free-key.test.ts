// 12.12.2026 (24.1.86, Felix on 0.3.54: fresh profile, only a free-tier Gemini key): first setup put the Manager on Gemini 3.1 Pro,
// which Google gives that key a quota of 0 for. The refusal took the whole account out of the failover, so the first message was
// never answered. Real parts here: catalog, router, account service, turn executor and HTTP engine against a loopback Google.
// The 429 body is Google's own (live 12.12.2026, shortened: two of its four violations, no links).
// Owns: these assertions only. Never: a real provider or key.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import path from 'node:path';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { AccountServiceImpl, type AccountServiceDeps } from '../../../src/runtime/accounts/service.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { Catalog } from '../../../src/runtime/models/catalog.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { RouterImpl } from '../../../src/runtime/routing/router.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { testEndpoint } from '../../../src/runtime/accounts/endpoint-test.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { account } from '../models/harness.ts';
import { sendJson, sendSse, serve } from '../engines/http-fixture.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

const KEY = 'AIzaSy-test-0123456789abcdef';
const violation = (per: 'Day' | 'Minute', model: string) => ({ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId: `GenerateRequestsPer${per}PerProjectPerModel-FreeTier`, quotaDimensions: { location: 'global', model } });
/** `limit` 0: the key has no quota for the model at all; else a day's quota that is used up. */
const refused = (model: string, limit: number) => [{ error: {
  code: 429,
  message: `You exceeded your current quota, please check your plan and billing details. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: ${limit}, model: ${model}, description: Generate content requests per day limit exceeded on Free Tier.\nPlease retry in 11m44.693876177s.`,
  status: 'RESOURCE_EXHAUSTED',
  details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [violation('Minute', model), violation('Day', model)] },
    { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '704s' },
  ],
} }];

/** A company with one Google key; `limitOf` says which models Google refuses (undefined: it answers). */
async function freeKey(t: TestContext, models: string[], limitOf: (model: string) => number | undefined) {
  const asked: string[] = [];
  const server = await serve((req, res) => {
    if (req.method === 'GET') return sendJson(res, 200, { data: models.map((id) => ({ id: `models/${id}` })) });
    const model = String(req.body.model).replace('models/', '');
    asked.push(model);
    const limit = limitOf(model);
    if (limit !== undefined) return sendJson(res, 429, refused(model, limit));
    sendSse(res, [{ id: 'cc_1', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { content: 'Hello, I am your manager.' }, finish_reason: 'stop' }] }, '[DONE]']);
  });
  t.after(() => server.close());
  const h = setup();
  h.org.add({ ...h.tom, template: 'manager' });
  const unused = () => { throw new Error('not used in this test'); };
  const accounts = new AccountServiceImpl({
    db: h.db, bus: h.bus, clock: h.clock, paths: { accounts: 'accounts' }, engines: unused,
    finder: {} as AccountServiceDeps['finder'], supervisor: {} as AccountServiceDeps['supervisor'], secrets: {} as AccountServiceDeps['secrets'],
  });
  new AccountRepo(h.db).save(account('acc_1', 'google', { label: 'Google Gemini', baseUrl: `${server.url}/v1`, createdAt: h.clock.now() }));
  const engine = new CompatibleEngine({ apiKey: async () => KEY });
  const defaults = defaultSettings({ locale: 'en-US', timezone: 'UTC' });
  const settings = { ...defaults, routing: { ...defaults.routing, allowPaidFallback: true } }; // the person added a key and allowed paid use: Autark counts every API key as billed
  Object.assign(h.services, { accounts, engines: { get: () => engine, all: () => [engine] }, settings: { get: () => settings } });
  const catalog = new Catalog({ services: () => h.services, priors: Priors.load(path.resolve(import.meta.dirname, '../../../resources/model-priors.json')), debounceMs: 0, priceFeed: false });
  Object.assign(h.services, { catalog, router: new RouterImpl({ services: () => h.services }) });
  await catalog.refresh({ force: true });
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Hello' });
  const run = () => new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_1' }));
  const said = () => h.chats.messages(h.chat.id).map((message) => message.body).join('\n');
  return { ...h, accounts, asked, run, said, engine, url: `${server.url}/v1` };
}

test('only a free Gemini key: the Manager answers in the same turn on a model the key has a quota for', async (t) => {
  const h = await freeKey(t, ['gemini-3.1-pro-preview', 'gemini-4-argon', 'gemini-3.7-flash'], (model) => (model.includes('flash') ? undefined : 0));
  const outcome = await h.run();
  assert.equal(outcome.status, 'done');
  assert.match(h.said(), /Hello, I am your manager\./);
  assert.equal(h.asked.at(-1), 'gemini-3.7-flash');
  assert.ok(h.asked.length === 3 && new Set(h.asked).size === 3, `each Pro was asked once: ${h.asked.join(', ')}`);
  assert.equal(h.accounts.get('acc_1')?.state, 'ok', 'the key itself is fine – no pause');
});

test('a day\'s quota of one model that is used up leaves the key too: the next model answers in the same turn', async (t) => {
  const h = await freeKey(t, ['gemini-4-argon', 'gemini-3.7-flash'], (model) => (model === 'gemini-4-argon' ? 25 : undefined));
  const outcome = await h.run();
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.asked, ['gemini-4-argon', 'gemini-3.7-flash']);
  assert.equal(h.accounts.get('acc_1')?.state, 'ok');
});

test('a key with no quota for any of its models: each is asked once, and the run says in one line why and what to do', async (t) => {
  const h = await freeKey(t, ['gemini-3.1-pro-preview', 'gemini-4-carbon'], () => 0);
  const outcome = await h.run();
  assert.deepEqual([...h.asked].sort(), ['gemini-3.1-pro-preview', 'gemini-4-carbon']);
  assert.equal(outcome.error, 'Your API key has no quota for this model. Turn on billing for the key, or choose another model in Settings › Models.');
});

test('the key form\'s Test goes on like a chat: a model the key has no quota for is not the answer about the key', async (t) => {
  const h = await freeKey(t, ['gemini-3.1-pro-preview', 'gemini-3.7-flash'], (model) => (model.includes('flash') ? undefined : 0));
  const deps = { engine: () => h.engine, keys: new Map<string, string>(), secrets: { read: async () => undefined }, now: () => h.clock.now() };
  const result = await testEndpoint({ provider: 'google', baseUrl: h.url, apiKey: KEY, allowPaid: true }, deps);
  assert.equal(result.answered, 'models/gemini-3.7-flash');
  assert.deepEqual(h.asked, ['gemini-3.1-pro-preview', 'gemini-3.7-flash']);
});
