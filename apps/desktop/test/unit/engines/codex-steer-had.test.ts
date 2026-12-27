// 26.1.15 (review of 25.12.2026): Codex answers turn/steer at once and keeps the line in a queue, so its yes is no model request.
// It echoes the line as a userMessage item with our clientUserMessageId as clientId when the line goes into the next request; after
// a compaction in the middle of a turn a request goes out without the queue. `taken` (the person's bold ticks) is called at the
// model's first new item or word after that echo, once, and never for a line no request had.
// Owns: these assertions only. Never: a real Codex (a scripted app-server; the order of its messages is that of 0.177.4).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { fakeFinder, fakeSpawn, testSupervisor, tick, turnInput, untilSeen, type FakeChild } from './fakes.ts';

/** A running turn on a scripted app-server; `say` sends one of its messages, `steer` gives a line and counts its `taken`. */
async function running(options: { refuse?: boolean } = {}) {
  const requests: any[] = [];
  let child: FakeChild | undefined;
  const { spawn } = fakeSpawn((call) => {
    child = call.child;
    call.child.onLine = (msg) => {
      if (!msg.method) return;
      requests.push(msg);
      const answer = (result: unknown) => call.child.send({ id: msg.id, result });
      if (msg.method === 'initialize') answer({ userAgent: 'fake' });
      else if (msg.method === 'thread/start') answer({ thread: { id: 'thr_1' } });
      else if (msg.method === 'turn/start') answer({ turn: { id: 'turn_1', status: 'inProgress' } });
      else if (msg.method === 'turn/steer' && !options.refuse) answer({ turnId: 'turn_1' });
      else if (msg.method === 'turn/interrupt') { answer({}); end('interrupted'); }
      else if (msg.id !== undefined) call.child.send({ id: msg.id, error: { code: -32600, message: 'no active turn to steer' } });
    };
  });
  const say = async (method: string, params: Record<string, unknown>) => { child!.send({ method, params: { threadId: 'thr_1', turnId: 'turn_1', ...params } }); await tick(); };
  const end = (status: string) => child!.send({ method: 'turn/completed', params: { threadId: 'thr_1', turn: { id: 'turn_1', status } } });
  const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0' });
  const { input } = turnInput({ runId: 'run_1' });
  const turn = engine.run(input);
  await untilSeen(() => requests.some((msg) => msg.method === 'turn/start'), 'the turn started');
  await say('item/started', { item: { id: 'c1', type: 'commandExecution', command: 'npm test' } });
  const steer = async (text: string) => {
    const line = { had: 0, id: '' };
    await engine.steer('run_1', text, () => { line.had++; });
    line.id = requests.filter((msg) => msg.method === 'turn/steer').at(-1)!.params.clientUserMessageId;
    return line;
  };
  const echo = async (id: string) => { for (const method of ['item/started', 'item/completed']) await say(method, { item: { id: `u-${id}`, type: 'userMessage', clientId: id, content: [] } }); };
  const finish = async (status = 'completed') => { end(status); await turn; await engine.dispose(); };
  return { engine, requests, say, steer, echo, finish };
}

const ANSWERS: Array<[string, Record<string, unknown>]> = [
  ['item/started', { item: { id: 'm1', type: 'agentMessage', text: '' } }],
  ['item/started', { item: { id: 'r1', type: 'reasoning', summary: [] } }],
  ['item/started', { item: { id: 'c2', type: 'commandExecution', command: 'ls' } }],
  ['item/agentMessage/delta', { itemId: 'm1', delta: 'Blue' }],
  ['item/reasoning/summaryTextDelta', { itemId: 'r1', summaryIndex: 0, delta: 'Blue' }],
];
for (const [method, params] of ANSWERS) {
  test(`codex: a steered line is had at the model's first sign after its echo (${method} ${(params.item as any)?.type ?? ''})`, async () => {
    const h = await running();
    const line = await h.steer('And make it blue');
    assert.ok(line.id, 'the line carries an id of ours');
    await h.say('item/completed', { item: { id: 'c1', type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0 } });
    assert.equal(line.had, 0, 'taken, and still in the queue');
    await h.echo(line.id);
    assert.equal(line.had, 0, 'on its way into the request');
    await h.say(method, params);
    assert.equal(line.had, 1);
    await h.say('item/started', { item: { id: 'm9', type: 'agentMessage', text: '' } });
    assert.equal(line.had, 1, 'told once');
    await h.finish();
  });
}

test('codex: a turn stopped while the line waits never had it', async () => {
  const h = await running();
  const line = await h.steer('And make it blue');
  await h.finish('interrupted');
  assert.equal(line.had, 0);
});

test('codex: a request without the queue (after a compaction) does not have the line; the next one does', async () => {
  const h = await running();
  const line = await h.steer('And make it blue');
  await h.say('item/started', { item: { id: 'x1', type: 'contextCompaction' } });
  await h.say('item/completed', { item: { id: 'x1', type: 'contextCompaction' } });
  await h.say('item/started', { item: { id: 'm1', type: 'agentMessage', text: '' } });
  await h.say('item/agentMessage/delta', { itemId: 'm1', delta: 'I go on' });
  assert.equal(line.had, 0, 'that request had no steered line');
  await h.echo(line.id);
  await h.say('item/started', { item: { id: 'm2', type: 'agentMessage', text: '' } });
  assert.equal(line.had, 1);
  await h.finish();
});

test('codex: after the echo, the end of an older step, a compaction, other input, a sub agent and token counts are no answer to it', async () => {
  const h = await running();
  const line = await h.steer('And make it blue');
  await h.echo(line.id);
  await h.say('item/completed', { item: { id: 'c1', type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0 } });
  await h.say('item/started', { item: { id: 'x1', type: 'contextCompaction' } });
  for (const type of ['functionCallOutput', 'subAgentActivity']) await h.say('item/started', { item: { id: type, type } }); // goes into the same request, or runs beside it
  await h.say('thread/tokenUsage/updated', { tokenUsage: { last: { inputTokens: 5, outputTokens: 1, totalTokens: 6 }, total: { totalTokens: 6 } } });
  assert.equal(line.had, 0);
  await h.finish('interrupted');
  assert.equal(line.had, 0);
});

test('codex: of two lines only the one that was echoed is had', async () => {
  const h = await running();
  const blue = await h.steer('And make it blue');
  const big = await h.steer('And big');
  assert.notEqual(blue.id, big.id);
  await h.echo(blue.id);
  await h.say('item/started', { item: { id: 'm1', type: 'agentMessage', text: '' } });
  assert.deepEqual([blue.had, big.had], [1, 0]);
  await h.finish();
});

test('codex: a refused line is never had, and the refusal still reaches the caller', async () => {
  const h = await running({ refuse: true });
  let had = 0;
  await assert.rejects(h.engine.steer('run_1', 'And make it blue', () => { had++; }));
  await h.echo(h.requests.find((msg) => msg.method === 'turn/steer')!.params.clientUserMessageId);
  await h.say('item/started', { item: { id: 'm1', type: 'agentMessage', text: '' } });
  assert.equal(had, 0);
  await h.finish();
});

test('codex: a note nobody waits for goes out as before, without an id', async () => {
  const h = await running();
  assert.equal(await h.engine.steer('run_1', 'A note'), true);
  assert.equal('clientUserMessageId' in h.requests.find((msg) => msg.method === 'turn/steer')!.params, false);
  await h.finish();
});
