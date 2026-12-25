// End-to-end with a REAL provider login (opt-in, uses the person's plan for about ten small turns):
//   WORKFORCE_E2E_REAL=claude  node --test test/e2e/runtime-real-staying-part.test.mjs   (or =codex)
//   WORKFORCE_E2E_MODEL=sonnet picks the first available model with that word in its id; without it the cheapest runs.
// The person's idea of 25.12.2026, in their own kind of words and with no tool named: one part of the Manager gets a task,
// answers there whenever a line comes, "and then it's shut up". The scripted twin (runtime-staying-part.test.mjs) proves the
// mechanics every night; this one proves that a real model finds the way by itself and that the part remembers its task:
//   - asked in plain words, the Manager gives one part the task as its place;
//   - the part answers each line there, the Manager's main turn never does, and the Manager answers elsewhere meanwhile;
//   - after a restart the same part still knows the earlier lines, and a restart in the middle of its turn loses none;
//   - told that this was all, the part ends.
// Skipped unless WORKFORCE_E2E_REAL is set.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { runEndedAfter, startRuntime } from './lib/runtime-client.mjs';

const provider = process.env.WORKFORCE_E2E_REAL;
const wanted = process.env.WORKFORCE_E2E_MODEL;
const OVER = ['done', 'failed', 'stopped', 'skipped'];
const TURN = 300_000;

async function until(what, find, timeoutMs = TURN) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const found = await find();
    if (found) return found;
    if (Date.now() > end) assert.fail(`in ${timeoutMs / 1000} s not seen: ${what}`);
    await sleep(500);
  }
}

/** Takes the login this PC offers for `provider` as a person does with "Use", keeps only it enabled and answers the model this check runs on. */
async function prepare(client) {
  const { found = [] } = await client.call('accounts.detect', { force: true });
  const offer = found.find((item) => item.key === `${provider}:default`);
  if (offer) await client.call('accounts.useFound', { key: offer.key });
  const accounts = await client.call('accounts.list');
  const account = accounts.find((item) => item.provider === provider && item.state === 'ok');
  assert.ok(account, `a logged-in ${provider} CLI is detected`);
  for (const other of accounts) if (other.id !== account.id) await client.call('accounts.update', { id: other.id, enabled: false });
  const models = (await client.call('models.list', { refresh: true })).filter((model) => model.provider === provider && model.available);
  const order = { cheap: 0, strong: 1, frontier: 2 };
  const sorted = [...models].sort((a, b) => (order[a.tier] ?? 1) - (order[b.tier] ?? 1) || (a.relCost ?? 1) - (b.relCost ?? 1));
  const model = wanted ? sorted.find((item) => item.id.includes(wanted)) : sorted[0];
  assert.ok(model, `${provider} lists ${wanted ? `a model with "${wanted}"` : 'models'}`);
  return model;
}

test(`real ${provider ?? 'provider'}: one part gets a task, answers there over restarts, and ends when told`, { skip: !provider, timeout: 2_400_000 }, async (t) => {
  let live = await startRuntime({ fake: false, keepData: true });
  const dataDir = live.dataDir;
  t.after(async () => {
    await live.stop().catch(() => undefined);
    if (process.env.WORKFORCE_E2E_KEEP !== '1') await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
    else t.diagnostic(`data kept in ${dataDir}`);
  });
  let { client } = live;
  const model = await prepare(client);
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  await client.call('agents.update', { id: manager.id, patch: { modelPolicy: { pin: model.id, effort: model.efforts.includes('low') ? 'low' : model.defaultEffort } } });
  t.diagnostic(`model ${model.id}`);
  const chat = await client.call('chats.create', { title: 'Office', agentIds: [manager.id] });
  const topics = { topics: ['chats', 'tasks', `runs:${manager.id}`] };
  await client.call('events.subscribe', topics);

  const runs = async () => client.call('agents.runs', { id: manager.id, limit: 200 }); // the main turns only: a part's stand with the part
  const quiet = () => until('no turn runs', async () => ((await runs()).every((run) => run.endedAt !== undefined) ? true : undefined));
  const splits = async () => (await client.call('splits.list', { agentId: manager.id })).flatMap((group) => group.splits);
  const resting = (id) => until('the part rests in its task', async () => (await splits()).find((split) => split.waits?.stays === true && split.status === 'queued' && (!id || split.id === id)));
  const written = async (place) => (await client.call('messages.list', { conversationId: place, limit: 200 })).filter((message) => message.authorId === manager.id && message.kind !== 'status' && message.state === 'final' && message.body.trim());
  const part = async (id) => (await splits()).find((split) => split.id === id);
  /** What the Manager wrote in the task since `known`, and that turns of the part wrote all of it (its newest, or one this client saw). */
  const news = async (known, keeper) => {
    const fresh = (await written(task.id)).filter((message) => !known.has(message.id));
    const own = new Set([(await part(keeper.id)).run?.id, ...client.events.filter((frame) => frame.event === 'run.upserted' && frame.data.splitId === keeper.id).map((frame) => frame.data.id)]);
    for (const message of fresh) assert.ok(message.runId && own.has(message.runId), `the part wrote "${message.body.slice(0, 80)}", not the main turn`);
    return fresh;
  };

  const task = await client.call('tasks.create', {
    conversationId: chat.id, to: manager.id, title: 'Garden diary',
    notes: 'Over the next days I write here what I plant and take out in the garden. Answer each of my lines here in one short sentence. I close this task myself when the season is over; until I write something there is nothing to do.',
  });
  await client.waitFor('run.upserted', (run) => run.agentId === manager.id && run.taskId === task.id && run.endedAt !== undefined, TURN);
  await quiet();

  // ---- in plain words: one part of you gets that task
  await runEndedAfter(client, (run) => run.agentId === manager.id && !run.splitId, () => client.call('messages.send', {
    conversationId: chat.id,
    body: 'Please give the task "Garden diary" to one part of you that stays there for the next days. When I write in that task, that part answers me there, not you. You and I go on with other things here.',
  }), TURN);
  const keeper = await resting();
  t.diagnostic(`the part "${keeper.title}": ${keeper.waits.line}`);
  await quiet();
  const settled = new Set((await runs()).map((run) => run.id));
  const mainThere = async () => (await runs()).filter((run) => !settled.has(run.id) && (run.conversationId === task.id || run.taskId === task.id)).map((run) => run.id);

  /** The person writes in the task; the part answers there, and rests again. `during` happens while its turn runs. */
  const line = async (body, pattern, during) => {
    const known = new Set((await written(task.id)).map((message) => message.id));
    await client.call('messages.send', { conversationId: task.id, body });
    if (during) await during();
    await until(`an answer to "${body}"`, async () => ((await news(known, keeper)).some((message) => pattern.test(message.body)) ? true : undefined));
    assert.equal((await resting(keeper.id)).id, keeper.id);
    await quiet();
    const fresh = await news(known, keeper);
    t.diagnostic(`"${body.slice(0, 60)}" → ${fresh.length} message(s): ${fresh.map((message) => message.body.replace(/\s+/g, ' ').slice(0, 160)).join(' | ')}`);
    assert.equal(fresh.filter((message) => pattern.test(message.body)).length, 1, 'the answer stands there once');
    assert.deepEqual(await mainThere(), [], 'no main turn ran in the task');
  };
  const restart = async () => {
    await live.stop();
    live = await startRuntime({ fake: false, dataDir, keepData: true });
    ({ client } = live);
    await client.call('events.subscribe', topics);
    await client.call('accounts.detect', { force: false });
  };

  await line('Today I planted 14 tulips.', /\S/);

  // ---- meanwhile the Manager answers in its own chat, and the part goes on resting
  const before = new Set((await written(chat.id)).map((message) => message.id));
  await runEndedAfter(client, (run) => run.agentId === manager.id && !run.splitId, () => client.call('messages.send', { conversationId: chat.id, body: 'What is 17 times 3? Only the number, please.' }), TURN);
  const own = (await written(chat.id)).filter((message) => !before.has(message.id)).map((message) => message.body).join('\n');
  assert.match(own, /51/, 'the Manager answers in its own chat');
  assert.doesNotMatch(own, /tulip/i, 'and says nothing of the task');
  await resting(keeper.id);

  // ---- a restart: the same part still knows what was planted
  await quiet();
  const turns = async () => [(await runs()).length, (await part(keeper.id)).runs];
  const count = await turns();
  await restart();
  await resting(keeper.id);
  await sleep(5000);
  assert.deepEqual(await turns(), count, 'the restart started no turn, neither a main one nor one of the part');
  await line('And 9 roses today. How many plants are that together now?', /\b23\b/);

  // ---- a restart in the middle of its turn, as an update of the app does it
  await line('I took 5 tulips out again. Wait 30 seconds with a shell command first, then tell me how many plants are left.', /\b18\b/, async () => {
    const run = await until('the part works on the line', async () => { const now = await part(keeper.id); return now.run && now.run.endedAt === undefined ? now.run : undefined; });
    await until('its command runs', async () => ((await client.call('runs.items', { runId: run.id })).some((item) => item.kind === 'tool_call' && /\b30\b/.test(JSON.stringify(item.data ?? {}))) ? true : undefined));
    await restart();
  });

  // ---- "and then it's shut up"
  await client.call('messages.send', { conversationId: task.id, body: 'That was all for this season, thank you. Please close this task, you are done here.' });
  const last = await until('the part is over', async () => (await splits()).find((split) => split.id === keeper.id && OVER.includes(split.status)));
  await quiet();
  t.diagnostic(`the part ended as ${last.status} after ${last.runs} turns; the task is ${(await client.call('tasks.get', { id: task.id })).status}`);
  assert.deepEqual(await mainThere(), [], 'the main turn never worked in the task');
  const switched = (await client.call('messages.list', { conversationId: task.id, limit: 200 })).filter((message) => message.meta?.status?.type === 'model_switched').map((message) => message.body);
  assert.deepEqual(switched, [], 'the task holds no line about the model the part began on');
});
