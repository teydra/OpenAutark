// 08.12.2026: a line the person sends before the turn has its engine is refused, and reaches the turn's first request once
// the engine is there – through the real dispatcher, TurnExecutor and Claude engine (scripted CLI), so an `await` between
// bindTurn and engine.run fails here (turn.ts bindTurn). And what a turn had of a chat never counts a line only offered.
// Owns: these assertions only. Never: a real Claude Code binary, network or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import { bindTurn, TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { hadTo, type TurnControl } from '../../../src/runtime/agents/turn-types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { claudeAccount, claudeSetup, until } from '../engines/claude-fixture.ts';
import { setup } from './fixture.ts';

test('real TurnExecutor: a line refused before the engine existed is in the first request, not left to the 2 s retry', async () => {
  const h = setup();
  const claude = claudeSetup({ turn: (_call, session) => [
    { type: 'stream_event', event: { type: 'message_start', message: { id: 'step', model: 'claude-opus-5-5' } } },
    { type: 'result', subtype: 'success', is_error: false, result: '<idle/>', session_id: session },
  ] });
  const account = claudeAccount();
  let built!: () => void;
  let started!: () => void;
  let inputFixed = false;
  let fixedAt = Infinity;
  const building = new Promise<void>((resolve) => { built = resolve; });
  const preparing = new Promise<void>((resolve) => { started = resolve; });
  // The turn's input is fixed at the lines there now; preparing it still takes a moment, and no engine is bound yet.
  h.services.context.prepare = async (input) => {
    if (inputFixed) return;
    fixedAt = h.chats.messages(input.conversationId, { afterSeq: input.sinceSeq }).at(-1)?.seq ?? input.sinceSeq;
    inputFixed = true;
    await building;
  };
  const write = claude.files.writeFile;
  claude.files.writeFile = async (file: string, data: string) => { await preparing; await write(file, data); }; // the CLI's setup takes a moment
  Object.assign(h.services, {
    router: { route: async () => h.route },
    engines: { get: () => claude.engine },
    accounts: { get: () => account, updateLimits: () => {} },
  });
  h.services.context.delta = (input) => {
    const lines = h.chats.messages(input.conversationId, { afterSeq: input.sinceSeq }).filter((message) => message.authorId === HUMAN_ID && message.seq <= fixedAt);
    return { text: lines.map((message) => message.body).join('\n'), images: [], lastSeq: lines.at(-1)?.seq ?? input.sinceSeq };
  };
  const executor = new TurnExecutor(() => h.services);
  let control: TurnControl | undefined;
  let outcome: Promise<unknown> | undefined;
  const dispatcher = new DispatcherImpl({
    services: () => h.services,
    executor: { execute: (request) => {
      control ??= request.control;
      const run = executor.execute(request);
      outcome ??= run;
      return run;
    } },
  });
  h.services.dispatcher = dispatcher;
  h.scheduler.start();
  dispatcher.start();

  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'make the logo red' });
  await until(() => inputFixed);
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'No, blue.' });
  await until(() => false, 20);
  assert.equal(control!.engine, undefined, 'no engine yet: the line is refused');
  assert.equal(control!.steeredSeq, 0);

  built();
  await until(() => control!.steeredSeq > 0, 400);
  assert.ok(control!.steeredSeq > 0, 'offered as soon as the turn had its engine');
  assert.equal(claude.cli.of('turn').length, 0, 'the CLI is still being prepared');
  started();
  await outcome;

  const users = claude.cli.of('turn')[0].child.lines.filter((line: any) => line?.type === 'user') as any[];
  assert.equal(users.length, 1, 'one request');
  assert.match(users[0].message.content.map((part: any) => part.text).join('\n'), /make the logo red[\s\S]*No, blue\./);
  await dispatcher.stop();
});

test('a line only offered is not counted as seen, also once the turn is rebuilt without it', () => {
  const h = setup();
  const control: TurnControl = {
    lastSeq: 4, steeredSeq: 7, others: new Map([['ch_other', { seq: 9 }]]),
    unconfirmed: new Set([{ conversationId: h.chat.id, after: 4, upTo: 7 }, { conversationId: 'ch_other', after: 2, upTo: 9 }]),
  };
  assert.equal(hadTo(control, h.chat.id, h.chat.id), 4);
  assert.equal(hadTo(control, 'ch_other', h.chat.id), 2);
  assert.equal(hadTo(control, 'ch_none', h.chat.id), 0);
  bindTurn(h.request({ control }), { ...h.routed(), lastSeq: 5 }); // a renewal or failover whose input stops before the line
  assert.equal(hadTo(control, h.chat.id, h.chat.id), 5, 'offered up to 7, seen up to its input');
  bindTurn(h.request({ control }), { ...h.routed(), lastSeq: 7 }); // one whose input holds it
  assert.equal(hadTo(control, h.chat.id, h.chat.id), 7);
});
