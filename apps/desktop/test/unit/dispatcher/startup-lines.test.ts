// 08.12.2026 (benchmark S5: a correction sent while a turn was starting was read only after the old job): every line the
// person sends while a Claude turn starts – before the turn has its engine, or while the CLI is being prepared – is in
// the turn's first request, in the order sent. The real dispatcher and chats with the real Claude engine on a scripted CLI.
// Owns: these assertions only. Never: a real Claude Code binary, network or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { bindTurn } from '../../../src/runtime/agents/turn.ts';
import type { RoutedTurn } from '../../../src/runtime/agents/turn-types.ts';
import { claudeAccount, claudeSetup } from '../engines/claude-fixture.ts';
import { turnInput } from '../engines/fakes.ts';
import { flush, setup } from './fakes.ts';

/** Tom's turn starts: `building` lines come before it has its engine, `preparing` ones while the engine sets up its CLI. */
async function start(building: string[], preparing: string[]) {
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.dispatcher.start();
  const asked = h.chats.send({ conversationId: chat.id, body: 'make the logo red', authorId: 'human' });
  await flush();
  const call = h.executor.last();
  call.request.control.engine = undefined; // before bindTurn: the turn is still being built

  const claude = claudeSetup({ turn: (_call, session) => [
    { type: 'stream_event', event: { type: 'message_start', message: { id: 'step', model: 'claude-opus-5-5' } } },
    { type: 'result', subtype: 'success', is_error: false, result: 'Done', session_id: session },
  ] });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const write = claude.files.writeFile;
  claude.files.writeFile = async (file: string, data: string) => { await gate; await write(file, data); }; // the setup takes a moment

  let last = asked;
  const send = async (body: string) => { last = h.chats.send({ conversationId: chat.id, body, authorId: 'human' }); await flush(); };
  for (const body of building) await send(body);
  // As turn.ts does it: the turn gets its engine, then the engine runs.
  bindTurn(call.request, { engine: claude.engine, lastSeq: asked.seq, route: { modelId: 'claude:claude-opus-5-5', effort: 'medium' }, modelName: 'Claude Opus 5.5', model: 'claude-opus-5-5', account: claudeAccount() } as unknown as RoutedTurn);
  const running = claude.engine.run(turnInput({ runId: call.request.runId, model: 'claude-opus-5-5', account: claudeAccount() }).input);
  await flush();
  for (const body of preparing) await send(body);
  assert.equal(claude.cli.of('turn').length, 0, 'still starting');
  release();
  assert.equal((await running).stop, 'done');

  const users = claude.cli.of('turn')[0].child.lines.filter((line: any) => line?.type === 'user') as any[];
  assert.equal(users.length, 1, 'nothing came after the first request');
  assert.equal(call.request.control.steeredSeq, last.seq);
  assert.equal(call.request.control.unconfirmed?.size, 0, 'the model request had them');
  call.finish();
  await flush();
  return users[0].message.content.map((part: any) => part.text).join('\n') as string;
}

function both(first: string) {
  assert.match(first, /No, blue\.[\s\S]*And a white background\./, 'both, in the order sent');
  for (const body of ['No, blue.', 'And a white background.']) assert.equal(first.split(body).length, 2, 'each once');
}

test('two lines sent while the CLI is prepared are both in the first request', async () => {
  both(await start([], ['No, blue.', 'And a white background.']));
});

test('two lines sent before the turn has its engine are in the first request – not left to the 2 s retry', async () => {
  both(await start(['No, blue.', 'And a white background.'], []));
});

test('a line before the engine and one during preparation arrive together, each once', async () => {
  both(await start(['No, blue.'], ['And a white background.']));
});
