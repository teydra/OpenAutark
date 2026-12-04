// Presence (src/runtime/idle/presence.ts, round 04.12.2026 DESIGN B3) against the real task, wake and schedule services:
// paused · working · open (a check-in waits, it is stuck or it has open loops – with how many, when the next look comes,
// since when stuck) · idle; a lead's "## My team now" in at most three lines, names by state, '' for an agent without
// reports; STATUS.md's "Check-ins" part (root/status.ts) from checkInFacts: ok with none, else waits – shown on Team, a task
// standing still a day goes to its lead; no lead anywhere (04.12.2026: nobody is told of a stuck agent).
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { checkInFacts, presenceOf, teamNowSection } from '../../../src/runtime/idle/presence.ts';
import { armCheckIn, writeState } from '../../../src/runtime/idle/check-in.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { SettingsService } from '../../../src/runtime/contracts.ts';

const MIN = 60_000;

function world() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as SettingsService;
  h.org.add(agent('ag_ida', 'Ida'));
  for (const [id, name] of [['ag_mika', 'Mika'], ['ag_lea', 'Lea'], ['ag_tom', 'Tom'], ['ag_ivo', 'Ivo']]) h.org.add(agent(id, name, { managerId: 'ag_ida' }));
  h.org.add(agent('ag_max', 'Max', { managerId: 'ag_ida', status: 'paused' }));
  h.org.add(agent('ag_ava', 'Ava'));
  const give = (assigneeId: string, title: string) => h.tasks.create({ title, assigneeKind: 'agent', assigneeId, createdBy: HUMAN_ID });
  const of = (id: string, working = false) => presenceOf(h.services, h.org.require(id), working);
  return { ...h, give, of };
}

/** Lea: two open tasks and a check-in at 09:30 · Tom: stuck since 08:10 · Mika: a running run · Max: paused. */
function team() {
  const h = world();
  h.give('ag_lea', 'Send the invoices');
  h.give('ag_lea', 'Book the room');
  h.db.run('DELETE FROM wakes'); // the giving's wakes ran
  armCheckIn(h.services.wakes, 'ag_lea', { dueAt: h.clock.now() + 30 * MIN, note: 'My last turn ended without <idle/>.' });
  writeState(h.services, 'ag_tom', { asks: 3, chain: 3, stuckAt: h.clock.now() - 50 * MIN });
  h.running.push({ agentId: 'ag_mika', runId: 'run_1', note: '', startedAt: h.clock.now() });
  return h;
}

test('presence: paused, working, open (with its loops, next look, stuck), idle', () => {
  const h = team();
  assert.deepEqual(h.of('ag_max'), { state: 'paused', open: 0 });
  assert.deepEqual(h.of('ag_mika', true), { state: 'working', open: 0 });
  assert.deepEqual(h.of('ag_lea'), { state: 'open', open: 2, nextLookAt: h.clock.now() + 30 * MIN });
  assert.deepEqual(h.of('ag_tom'), { state: 'open', open: 0, stuck: h.clock.now() - 50 * MIN });
  assert.deepEqual(h.of('ag_ivo'), { state: 'idle', open: 0 });
  assert.equal(h.of('ag_lea', true).state, 'working', 'a running run is working, whatever is open');
  h.give('ag_ivo', 'Answer the comments');
  h.db.run('DELETE FROM wakes');
  assert.deepEqual(h.of('ag_ivo'), { state: 'open', open: 1 }, 'an open loop alone: open, no look set');
});

test('"## My team now": names by state in at most three lines; no reports, no section', () => {
  const h = team();
  assert.equal(teamNowSection(h.services, h.org.require('ag_ida')), [
    '## My team now',
    'Working: Mika.',
    'Open, not running: Lea (2 tasks, next look 09:30), Tom (stuck since 08:10).',
    'Idle: Ivo. Paused: Max.',
  ].join('\n'));
  assert.equal(teamNowSection(h.services, h.org.require('ag_ava')), '', 'no reports');
  h.running.length = 0;
  h.org.require('ag_max').status = 'idle';
  assert.equal(teamNowSection(h.services, h.org.require('ag_ida')).split('\n').length, 3, 'an empty state has no line');
});

test('STATUS.md "Check-ins": ok with none, else waits – shown on Team; never needs the person, lead or not', () => {
  const quiet = world();
  assert.deepEqual(checkInFacts(quiet.services), { open: [], stuck: [] });
  const part = (facts: ReturnType<typeof checkInFacts>) => statusLines({ problems: [], checkIns: facts }).find((line) => line.part === 'Check-ins');
  assert.deepEqual(part(checkInFacts(quiet.services)), { word: 'ok', part: 'Check-ins', reason: 'no agent stopped with work open' });

  const h = team();
  const waits = { word: 'waits', part: 'Check-ins', reason: '1 agent not finished, 1 stuck (Tom) – shown on Team; a task standing still a day goes to its lead' };
  assert.deepEqual(checkInFacts(h.services), { open: ['Lea'], stuck: ['Tom'] }, 'Mika works, Max is paused');
  assert.deepEqual(part(checkInFacts(h.services)), waits);

  h.org.require('ag_tom').managerId = undefined;
  assert.deepEqual(part(checkInFacts(h.services)), waits, 'no lead: the same line');
  assert.deepEqual(part({ open: [], stuck: ['Tom', 'Ivo'] })?.reason, '2 stuck (Tom, Ivo) – shown on Team; a task standing still a day goes to its lead');
});
