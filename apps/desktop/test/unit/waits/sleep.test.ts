// Falling asleep (wake.me {sleep: true}, waits/sleep.ts): with nothing set it holds until someone writes, over a restart too; a
// message of the same step that did not go out keeps the agent awake, in either order; a line that still reaches the running
// turn ends it; a send that is the turn's last step is an end, not sleep.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { endsAsked, noteChatRun } from '../../../src/runtime/agents/chat-tool.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { wakeTools } from '../../../src/runtime/tools/builtin/wake.ts';
import { Waits } from '../../../src/runtime/waits/service.ts';
import { sleepOf } from '../../../src/runtime/waits/sleep.ts';
import { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import { agent, harness, tick } from '../chat/harness.ts';
import { boot } from '../integration/world.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const s = h.services as RuntimeServices;
  s.runs = { item: () => undefined, get: () => undefined } as never;
  s.waits = new Waits(s).join(new RuntimeClock(s, { timers: { set: () => 0, clear: () => {} } }));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const run = async (name: string, args: Record<string, unknown>) => {
    const ctx = { agent: h.org.get('ag_ava')!, runId: 'run_ava', mode: 'general', conversationId: chat.id, services: s, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext;
    const out = await [...chatTools, ...wakeTools].find((tool) => tool.name === name)!.run(args as never, ctx);
    return out.content.map((part) => part.type === 'text' ? part.text : '').join('\n');
  };
  return {
    ...h, s, chat, by: () => sleepOf(s, 'ag_ava')?.by,
    send: (text: string, more = {}) => run('chat.send', { to: chat.id, text, ...more }), sleep: (args = {}) => run('wake.me', { sleep: true, ...args }),
    wrote: () => { h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Wait, one more thing.', deliver: false }); },
  };
}

test('with nothing set it sleeps until someone writes; without sleep the same call only lists', async () => {
  const h = setup();
  assert.match(await h.sleep({ sleep: false }), /^Nothing is set\./);
  assert.equal(h.by(), undefined);
  assert.match(await h.sleep(), /^Nothing is set: I sleep until someone writes\./);
  assert.equal(h.by(), 'run_ava');
});

test('an answer and sleep in one step, in either order: it went out, so it sleeps', async () => {
  for (const order of [['send', 'sleep'], ['sleep', 'send']]) {
    const h = setup();
    for (const step of order) await (step === 'send' ? h.send('Done.') : h.sleep());
    assert.equal(h.by(), 'run_ava', order.join(', '));
  }
});

test('a send that was held or went nowhere is not slept over, in either order; the next sleep is its decision again', async () => {
  for (const bad of ['held', 'nowhere']) for (const first of ['send', 'sleep']) {
    const h = setup();
    if (bad === 'held') h.wrote();
    const send = () => h.send('Bye.', bad === 'held' ? {} : { to: 'ch_nowhere' });
    if (first === 'send') {
      await send();
      assert.match(await h.sleep(), /Not asleep: my last message did not go out\./);
    } else {
      await h.sleep();
      assert.match(await send(), /I am still awake\./);
    }
    assert.equal(h.by(), undefined, `${bad}, first ${first}`);
    await h.sleep();
    assert.equal(h.by(), 'run_ava', 'asked again, it sleeps');
  }
});

test('where the engine ends the turn with the step, a send that failed beside the sleep wakes it with the reason', async () => {
  const h = setup();
  const release = noteChatRun('run_ava');
  try {
    const look = endsAsked('run_ava');
    await h.sleep();
    assert.equal(look(), true, 'the sleep ends the turn');
    await h.send('Bye.', { to: 'ch_nowhere' });
    assert.equal(h.by(), undefined);
    assert.match(h.s.wakes.list('ag_ava').map((wake) => wake.note).join('\n'), /^My last message did not go out, so I am awake again: .*ch_nowhere/);
  } finally { release(); }
});

test('a send that is the last step ends the turn, and that alone is no sleep', async () => {
  const h = setup();
  const release = noteChatRun('run_ava');
  try {
    await h.send('All done.', { done: true });
    assert.equal(endsAsked('run_ava')(), true);
    assert.equal(h.by(), undefined);
  } finally { release(); }
});

test('sleep holds over a restart; a line that still reaches the turn that chose it ends it', async () => {
  let go = () => {};
  const working = new Promise<void>((resolve) => { go = resolve; });
  const w = boot({ agents: [agent('ag_ava', 'Ava')], brain: async (turn) => { await turn.call('wake.me', { sleep: true }); if (w.turns.length === 1) await working; return { text: 'ok' }; } });
  w.services.waits = new Waits(w.services).join(w.scheduler as RuntimeClock);
  const call = w.services.tools.call.bind(w.services.tools);
  w.services.tools.call = (async (name: string, args: unknown, ctx: Omit<ToolContext, 'services'>, id: string) =>
    (name === 'wake.me' ? wakeTools[0].run(args as never, { ...ctx, services: w.services }) : call(name, args, ctx, id))) as typeof w.services.tools.call;
  w.engine.steer = async () => true;
  w.start();
  const chat = w.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  w.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Good night' });
  for (let i = 0; i < 50; i++) await tick();
  assert.ok(sleepOf(w.services, 'ag_ava')?.by, 'it chose to, and its turn still runs');
  w.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'One more thing' });
  for (let i = 0; i < 50; i++) await tick();
  assert.equal(sleepOf(w.services, 'ag_ava'), undefined, 'the line woke it');
  go();
  await w.settle();
  w.clock.advance(60_000);
  w.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Good night now' });
  await w.settle();
  const slept = sleepOf(w.services, 'ag_ava');
  assert.ok(slept?.by);
  const again = boot({ agents: [agent('ag_ava', 'Ava')], brain: async () => ({ text: 'ok' }), db: w.db, clock: w.clock });
  again.start();
  await again.settle();
  assert.deepEqual(sleepOf(again.services, 'ag_ava'), slept);
  assert.equal(again.turns.length, 0, 'and nothing runs for it');
});
