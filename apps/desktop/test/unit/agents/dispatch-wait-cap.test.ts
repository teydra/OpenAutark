// 22.1.66: a plain line posted by a colleague's still running turn made the receiver wait for that turn's end
// (dispatch-groups.ts waitsFor, B-050). A sender whose turn ran 13 min on split parts left Mia's 1:1 lines unanswered for
// all of it. The wait now ends WAIT_CAP_MS after the oldest waiting line; before the cap nothing changes.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupWakes, waitsFor } from '../../../src/runtime/agents/dispatch-groups.ts';
import type { Wake } from '../../../src/runtime/contracts.ts';
import { ORIGINS } from '../../../src/shared/model/origin.ts';

const WAIT_CAP_MS = 60_000; // the cap, written out: the test pins its value

const T0 = 1_000_000;
const wake: Wake = { id: 'wk_1', agentId: 'ag_mia', reason: 'message', conversationId: 'cv_1', dueAt: T0, createdAt: T0, attempts: 1 };
const line = (seq: number, createdAt: number, runId = 'run_vera') => ({ seq, authorId: 'ag_vera', kind: 'text', silent: false, state: 'final', runId, createdAt });
const chats = (lines: ReturnType<typeof line>[]) => ({
  members: () => [{ memberId: 'ag_mia', leftAt: undefined, readSeq: 0 }],
  messages: () => lines,
}) as never;
const running = [{ agentId: 'ag_vera', runId: 'run_vera' }];
const [group] = groupWakes([wake]);

test('a fresh line of a running sender still waits for its turn, and says when the cap ends it', () => {
  let retry: number | undefined;
  const ids = waitsFor(chats([line(1, T0)]), 'ag_mia', group, running, T0 + 5_000, (at) => { retry = at; });
  assert.deepEqual(ids, ['ag_vera']);
  assert.equal(retry, T0 + WAIT_CAP_MS);
});

test('the oldest waiting line sets the retry time – a second line does not restart the wait', () => {
  let retry: number | undefined;
  waitsFor(chats([line(1, T0), line(2, T0 + 40_000)]), 'ag_mia', group, running, T0 + 45_000, (at) => { retry = at; });
  assert.equal(retry, T0 + WAIT_CAP_MS);
});

test('a line older than the cap no longer waits for its sender\'s long turn (Vera → Mia, 13 min)', () => {
  const ids = waitsFor(chats([line(1, T0), line(2, T0 + 180_000), line(3, T0 + 360_000)]), 'ag_mia', group, running, T0 + 780_000);
  assert.deepEqual(ids, [], 'the first line is 13 min old: Mia runs now and reads all three');
});

test('a fresh line beside one past the cap: the old line decides, Mia runs now', () => {
  assert.deepEqual(waitsFor(chats([line(1, T0), line(2, T0 + 70_000)]), 'ag_mia', group, running, T0 + 75_000), []);
});

test('a pure quiet pickup follows the same cap: a line past it no longer waits, one before it does', () => {
  const pickup: Wake = { ...wake, id: 'wk_2', reason: 'review', origin: ORIGINS.quiet };
  const [quiet] = groupWakes([pickup]);
  assert.deepEqual(waitsFor(chats([line(1, T0)]), 'ag_mia', quiet, running, T0 + 5_000), ['ag_vera'], 'before the cap it waits');
  assert.deepEqual(waitsFor(chats([line(1, T0)]), 'ag_mia', quiet, running, T0 + WAIT_CAP_MS + 1), [], 'past the cap it runs');
});
