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
// And the second half of the idea, "when they self want to ... chats from other agents": the second check gives a part a job
// whose lines come from a colleague, over days; it takes the chat of the two agents, by itself or from its origin, and answers
// there, also when the colleague asks something else. The third is the everyday case, "it's not that every day": parts with one piece each come back and take no place.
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

/** The calls in these runs that give a part a place. */
async function placings(client, runIds) {
  const items = (await Promise.all(runIds.map((runId) => client.call('runs.items', { runId })))).flat();
  return items.filter((item) => item.kind === 'tool_call' && /split_tell/.test(item.name) && /"stay"\s*:/.test(String(item.data?.args)));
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
    // One turn answers a line; that it adds a second sentence to its own answer (a slip it corrects) is the model's matter.
    assert.equal(new Set(fresh.filter((message) => pattern.test(message.body)).map((message) => message.runId)).size, 1, 'one turn answered it');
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

test(`real ${provider ?? 'provider'}: a part takes the chat with a colleague and answers the colleague there`, { skip: !provider, timeout: 1_800_000 }, async (t) => {
  const live = await startRuntime({ fake: false, keepData: true });
  t.after(async () => {
    await live.stop().catch(() => undefined);
    if (process.env.WORKFORCE_E2E_KEEP !== '1') await rm(live.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
    else t.diagnostic(`data kept in ${live.dataDir}`);
  });
  const { client } = live;
  const model = await prepare(client);
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  const lea = await client.call('agents.create', { name: 'Lea', role: 'counts the visitors of the garden', managerId: manager.id });
  const pin = { modelPolicy: { pin: model.id, effort: model.efforts.includes('low') ? 'low' : model.defaultEffort } };
  for (const id of [manager.id, lea.id]) await client.call('agents.update', { id, patch: pin });
  t.diagnostic(`model ${model.id}`);
  const office = await client.call('chats.create', { title: 'Office', agentIds: [manager.id] });
  const desk = await client.call('chats.create', { title: 'Counting', agentIds: [lea.id] });
  await client.call('events.subscribe', { topics: ['chats', 'tasks', `runs:${manager.id}`, `runs:${lea.id}`] });

  const runs = async (id) => client.call('agents.runs', { id, limit: 200 }); // the main turns only
  const quiet = () => until('no main turn runs', async () => ([...await runs(manager.id), ...await runs(lea.id)].every((run) => run.endedAt !== undefined) ? true : undefined));
  const splits = async () => (await client.call('splits.list', { agentId: manager.id })).flatMap((group) => group.splits);
  const resting = () => until('a part rests in a chat', async () => (await splits()).find((split) => split.waits?.stays === true && split.status === 'queued'));
  const ofPart = (id) => [...new Set(client.events.filter((frame) => frame.event === 'run.upserted' && frame.data.splitId === id).map((frame) => frame.data.id))];

  // ---- the two know each other: their chat is there before the person speaks of it
  await client.call('messages.send', { conversationId: desk.id, body: 'Please say hello to the Manager in the chat between you two, in one line: you count the visitors of the garden. When he answers, there is nothing more to do.' });
  const place = await until('the chat of the two agents', async () => (await client.call('chats.list', { includeHidden: true })).find((chat) => (chat.members ?? []).filter((member) => !member.leftAt).map((member) => member.memberId).sort().join() === [manager.id, lea.id].sort().join()));
  await until('her hello there', async () => (await client.call('messages.list', { conversationId: place.id, limit: 200 })).find((message) => message.authorId === lea.id && message.state === 'final'));
  await sleep(3000); // the Manager's turn on it starts
  await quiet();

  // ---- the person names the job, not the way: how the part gets Lea's lines is the part's own matter
  await runEndedAfter(client, (run) => run.agentId === manager.id && !run.splitId, () => client.call('messages.send', {
    conversationId: office.id,
    body: 'Over the next days Lea writes you the number of garden visitors, one line a day, in the chat between her and you. Please give this to one part of you: each time a number comes, it answers Lea there with the total so far. Tell the part only this job; how it gets her lines it decides itself. You and I go on with other things here.',
  }), TURN);
  const keeper = await resting();
  await quiet();
  t.diagnostic(`the part "${keeper.title}": ${keeper.waits.line}`);
  t.diagnostic(`its brief: ${keeper.brief.replace(/\s+/g, ' ').slice(0, 700)}`);
  const byItself = (await placings(client, ofPart(keeper.id))).length > 0; // or its origin gave it: both are right, so the line says which
  assert.ok(byItself || (await placings(client, (await runs(manager.id)).map((run) => run.id))).length > 0, 'a call gave the part its place');
  t.diagnostic(`its place: ${byItself ? 'taken by the part itself' : 'given by its origin'}`);
  const settled = new Set((await runs(manager.id)).map((run) => run.id));
  const mainThere = async () => (await runs(manager.id)).filter((run) => !settled.has(run.id) && run.conversationId === place.id).map((run) => run.id);

  /** Lea writes the number to the Manager; the part answers her there with the total, once. */
  const day = async (ago, number, total) => {
    const date = new Date(Date.now() - ago * 86_400_000).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const known = new Set((await client.call('messages.list', { conversationId: place.id, limit: 200 })).map((message) => message.id));
    const fresh = async () => (await client.call('messages.list', { conversationId: place.id, limit: 200 })).filter((message) => !known.has(message.id) && message.kind !== 'status' && message.state === 'final');
    await client.call('messages.send', { conversationId: desk.id, body: `On ${date}, ${number} visitors came to the garden. Please write the date and that number to the Manager in the chat you two have, in one line. When he answers, there is nothing more to do.` });
    const said = new RegExp(`\\b${total}\\b`);
    await until(`the total ${total}`, async () => ((await fresh()).some((message) => message.authorId === manager.id && said.test(message.body)) ? true : undefined));
    await resting();
    await quiet();
    const lines = await fresh();
    t.diagnostic(`${date} with ${number}: ${lines.map((message) => `${message.authorId === lea.id ? 'Lea' : 'Manager'}: ${message.body.replace(/\s+/g, ' ').slice(0, 140)}`).join(' | ')}`);
    const own = new Set(ofPart(keeper.id));
    for (const message of lines.filter((one) => one.authorId === manager.id)) assert.ok(message.runId && own.has(message.runId), `the part wrote "${message.body.slice(0, 80)}", not the main turn`);
    assert.equal(new Set(lines.filter((message) => message.authorId === manager.id && said.test(message.body)).map((message) => message.runId)).size, 1, 'one turn answered it');
    assert.deepEqual(await mainThere(), [], 'no main turn ran in their chat');
  };
  // A whole date, else both hold the number back until the person confirms the day; totals no date can hold.
  await day(2, 140, 140);
  await day(1, 90, 230);

  // ---- a line there on something else comes to the part too: it answers, or has its origin answer
  const known = new Set((await client.call('messages.list', { conversationId: place.id, limit: 200 })).map((message) => message.id));
  await client.call('messages.send', { conversationId: desk.id, body: 'Something else: please ask the Manager in the chat you two have how much is 17 times 3, in one line. When he answers, there is nothing more to do.' });
  const answer = await until('an answer to the line on something else', async () => (await client.call('messages.list', { conversationId: place.id, limit: 200 })).find((message) => !known.has(message.id) && message.authorId === manager.id && message.kind !== 'status' && message.state === 'final' && /\b51\b/.test(message.body)));
  t.diagnostic(`something else: ${answer.body.replace(/\s+/g, ' ').slice(0, 140)} (${ofPart(keeper.id).includes(answer.runId) ? 'from the part' : 'from its origin'})`);
  assert.equal((await resting()).id, keeper.id, 'the part goes on resting there');
  await quiet();
  assert.deepEqual(await mainThere(), [], 'the line itself came to no main turn');
});

test(`real ${provider ?? 'provider'}: parts with one piece each come back and take no place`, { skip: !provider, timeout: 1_200_000 }, async (t) => {
  const live = await startRuntime({ fake: false, keepData: true });
  t.after(async () => {
    await live.stop().catch(() => undefined);
    if (process.env.WORKFORCE_E2E_KEEP !== '1') await rm(live.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
    else t.diagnostic(`data kept in ${live.dataDir}`);
  });
  const { client } = live;
  const model = await prepare(client);
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  await client.call('agents.update', { id: manager.id, patch: { modelPolicy: { pin: model.id, effort: model.efforts.includes('low') ? 'low' : model.defaultEffort } } });
  t.diagnostic(`model ${model.id}`);
  const garden = await client.call('chats.create', { title: 'Garden', agentIds: [manager.id] });
  await client.call('events.subscribe', { topics: ['chats', `runs:${manager.id}`] });
  const splits = async () => (await client.call('splits.list', { agentId: manager.id })).flatMap((group) => group.splits);

  await client.call('messages.send', {
    conversationId: garden.id,
    body: 'I need one friendly sentence each on roses, tulips and lavender for a garden sign. Please let three parts of you write them side by side, one flower each, and then post all three sentences here.',
  });
  const over = await until('three parts are over', async () => { const all = await splits(); return all.length >= 3 && all.every((split) => OVER.includes(split.status)) ? all : undefined; });
  t.diagnostic(over.map((split) => `"${split.title}" ${split.status} after ${split.runs}`).join(' | '));
  const answer = await until('the three sentences', async () => (await client.call('messages.list', { conversationId: garden.id, limit: 200 })).find((message) => message.authorId === manager.id && message.state === 'final' && ['rose', 'tulip', 'lavender'].every((word) => message.body.toLowerCase().includes(word))));
  t.diagnostic(answer.body.replace(/\s+/g, ' ').slice(0, 300));
  for (const split of over) assert.deepEqual([split.status, split.runs], ['done', 1], `"${split.title}" came back after one turn`);
  const all = [...new Set(client.events.filter((frame) => frame.event === 'run.upserted' && frame.data.agentId === manager.id).map((frame) => frame.data.id))];
  assert.equal((await placings(client, all)).length, 0, 'nobody took or gave a place');
});
