// 6.1.39 (25.12.2026), agents/read-wakes.ts through the real finishTurn: the wakes whose word a turn has read go when it is
// done, before anything looks at what still waits for its agent; after any other end they stay. A newer word stays too.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleRead } from '../../../src/runtime/agents/read-wakes.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import type { StopKind } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { signFullAutark } from '../../../src/runtime/security/full-autark.ts';
import { setup } from './fixture.ts';

const DRAWN = [[0.1, 0.5, 0.2, 0.4, 0.3, 0.6, 0.4, 0.4], [0.5, 0.5, 0.6, 0.4, 0.7, 0.6, 0.8, 0.4]];
const KEY = 'command:bg_1';
const NOTE = 'My background command "npm test" (bg_1) ended – exit 0\nall green';

function rig() {
  const h = setup();
  const ends = (note = NOTE, key = KEY) => h.wakes.wake({ agentId: h.tom.id, reason: 'schedule', conversationId: h.chat.id, coalesceKey: key, note });
  const notes = () => h.wakes.list(h.tom.id).filter((wake) => wake.reason === 'schedule').map((wake) => wake.note);
  /** A turn that has read NOTE ends like this. */
  const finish = async (result: EngineTurnResult, stopKind?: StopKind) => {
    const request = h.request({ control: { lastSeq: 0, steeredSeq: 0, wakesRead: new Map([[KEY, NOTE]]), ...(stopKind ? { stopKind } : {}) } });
    finishTurn(h.services, (await planTurn(h.services, request))!, h.routed(), request, h.attempt(result));
  };
  return { ...h, ends, notes, finish };
}

test('a done turn takes the wake it read with it, and leaves the one it did not read', async () => {
  const h = rig();
  h.ends();
  h.ends('Another one ended.', 'command:bg_2');
  await h.finish({ text: 'All green.', stop: 'done' });
  assert.deepEqual(h.notes(), ['Another one ended.']);
});

test('a turn that fails, runs into a limit or is stopped leaves it: what it read may be lost', async () => {
  const ways: Array<[EngineTurnResult, StopKind?]> = [
    [{ text: '', stop: 'error', error: { code: 'internal', message: 'broken' } } as EngineTurnResult],
    [{ text: '', stop: 'limit' } as EngineTurnResult],
    [{ text: 'Was on it', stop: 'interrupted' }, 'human'],
  ];
  for (const [result, stopKind] of ways) {
    const h = rig();
    h.ends();
    await h.finish(result, stopKind);
    assert.deepEqual(h.notes(), [NOTE], result.stop);
  }
});

test('Full Autark: a wake that was read does not count as something due, so open work that nothing wakes gets its line', async () => {
  const h = rig();
  signFullAutark(h.services, DRAWN, 1000);
  h.tasks.create({ title: 'Build the page', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human' });
  h.wakes.done(h.wakes.claim(h.tom.id).map((wake) => wake.id)); // the wake that came with the task has run
  h.ends();
  await h.finish({ text: 'All green. Next I build the page.', stop: 'done' });
  assert.deepEqual(h.wakes.list(h.tom.id).map((wake) => wake.reason), ['review']);
});

test('a word that came after the one it read keeps the wake', () => {
  const h = rig();
  h.ends('It shows no sign of work.');
  h.ends();
  settleRead(h.services, h.tom.id, { wakesRead: new Map([[KEY, 'It shows no sign of work.']]) });
  assert.equal(h.notes().length, 1);
  assert.match(h.notes()[0]!, /ended – exit 0/);
  settleRead(h.services, h.tom.id, {});
  assert.equal(h.notes().length, 1, 'a turn that read nothing takes nothing');
});
