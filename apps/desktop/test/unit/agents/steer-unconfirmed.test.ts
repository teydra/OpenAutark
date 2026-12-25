// 08.12.2026: a line an engine accepted but no model request had (Claude Code: written to stdin, never replayed before a
// request) is not read – the done turn leaves the cursor before it and the next turn gets it. A confirmed line is read.
// 6.1.39 (25.12.2026): only the session that was told has it: a run that goes on without that session has not read it.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { steerOther, steerTurn } from '../../../src/runtime/agents/dispatch-steer.ts';
import { isStaleMessageGroup, type WakeGroup } from '../../../src/runtime/agents/dispatch-groups.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { bindTurn } from '../../../src/runtime/agents/turn.ts';
import type { RoutedTurn } from '../../../src/runtime/agents/turn-types.ts';
import { EngineRegistry } from '../../../src/runtime/engines/registry.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

/** `confirms`: 'never', 'late' (only after the run went on) or in time; 'silent' is an engine that says nothing about it. `goesOn`:
 *  the run's next attempt, in the session that was told or in a new one, whose input holds the lines of its own chat. */
async function turn(options: { confirms: boolean | 'late' | 'silent'; elsewhere?: boolean; goesOn?: 'told session' | 'new session' }) {
  const h = setup();
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Make the logo red' });
  const where = options.elsewhere ? h.chats.create({ title: 'Launch', agentIds: [h.tom.id], createdBy: HUMAN_ID }) : h.chat;
  const request = h.request({ control: { lastSeq: asked.seq, steeredSeq: 0 } });
  const plan = (await planTurn(h.services, request))!;
  // The engine as the app gets it: through the registry and its redacting wrapper, which once dropped `taken` – no steered
  // line was ever read, its chat ran a second turn, and the person got "I had already answered …" (08.12.2026).
  let late: (() => void) | undefined;
  const fake = {
    steerConfirms: options.confirms !== 'silent',
    steer: async (_runId: string, _text: string, taken?: () => void) => { if (options.confirms === true) taken?.(); else late = taken; return true; },
  } as unknown as Engine;
  request.control.engine = new EngineRegistry({ fake: () => fake }, () => (text) => text).get('fake');
  const line = h.chats.send({ conversationId: where.id, authorId: HUMAN_ID, body: 'No, blue.' });
  const run = { agentId: h.tom.id, runId: request.runId, control: request.control };
  const steer = options.elsewhere ? steerOther : steerTurn;
  assert.equal(await steer(h.services, run, where.id, () => true), 'all');
  assert.equal(await steer(h.services, run, where.id, () => true), 'all', 'offered once: nothing new for this turn');
  // a turn that had the line answers it there while it runs (chat.send)
  if (options.confirms === true && !options.goesOn) h.chats.send({ conversationId: where.id, authorId: h.tom.id, authorKind: 'agent', runId: request.runId, body: 'Blue it is.' });
  const next: RoutedTurn = { ...h.routed(), lastSeq: options.goesOn === 'new session' && !options.elsewhere ? line.seq : asked.seq };
  if (options.goesOn) bindTurn(request, options.goesOn === 'told session' ? { ...next, session: { ref: 'told', generation: 1 } as RoutedTurn['session'] } : next);
  if (options.confirms === 'late') late!();
  finishTurn(h.services, plan, next, request, h.attempt({ text: '<idle/>', stop: 'done' }));
  const read = h.chats.members(where.id).find((member) => member.memberId === h.tom.id)!.readSeq;
  const wakes = h.wakes.list(h.tom.id).filter((wake) => wake.conversationId === where.id && wake.reason === 'message');
  const group = { conversationId: where.id, wakes, reason: 'message', rank: 0, dueAt: 0, createdAt: 0, priority: 'normal', overdue: false } as unknown as WakeGroup;
  return { read, line, asked, stale: isStaleMessageGroup(h.chats, h.tom.id, group) };
}

for (const elsewhere of [false, true]) {
  const chat = elsewhere ? 'another chat' : 'its own chat';
  test(`${chat}: an accepted but unconfirmed line is not skipped – it reaches the next turn`, async () => {
    const { read, line, stale } = await turn({ confirms: false, elsewhere });
    assert.ok(read < line.seq, 'not read');
    assert.equal(stale, false, 'its wake still runs a turn');
  });

  test(`${chat}: a confirmed line is read once the turn ends done`, async () => {
    const { read, line, stale } = await turn({ confirms: true, elsewhere });
    assert.ok(read >= line.seq);
    assert.equal(stale, true);
  });
}

for (const confirms of [true, 'late', 'silent'] as const) {
  const engine = confirms === true ? 'confirmed' : confirms === 'late' ? 'confirmed by the old session too late' : 'taken by an engine that confirms nothing';
  test(`another chat's line, ${engine}, then the run goes on in a new session: it is not read, its wake runs a turn`, async () => {
    const { read, line, stale } = await turn({ confirms, elsewhere: true, goesOn: 'new session' });
    assert.ok(read < line.seq, 'the new session never had it');
    assert.equal(stale, false);
  });

  test(`its own chat's line, ${engine}, then the run goes on in a new session: the new input holds it, so it is read`, async () => {
    const { read, line, stale } = await turn({ confirms, goesOn: 'new session' });
    assert.ok(read >= line.seq);
    assert.equal(stale, true);
  });
}

for (const elsewhere of [false, true]) {
  test(`${elsewhere ? 'another chat' : 'its own chat'}: a run that goes on in the session that was told keeps what it read`, async () => {
    const { read, line, stale } = await turn({ confirms: true, elsewhere, goesOn: 'told session' });
    assert.ok(read >= line.seq);
    assert.equal(stale, true);
  });
}
