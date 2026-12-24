// End-to-end (RT10, the P14 scenario): which model and effort each turn runs on, over the real headless runtime
// (built app/runtime-cli.mjs) with real WebSocket RPC. The deterministic fake engine lists real model ids
// (WORKFORCE_FAKE_MODELS), so the catalog merges them with the shipped priors – real names, tiers, strengths and
// efforts – and every turn goes through the real router.
// The rule is the one of routing/router.ts (14.12.2026, one model per agent – the kind of work no longer picks it): what is
// chosen (the agent's own model, else the company's), else the model the live session is on, else the best connected one.
// Which listed model is the best changes with every new priors table, so it is read from the catalog, never named here.
// Covers: nothing chosen → the best connected model; the company's choice goes before it, with its quiet model_switched
// line; the choice taken back, the running session keeps its model, for another kind of work too; the agent's own
// model.set {effort: max} holds for its next turn only, with its quiet line; routing.preview names what then really runs.
// Run: npm run build && node --test test/e2e/runtime-routing.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_EVENTS, runEndedAfter, startRuntime, waitForNew, waitModels } from './lib/runtime-client.mjs';

/** No fake-1: only models the priors know, clearly apart. */
const MODELS = 'gpt-6.1-sol,claude-opus-5-5,claude-haiku-5-5';
const LISTED = MODELS.split(',').map((model) => `compatible:${model}`);
const TIERS = ['small', 'strong', 'frontier'];
const CODING = 'Fix the TypeScript bug in the parser and add a unit test.';
const REMOTION = 'Now build a Remotion animation of the parser results with smooth keyframes.';
/** routing/router.ts BEST_TEXT, COMPANY_TEXT, ON_TEXT and EFFORT_TEXT: the route reasons. */
const BEST = 'best available';
const COMPANY = "the company's model";
const ON = 'continues on my model';
const ASKED = 'effort asked for';

const isSwitch = (conversationId) => (message) => message.conversationId === conversationId && message.kind === 'status' && message.meta?.status?.type === 'model_switched';
/** The chat's model_switched lines so far. */
const switchLines = async (client, conversationId) => (await client.call('messages.list', { conversationId, limit: 100 })).filter(isSwitch(conversationId));
/** What a run ran on and what routing.preview named, in the same shape. */
const ranOn = (run) => ({ modelId: run.model, effort: run.effort, by: run.route.by, reason: run.route.reason, category: run.route.category });
const named = ({ modelId, effort, by, reason, category }) => ({ modelId, effort, by, reason, category });

test('routing: the best model first, a choice before it, the session keeps its model, model.set for one step, the preview', { timeout: 240_000 }, async (t) => {
  const runtime = await startRuntime({ env: { WORKFORCE_FAKE_MODELS: MODELS } });
  t.after(() => runtime.stop());
  const { client } = runtime;
  await client.call('events.subscribe', { topics: ['chats', 'tasks', 'org', 'system'] });
  const models = new Map((await waitModels(client, LISTED)).map((model) => [model.id, model]));
  assert.ok(!models.has('compatible:fake-1'), 'only the listed models');
  const listed = LISTED.map((id) => models.get(id));
  /** The router's order for "the best": the tier first, then how smart the table says it is. */
  const rank = (model) => TIERS.indexOf(model.tier) * 1000 + model.smarts;
  assert.ok(listed.every((model) => Number.isFinite(rank(model))), 'the catalog merged the listing with the shipped priors');
  const top = Math.max(...listed.map(rank));
  const weakest = listed.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  assert.ok(rank(weakest) < top, 'the listed models differ, or "the best" proves nothing');

  const agents = await client.call('agents.list');
  const manager = agents.find((agent) => agent.template === 'manager') ?? agents[0];
  assert.ok(manager, 'the first run seeds a manager');
  const vera = await client.call('agents.create', { name: 'Vera', managerId: manager.id, mode: 'general' });
  await client.call('events.subscribe', { topics: [`runs:${vera.id}`] });

  /** Sends a message as the person and resolves with Vera's turn on it once it ended. */
  const say = (conversationId, body) => runEndedAfter(client,
    (run) => run.agentId === vera.id && run.conversationId === conversationId && run.trigger === 'message',
    () => client.call('messages.send', { conversationId, body }));
  const preview = (conversationId, text) => client.call('routing.preview', { agentId: vera.id, conversationId, text });
  const companyModel = (value) => client.call('models.setUse', { use: 'work', value });
  const chat = await client.call('chats.create', { title: 'Parser', agentIds: [vera.id] });
  await client.call('events.subscribe', { topics: [`chat:${chat.id}`] });
  let best;

  await t.test('nothing chosen: the first turn runs on the best connected model', async () => {
    const before = await preview(chat.id, CODING);
    const run = await say(chat.id, CODING);
    assert.equal(run.status, 'done', run.error);
    assert.equal(rank(models.get(run.model)), top, `${run.model} is not the best of the listed models`);
    assert.deepEqual([run.effort, run.route.by, run.route.reason], ['medium', 'rules', BEST]);
    assert.deepEqual(ranOn(run), named(before), 'the preview named what ran');
    best = run.model;
  });

  await t.test("the company's model goes before the best one, and the chat says why", async () => {
    await companyModel(weakest.id);
    const run = await say(chat.id, CODING);
    assert.equal(run.status, 'done', run.error);
    assert.deepEqual([run.model, run.effort, run.route.by, run.route.reason], [weakest.id, 'medium', 'pin', COMPANY]);
    assert.deepEqual((await switchLines(client, chat.id)).map((line) => line.body), [`Vera → ${weakest.name} · medium – ${COMPANY}`]);
  });

  await t.test('the choice taken back, the running session keeps its model, for another kind of work too', async () => {
    await companyModel('auto');
    const lines = (await switchLines(client, chat.id)).map((line) => line.id);
    const run = await say(chat.id, REMOTION);
    assert.equal(run.status, 'done', run.error);
    // "the best available" would be another model: only the live session holds the turn here
    assert.deepEqual([run.model, run.effort, run.route.by, run.route.reason], [weakest.id, 'medium', 'previous', ON]);
    assert.deepEqual((await switchLines(client, chat.id)).map((line) => line.id), lines, 'no switch, no line');
  });

  await t.test('model.set {effort: max} holds for the next turn only, then the previous effort returns', async () => {
    const reply = waitForNew(client, MESSAGE_EVENTS, (message) => message.conversationId === chat.id && message.authorId === vera.id
      && message.state === 'final' && message.body.includes('model.set → '), 90_000);
    reply.catch(() => undefined);
    const asking = await say(chat.id, 'The Remotion animation timing is tricky. [[tool:model.set {"effort":"max","reason":"tricky timing"}]]');
    assert.equal(asking.status, 'done', asking.error);
    assert.deepEqual([asking.model, asking.effort], [weakest.id, 'medium'], 'the asking turn itself keeps its route');
    assert.match((await reply).body, /"appliesTo":"my next turn"/);

    // The requested turn runs at an effort I asked for: its quiet line (RT2); the effort after it leaves none.
    const lines = (await switchLines(client, chat.id)).map((line) => line.id);
    const liftedLine = waitForNew(client, 'message.created', isSwitch(chat.id), 90_000);
    liftedLine.catch(() => undefined);
    const lifted = await say(chat.id, 'Continue the Remotion animation.');
    assert.equal(lifted.status, 'done', lifted.error);
    assert.deepEqual([lifted.model, lifted.effort, lifted.route.effortBy, lifted.route.reason], [weakest.id, 'max', 'request', `${ON} · ${ASKED}`]);
    const liftedStatus = await liftedLine;
    assert.equal(liftedStatus.authorId, vera.id, 'the agent\'s own quiet line');
    assert.equal(liftedStatus.silent, true);
    assert.equal(liftedStatus.body, `Vera → ${weakest.name} · max – ${ASKED}`); // B-083: the agent's name
    assert.deepEqual(['from', 'to', 'effort'].map((key) => liftedStatus.meta.status.details[key]), [weakest.id, weakest.id, 'max']);

    const back = await say(chat.id, 'Polish the Remotion animation.');
    assert.equal(back.status, 'done', back.error);
    assert.deepEqual([back.model, back.effort, back.route.effortBy, back.route.reason], [weakest.id, 'medium', 'default', ON], 'back to the effort before');
    assert.deepEqual((await switchLines(client, chat.id)).map((line) => line.id), [...lines, liftedStatus.id], 'the return leaves no line');
  });

  await t.test('routing.preview names what then really runs, in a new chat too', async () => {
    // a third model: neither the best one nor the one the session is on, so the preview cannot be right by chance
    const third = listed.find((model) => model.id !== best && model.id !== weakest.id);
    for (const [value, by, reason] of [[third.id, 'pin', COMPANY], ['auto', 'previous', ON]]) {
      await companyModel(value);
      const fresh = await client.call('chats.create', { title: `Preview ${by}`, agentIds: [vera.id] });
      await client.call('events.subscribe', { topics: [`chat:${fresh.id}`] });
      const before = await preview(fresh.id, REMOTION);
      assert.deepEqual([before.modelId, before.effort, before.by, before.reason], [third.id, 'medium', by, reason]);
      const run = await say(fresh.id, REMOTION);
      assert.equal(run.status, 'done', run.error);
      assert.deepEqual(ranOn(run), named(before));
    }
  });
});
