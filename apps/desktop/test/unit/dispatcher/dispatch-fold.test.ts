// B-080 (owner 08.11.2026: a new line goes into the running turn "mittendrin", as in Codex and Claude Code): a fold the
// engine refused while its turn could not take it yet is tried again until it lands (dispatch-fold.ts); folds of one chat
// run one after another; a person's line in a group chat reaches every member's running turn wherever it works
// (dispatcher.hear: the group frame, no waiting line, no pick of that chat); an important line from another chat is
// folded into the running turn instead of cutting it; a call voice's hand-over reaches the agent's running turn wherever
// it runs, and the call's chat runs next.
// Owns: these assertions only. Never: real engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { FoldRetries } from '../../../src/runtime/agents/dispatch-fold.ts';
import type { SteerResult } from '../../../src/runtime/agents/dispatch-steer.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { flush, setup } from './fakes.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('a refused fold is tried again while the turn runs, until it lands; a held or finished one is not', async () => {
  const folds = new FoldRetries(5);
  const results: SteerResult[] = ['refused', 'refused', 'all'];
  let tries = 0;
  const first = await folds.fold('tom:a', async () => results[tries++]!, () => true);
  assert.equal(first, 'refused');
  assert.equal(folds.armed('tom:a'), true);
  await wait(40);
  assert.equal(tries, 3, 'tried until the engine took it');
  assert.equal(folds.armed('tom:a'), false);

  let held = 0;
  await folds.fold('tom:b', async () => { held++; return 'held'; }, () => true);
  await wait(20);
  assert.equal(held, 1, 'a held line waits for the next turn: no retry');

  let ended = 0;
  let running = true;
  await folds.fold('tom:c', async () => { ended++; return 'refused'; }, () => running);
  running = false;
  await wait(20);
  assert.equal(ended, 1, 'the turn ended: the queued wake brings the line');
  folds.stop();
});

test('folds of one agent and chat run one after another (two quick lines: no line twice)', async () => {
  const folds = new FoldRetries(5);
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const a = folds.fold('tom:a', async () => { order.push('a start'); await gate; order.push('a end'); return 'all'; }, () => true);
  const b = folds.fold('tom:a', async () => { order.push('b'); return 'all'; }, () => true);
  await wait(5);
  assert.deepEqual(order, ['a start'], 'the second waits for the first');
  release();
  await Promise.all([a, b]);
  assert.deepEqual(order, ['a start', 'a end', 'b']);
  folds.stop();
});

function team() {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  const a = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const b = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  return { h, a, b };
}

function steerable(call: { request: { control: { engine?: Engine } } }): string[] {
  const texts: string[] = [];
  call.request.control.engine = { steer: async (_runId: string, text: string) => { texts.push(text); return true; } } as unknown as Engine;
  return texts;
}

test('an important line from another chat goes into the running turn instead of cutting it; that chat runs next', async () => {
  const { h, a, b } = team();
  h.chats.send({ conversationId: b.id, body: 'publish the release notes', authorId: 'human' });
  await flush();
  const running = h.executor.last();
  const texts = steerable(running);
  h.chats.send({ conversationId: a.id, body: 'Call me now', authorId: 'human', priority: 'important' });
  await flush();
  assert.equal(texts.length, 1);
  assert.match(texts[0], /^New lines while I work:[\s\S]*\(important\) Call me now$/);
  assert.ok(texts[0].includes(a.id), 'the folded line carries its chat in its label');
  assert.doesNotMatch(texts[0], /closing words/, 'CEO 19.12.2026: no receiver of closing words is named');
  assert.doesNotMatch(texts[0], /after this turn/, 'nothing tells it to wait');
  assert.equal(running.request.signal.aborted, false, 'not cut');
  running.finish();
  await flush();
  assert.equal(h.executor.last().request.conversationId, a.id, 'the chat of the important line runs next');
});

test('a call voice hands something on (KI-Runde 17.11.2026, decision 8.1): it reaches the agent\'s running turn in another chat, and the call\'s chat runs next', async () => {
  const { h, a, b } = team();
  h.chats.send({ conversationId: b.id, body: 'publish the release notes', authorId: 'human' });
  await flush();
  const running = h.executor.last();
  const texts = steerable(running);
  (running.request.control.engine as unknown as { id: string }).id = 'claude';
  h.chats.send({ conversationId: a.id, body: 'Stopp den Deploy.', authorId: 'human', silent: true, meta: { call: { id: 'call_1', participant: 'device:pc', name: 'PC' } } }); // the call line, stored quiet
  await flush();
  assert.equal(texts.length, 0, 'the quiet call line itself is not folded in: the voice decides');
  assert.equal(await h.dispatcher.relay(running.request.agentId, a.id, '[Live call: my live voice passes this on now] Stop the deploy.', 'now'), true, 'steered, though the turn runs in another chat');
  assert.deepEqual(texts, ['[Live call: my live voice passes this on now] Stop the deploy.']);
  assert.equal(running.request.signal.aborted, false, 'nothing is cut');
  running.finish();
  await flush();
  assert.equal(h.executor.last().request.conversationId, a.id, 'the call\'s chat runs next');
  h.executor.last().finish();
  await flush();
  assert.equal(await h.dispatcher.relay('ag_tom', a.id, 'later', 'next'), false, 'an idle agent: not steered (the voice wakes it)');
});
