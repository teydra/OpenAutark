// End-to-end (25.12.2026, the person: one part gets a task, works there "for, like, ten days", and new messages in the task
// reach it): a part that stays with a task, over the real headless runtime (built app/runtime-cli.mjs, deterministic fake
// engine, real WebSocket RPC) and across two restarts of it, one clean and one a kill in the middle of its turn.
// The Manager gets the task, splits one part off there and gives it the task as its place (agents.split_tell {stay}). From then on
//   - no reminder about the open task wakes the Manager: its part looks after it;
//   - a line in the task starts that part and no main turn, and the part answers there once;
//   - in between it rests, and the Manager's own turn in another chat neither gets the task's lines nor ends the part;
//   - after a restart it still rests there, starts nothing by itself, and the next line reaches the same part;
//   - a kill in the middle of its turn loses no line and answers none twice;
//   - when the person finishes the task, the part is over.
// Each line of the person carries its answer as a scripted chat.send, so a line read twice would be answered twice.
// Run: npm run build && node --test test/e2e/runtime-staying-part.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { runEndedAfter, startRuntime } from './lib/runtime-client.mjs';

const OVER = ['done', 'failed', 'stopped', 'skipped'];
const say = (words, to, text) => `${words} [[tool:chat.send ${JSON.stringify({ to, text })}]]`;

/** Asks until `find` returns something; when it never does, `what` names it and `state` tells how things stand. */
async function until(what, find, state, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const found = await find();
    if (found) return found;
    if (Date.now() > end) assert.fail(`in ${timeoutMs / 1000} s not seen: ${what}${state ? `\n${JSON.stringify(await state(), null, 1)}` : ''}`);
    await sleep(250);
  }
}

async function gone(child) {
  if (child.exitCode === null && !child.signalCode) await new Promise((resolve) => { child.once('exit', resolve); });
}

test('a part that stays with a task answers there for days: over a restart and a kill, each line once, no main turn', { timeout: 420_000 }, async (t) => {
  let live = await startRuntime({ keepData: true });
  const dataDir = live.dataDir;
  t.after(async () => {
    if (live.child.exitCode === null && !live.child.signalCode) live.child.kill('SIGKILL');
    await gone(live.child);
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  let { client } = live;
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  assert.ok(manager, 'the first run seeds a manager');
  const chat = await client.call('chats.create', { title: 'Office', agentIds: [manager.id] });
  const topics = () => ({ topics: ['chats', 'tasks', `runs:${manager.id}`] });
  await client.call('events.subscribe', topics());

  const runs = async () => client.call('agents.runs', { id: manager.id, limit: 200 }); // the main turns only: a part's stand with the part
  const part = async () => (await client.call('splits.list', { agentId: manager.id })).flatMap((group) => group.splits).find((split) => split.title === 'Keeper');
  /** Whether a turn of the part wrote this message: its newest turn, or one that ran since this client is connected. */
  const byPart = async (message) => {
    const now = await part();
    return message.runId !== undefined && (now.run?.id === message.runId
      || client.events.some((frame) => frame.event === 'run.upserted' && frame.data.id === message.runId && frame.data.splitId === now.id));
  };
  /** For a failure: the part, the task and every turn so far. */
  const state = async () => ({
    part: await part(),
    task: await client.call('tasks.get', { id: task.id }).then((got) => ({ status: got.status, paused: got.ledger?.paused, waiting: got.ledger?.waiting })).catch((error) => String(error)),
    mainTurns: (await runs()).map((run) => [run.id, run.trigger, run.taskId ?? run.conversationId, run.status, run.endedAt === undefined ? 'runs' : 'ended'].join(' ')),
  });
  const rests = () => until('the part rests in its task', async () => { const now = await part(); return now?.waits?.stays === true && now.status === 'queued' ? now : undefined; }, state);
  /** What the Manager wrote in the task with exactly these words, and which run did. */
  const said = async (taskId, body) => (await client.call('messages.list', { conversationId: taskId, limit: 200 })).filter((message) => message.authorId === manager.id && message.body.trim() === body);
  const quiet = () => until('no turn runs', async () => ((await runs()).every((run) => run.endedAt !== undefined) ? true : undefined), state);

  // ---- the Manager gets a task and gives it to one part of itself, in its turn there
  const task = await client.call('tasks.create', { conversationId: chat.id, title: 'Look after the garden', to: manager.id });
  const split = JSON.stringify({ goal: 'Somebody looks after the garden task', parts: [{ title: 'Keeper', brief: 'Look after the garden task and answer there.' }] });
  await client.call('messages.send', { conversationId: task.id, body: `One part of you keeps this task [[tool:agents.split ${split}]] [[tool:agents.split_tell {"to":1,"stay":"$task"}]]` });
  const keeper = await rests();
  assert.match(keeper.waits.line, /garden/, 'it says where it stays');
  const gave = await until('the turn that gave the part its place', async () => {
    for (const run of await runs()) {
      if ((await client.call('runs.items', { runId: run.id })).some((item) => item.kind === 'tool_call' && /split_tell/.test(item.name))) return run;
    }
    return undefined;
  }, state);
  /** Main turns in the task since the part has it: there must be none, not even one that reminds the Manager of an open task. */
  const mainThere = async () => (await runs()).filter((run) => run.startedAt > gave.startedAt && (run.conversationId === task.id || run.taskId === task.id));
  await quiet();
  await sleep(2000); // a reminder starts right after the turn it follows
  assert.deepEqual((await mainThere()).map((run) => `${run.id} ${run.trigger}`), [], 'nothing reminded the Manager of the task its part has');

  /** The person writes in the task; the part answers there once, and rests again. */
  const line = async (words, answer) => {
    await client.call('messages.send', { conversationId: task.id, body: say(words, task.id, answer) });
    await until(`the answer "${answer}"`, async () => (await said(task.id, answer)).length || undefined, state);
    const now = await rests();
    await quiet();
    const answers = await said(task.id, answer);
    assert.equal(answers.length, 1, `"${answer}" stands there once`);
    assert.ok(await byPart(answers[0]), `the part itself wrote "${answer}"`);
    assert.equal(now.id, keeper.id, 'it is the same part');
    assert.deepEqual((await mainThere()).map((item) => item.id), [], 'no main turn ran in the task');
  };

  await line('Please water the roses.', 'The roses have water.');

  // ---- the Manager's own turn elsewhere: without the task's lines, and the part goes on resting
  const elsewhere = async (words) => {
    const run = await runEndedAfter(client, (item) => item.agentId === manager.id && !item.splitId, () => client.call('messages.send', { conversationId: chat.id, body: words }));
    const own = (await client.call('messages.list', { conversationId: chat.id, limit: 200 })).filter((message) => message.runId === run.id).map((message) => message.body).join('\n');
    assert.match(own, new RegExp(words.slice(0, 12)), 'the Manager answers in its own chat');
    assert.doesNotMatch(own, /water the roses|cut the hedge/i, 'and has none of the lines of the task');
    assert.equal((await rests()).id, keeper.id);
  };
  await elsewhere('What is for lunch today?');
  await line('Please cut the hedge.', 'The hedge is cut.');

  // ---- a clean restart: it rests on, nothing starts by itself, the next line reaches the same part
  await quiet();
  const turns = async () => [(await runs()).length, (await part()).runs];
  const before = await turns();
  await live.stop();
  await gone(live.child);
  live = await startRuntime({ dataDir, keepData: true });
  ({ client } = live);
  await client.call('events.subscribe', topics());
  assert.equal((await rests()).id, keeper.id, 'after the restart it still rests in its task');
  await sleep(3000);
  assert.deepEqual(await turns(), before, 'the restart started no turn, neither a main one nor one of the part');
  await line('Please feed the birds.', 'The birds are fed.');
  await elsewhere('And what is for dinner?');

  // ---- a kill in the middle of its turn
  await client.call('messages.send', { conversationId: task.id, body: `Please order new seeds. [[hang:bash {"command":"order-seeds"}]] [[tool:chat.send ${JSON.stringify({ to: task.id, text: 'The seeds are ordered.' })}]]` });
  const cut = await until('the part is in the middle of its command', async () => {
    const { run } = await part();
    if (!run || run.endedAt !== undefined) return undefined;
    return (await client.call('runs.items', { runId: run.id })).some((item) => item.kind === 'tool_call' && item.name === 'bash') ? run : undefined;
  }, state);
  live.child.kill('SIGKILL');
  await gone(live.child);
  live = await startRuntime({ dataDir, keepData: true });
  ({ client } = live);
  await client.call('events.subscribe', topics());
  await until('the answer after the kill', async () => (await said(task.id, 'The seeds are ordered.')).length || undefined, state);
  assert.equal((await rests()).id, keeper.id, 'the same part went on and rests again');
  await quiet();
  const ordered = await said(task.id, 'The seeds are ordered.');
  assert.equal(ordered.length, 1, 'the line that was cut off is answered once');
  assert.ok(await byPart(ordered[0]), 'by the part');
  assert.notEqual(ordered[0].runId, cut.id, 'in a turn after the kill');
  assert.deepEqual((await mainThere()).map((run) => run.id), [], 'no main turn took it');
  for (const old of ['The roses have water.', 'The hedge is cut.', 'The birds are fed.']) assert.equal((await said(task.id, old)).length, 1, `"${old}" was not written again`);

  // ---- the person finishes the task: the part is over
  await client.call('tasks.finish', { id: task.id, status: 'done' });
  const last = await until('the part is over', async () => { const now = await part(); return OVER.includes(now?.status) ? now : undefined; }, state);
  t.diagnostic(`the part ended as ${last.status} after ${last.runs} turns`);
  await quiet();
});
