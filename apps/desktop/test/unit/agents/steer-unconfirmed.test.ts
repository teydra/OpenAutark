// 08.12.2026: a line an engine accepted but no model request had (Claude Code: written to stdin, never replayed before a
// request) is not read – the done turn leaves the cursor before it and the next turn gets it. A confirmed line is read.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { steerOther, steerTurn } from '../../../src/runtime/agents/dispatch-steer.ts';
import { isStaleMessageGroup, type WakeGroup } from '../../../src/runtime/agents/dispatch-groups.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { EngineRegistry } from '../../../src/runtime/engines/registry.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

async function turn(options: { confirms: boolean; elsewhere?: boolean }) {
  const h = setup();
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Make the logo red' });
  const where = options.elsewhere ? h.chats.create({ title: 'Launch', agentIds: [h.tom.id], createdBy: HUMAN_ID }) : h.chat;
  const request = h.request({ control: { lastSeq: asked.seq, steeredSeq: 0 } });
  const plan = (await planTurn(h.services, request))!;
  // The engine as the app gets it: through the registry and its redacting wrapper, which once dropped `taken` – no steered
  // line was ever read, its chat ran a second turn, and the person got "I had already answered …" (08.12.2026).
  const fake = {
    steerConfirms: true,
    steer: async (_runId: string, _text: string, taken?: () => void) => { if (options.confirms) taken?.(); return true; },
  } as unknown as Engine;
  request.control.engine = new EngineRegistry({ fake: () => fake }, () => (text) => text).get('fake');
  const line = h.chats.send({ conversationId: where.id, authorId: HUMAN_ID, body: 'No, blue.' });
  const run = { agentId: h.tom.id, runId: request.runId, control: request.control };
  const steer = options.elsewhere ? steerOther : steerTurn;
  assert.equal(await steer(h.services, run, where.id, () => true), 'all');
  assert.equal(await steer(h.services, run, where.id, () => true), 'all', 'offered once: nothing new for this turn');
  // a turn that had the line answers it there while it runs (chat.send)
  if (options.confirms) h.chats.send({ conversationId: where.id, authorId: h.tom.id, authorKind: 'agent', runId: request.runId, body: 'Blue it is.' });
  finishTurn(h.services, plan, { ...h.routed(), lastSeq: asked.seq }, request, h.attempt({ text: '<idle/>', stop: 'done' }));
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
