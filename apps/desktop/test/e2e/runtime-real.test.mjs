// One real plan turn, with a tool and a reply. After building the desktop runtime:
//   WORKFORCE_E2E_REAL=claude node --test test/e2e/runtime-real.test.mjs
//   WORKFORCE_E2E_REAL=codex WORKFORCE_E2E_SIGN_IN=1 node --test test/e2e/runtime-real.test.mjs
// Claude Code uses the default plan in place. Codex opens a new browser sign-in for this test.
// Never copy a login or sign out; remove only the temporary profile.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MESSAGE_EVENTS, runEndedAfter, startRuntime } from './lib/runtime-client.mjs';
import { requireOptIn, usePlan } from './lib/real-plan.mjs';

const provider = process.env.WORKFORCE_E2E_REAL;
const enabled = provider === 'claude' || provider === 'codex';

test(`real ${provider ?? 'provider'} turn through the runtime`, { skip: !enabled, timeout: 720_000 }, async (t) => {
  const interactive = process.env.WORKFORCE_E2E_SIGN_IN === '1';
  requireOptIn(provider, interactive);
  const root = await mkdtemp(path.join(os.tmpdir(), 'workforce-real-'));
  let runtime;
  t.after(async () => {
    await runtime?.stop();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const codex = path.join(root, 'codex');
  await mkdir(codex);
  runtime = await startRuntime({
    fake: false, dataDir: path.join(root, 'data'),
    env: { AUTARK_JOIN: '', AUTARK_RELAY: 'off', CODEX_HOME: codex },
  });
  const { client } = runtime;
  const accountId = await usePlan(client, provider, interactive);
  const run = await checkTurn(client, provider, accountId);
  t.diagnostic(`${run.model}: task and reply received`);
});

async function checkTurn(client, provider, accountId) {
  const models = (await client.call('models.list', { refresh: true })).filter((model) =>
    model.provider === provider && model.available && (provider !== 'claude' || /haiku/i.test(model.id)));
  const order = { cheap: 0, strong: 1, frontier: 2 };
  const model = models.sort((a, b) => (order[a.tier] ?? 1) - (order[b.tier] ?? 1) || (a.relCost ?? 1) - (b.relCost ?? 1))[0];
  assert.ok(model, provider === 'claude' ? 'Haiku is available' : 'Codex lists models');

  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  // models.setPolicy asks the agent to change its model, starting another turn.
  const modelPolicy = { pin: model.id, effort: model.efforts.includes('low') ? 'low' : model.defaultEffort };
  await client.call('agents.update', { id: manager.id, patch: { modelPolicy } });
  const chat = await client.call('chats.create', { title: 'Real check', agentIds: [manager.id] });
  await client.call('events.subscribe', { topics: ['tasks', `runs:${manager.id}`, `chat:${chat.id}`] });

  const run = await runEndedAfter(client, (item) => item.agentId === manager.id && item.conversationId === chat.id,
    () => client.call('messages.send', {
      conversationId: chat.id,
      body: 'Use tasks.save to create a reminder for yourself in 1 day titled "Real tool check". Then use chat.send to reply here with only: pong',
    }), 240_000);
  assert.equal(run.status, 'done');
  assert.equal(run.accountId, accountId);
  assert.equal(run.engine, provider);
  assert.equal(run.model, model.id);
  await client.waitFor('task.upserted', (task) => task.origin?.source === `chat:${chat.id}` && /real tool check/i.test(task.title));
  await client.waitFor(MESSAGE_EVENTS, (message) => message.conversationId === chat.id && message.authorId === manager.id
    && message.state === 'final' && /\bpong\b/i.test(message.body));
  const runs = await client.call('agents.runs', { id: manager.id });
  assert.ok(runs.some((item) => item.id === run.id && item.status === 'done'), 'this turn is journaled as done');
  return run;
}

// No CLI or login needed: the two providers cannot take the same path through detection.
test('a default Codex offer is never used, even with sign-in enabled', async () => {
  const calls = [];
  const client = {
    async call(name, params) {
      calls.push(name);
      if (name === 'accounts.detect') return {
        clis: [{ provider: 'codex', path: 'codex' }], found: [{ key: 'codex:default', where: 'this-pc' }],
      };
      if (name === 'accounts.add') {
        assert.deepEqual(params, { provider: 'codex' });
        return { id: 'fresh' };
      }
      if (name === 'accounts.list') return [{ id: 'fresh', provider: 'codex', auth: 'cli', state: 'ok', enabled: true }];
      assert.fail(name);
    },
  };
  await assert.rejects(usePlan(client, 'codex', false), /WORKFORCE_E2E_SIGN_IN/);
  assert.deepEqual(calls, []);
  assert.equal(await usePlan(client, 'codex', true), 'fresh');
  assert.deepEqual(calls, ['accounts.detect', 'accounts.add', 'accounts.list']);
});

test('Claude requires a local plan offer, not an API key or another company’s offer', async () => {
  const report = {
    clis: [{ provider: 'claude', loggedIn: true, method: 'api' }],
    found: [{ key: 'claude:other', where: 'other-company' }],
  };
  const client = {
    async call(name, params) {
      if (name === 'accounts.detect') return report;
      if (name === 'accounts.useFound') {
        assert.deepEqual(params, { key: 'claude:default' });
        return { id: 'plan' };
      }
      if (name === 'accounts.list') return [{ id: 'plan', provider: 'claude', auth: 'cli', state: 'ok', enabled: true }];
      assert.fail(name);
    },
  };
  await assert.rejects(usePlan(client, 'claude'), /not an API key/);
  report.clis[0].method = 'claude';
  await assert.rejects(usePlan(client, 'claude'), /No default Claude/);
  report.found.push({ key: 'claude:default', where: 'this-pc', declined: true });
  await assert.rejects(usePlan(client, 'claude'), /No default Claude/);
  report.found[1].declined = false;
  assert.equal(await usePlan(client, 'claude'), 'plan');
});

test('one turn pins the agent, matches the task by origin and checks this run in the journal', async () => {
  const run = { id: 'r', agentId: 'm', conversationId: 'c', accountId: 'plan', engine: 'claude', model: 'haiku', status: 'done', endedAt: 1 };
  let sent = 0;
  let journal = [run];
  const client = {
    events: [],
    async call(name, params) {
      switch (name) {
        case 'models.list': return [{ id: 'haiku', provider: 'claude', available: true, efforts: ['low'] }];
        case 'agents.list': return [{ id: 'm', template: 'manager' }];
        case 'agents.update': assert.deepEqual(params, { id: 'm', patch: { modelPolicy: { pin: 'haiku', effort: 'low' } } }); return;
        case 'chats.create': return { id: 'c' };
        case 'events.subscribe': assert.deepEqual(params.topics, ['tasks', 'runs:m', 'chat:c']); return;
        case 'messages.send': assert.equal(params.conversationId, 'c'); sent++; return;
        case 'agents.runs': return journal;
        default: assert.fail(name);
      }
    },
    async waitFor(event, matches) {
      const row = event === 'run.upserted' ? run : event === 'task.upserted'
        ? { title: 'Real tool check', origin: { source: 'chat:c' } }
        : { conversationId: 'c', authorId: 'm', state: 'final', body: 'pong' };
      assert.ok(matches(row));
      return row;
    },
  };
  assert.equal(await checkTurn(client, 'claude', 'plan'), run);
  assert.equal(sent, 1);
  journal = [{ ...run, id: 'earlier' }];
  await assert.rejects(checkTurn(client, 'claude', 'plan'), /journaled/);
});
