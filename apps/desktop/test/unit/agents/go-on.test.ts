// Full Autark's next turn (agents/go-on.ts, through turn-finish.ts): a manager's finished turn is followed by one 'review'
// wake; none after <idle/>, the person's Stop (it rests until they write), a limit or an error, in a split part, for an
// executing agent, with the mode off, while something due wakes it anyway, or after EMPTY_TURNS turns without any effect.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_TURNS, GO_ON_NOTE, goOn, type EndedTurn } from '../../../src/runtime/agents/go-on.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { endFullAutark, signFullAutark } from '../../../src/runtime/security/full-autark.ts';
import type { StopKind } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { setup } from './fixture.ts';

const DRAWN = [[0.1, 0.5, 0.2, 0.4, 0.3, 0.6, 0.4, 0.4], [0.5, 0.5, 0.6, 0.4, 0.7, 0.6, 0.8, 0.4]];

function rig(on = true) {
  const h = setup();
  if (on) signFullAutark(h.services, DRAWN, 1000);
  const own = (agentId = h.tom.id) => h.wakes.list(agentId).filter((wake) => wake.reason === 'review');
  /** Takes the sent wake away, as its turn would. */
  const ran = () => h.wakes.cancelKey!(h.tom.id, 'full-autark');
  const ended = (patch: Partial<EndedTurn> = {}): boolean => goOn(h.services, {
    agentId: h.tom.id, conversationId: h.chat.id, stop: 'done', stopped: false, idle: false, aside: false, effect: true, asked: false, ...patch,
  });
  return { ...h, own, ran, ended };
}

test('a manager\'s finished turn sends exactly one next turn, in the same chat, with its note', () => {
  const h = rig();
  assert.equal(h.ended(), true);
  assert.equal(h.own().length, 1);
  assert.equal(h.own()[0].note, GO_ON_NOTE);
  assert.equal(h.own()[0].conversationId, h.chat.id);
  assert.equal(h.ended(), false, 'one is due already');
  assert.equal(h.own().length, 1);
});

test('off, switched off again, a split part or a call, an executing agent: no next turn', () => {
  assert.equal(rig(false).ended(), false);
  const h = rig();
  assert.equal(h.ended({ aside: true }), false);
  const doer = h.org.add({ ...agent('ag_doer', 'Doer'), managerId: h.tom.id });
  assert.equal(h.ended({ agentId: doer.id }), false);
  endFullAutark(h.services, 2000);
  assert.equal(h.ended(), false);
  assert.equal(h.own().length, 0);
});

test('switching off withdraws the next turn that already waits', () => {
  const h = rig();
  assert.equal(h.ended(), true);
  assert.equal(h.own().length, 1);
  endFullAutark(h.services, 2000);
  assert.equal(h.own().length, 0);
});

test('its own <idle/>, a limit and an error send nothing; the turn after them does again', () => {
  const h = rig();
  assert.equal(h.ended({ idle: true }), false);
  assert.equal(h.ended({ stop: 'limit' }), false);
  assert.equal(h.ended({ stop: 'error' }), false);
  assert.equal(h.ended({ stop: 'interrupted' }), false);
  assert.equal(h.ended(), true);
});

test('the person\'s Stop: a waiting next turn goes, and it rests until the person asks for something', () => {
  const h = rig();
  h.ended();
  assert.equal(h.ended({ stop: 'interrupted', stopped: true }), false);
  assert.equal(h.own().length, 0, 'the waiting one is gone');
  assert.equal(h.ended(), false, 'a turn something else woke does not end the rest');
  assert.equal(h.ended({ asked: true }), true);
  h.ran();
  assert.equal(h.ended(), true, 'and it goes on from there');
});

test('turns without any effect end after EMPTY_TURNS in a row; one with an effect starts the count again', () => {
  const h = rig();
  for (let i = 1; i < EMPTY_TURNS; i++) { assert.equal(h.ended({ effect: false }), true, `turn ${i}`); h.ran(); }
  assert.equal(h.ended({ effect: false }), false, 'no spinning');
  assert.equal(h.ended(), true);
  h.ran();
  assert.equal(h.ended({ effect: false }), true, 'counted from the start');
});

test('through finishTurn: a done turn goes on, <idle/> does not, a Stop rests and the person\'s line wakes it up again', async () => {
  const h = rig();
  let lastSeq = 0;
  const finish = async (result: EngineTurnResult, stopKind?: StopKind) => {
    const request = h.request({ control: { lastSeq: 0, steeredSeq: 0, ...(stopKind ? { stopKind } : {}) } });
    const plan = (await planTurn(h.services, request))!;
    finishTurn(h.services, plan, { ...h.routed(), lastSeq }, request, h.attempt(result));
  };
  const writes = (body: string) => {
    lastSeq = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body }).seq;
    h.wakes.done(h.wakes.claim(h.tom.id).map((wake) => wake.id)); // the line's wake is the turn that runs now
  };
  writes('Build it');
  await finish({ text: 'Half of it stands.', stop: 'done' });
  assert.equal(h.own().length, 1);
  h.ran();
  await finish({ text: 'All done.\n<idle/>', stop: 'done' });
  assert.equal(h.own().length, 0);
  await finish({ text: 'Was on it', stop: 'interrupted' }, 'human');
  await finish({ text: 'Something else woke me.', stop: 'done' });
  assert.equal(h.own().length, 0, 'it rests');
  writes('Go on');
  await finish({ text: 'On it.', stop: 'done' });
  assert.equal(h.own().length, 1);
});
