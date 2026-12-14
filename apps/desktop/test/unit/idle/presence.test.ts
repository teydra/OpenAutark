// Presence (src/runtime/idle/presence.ts) against the real task service: paused · working · open (not running, an open task
// whose time is not ahead) · idle; a lead's "## My team now" in at most three lines, '' for an agent without reports.
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { presenceOf, teamNowSection } from '../../../src/runtime/idle/presence.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { SettingsService } from '../../../src/runtime/contracts.ts';

const DAY = 86_400_000;

function world() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as SettingsService;
  h.org.add(agent('ag_ida', 'Ida'));
  for (const [id, name] of [['ag_mika', 'Mika'], ['ag_lea', 'Lea'], ['ag_ivo', 'Ivo']]) h.org.add(agent(id, name, { managerId: 'ag_ida' }));
  h.org.add(agent('ag_max', 'Max', { managerId: 'ag_ida', status: 'paused' }));
  h.org.add(agent('ag_ava', 'Ava'));
  const give = (assigneeId: string, title: string, at?: number) =>
    h.tasks.create({ title, assigneeKind: 'agent', assigneeId, createdBy: HUMAN_ID, ...(at ? { at } : {}) });
  give('ag_lea', 'Send the invoices');
  give('ag_lea', 'Book the room');
  give('ag_ivo', 'Water the plants', h.clock.now() + DAY); // its time is ahead: nothing to do now
  h.running.push({ agentId: 'ag_mika', runId: 'run_1', note: '', startedAt: h.clock.now() });
  const of = (id: string, working = false) => presenceOf(h.services, h.org.require(id), working);
  return { ...h, of };
}

test('presence: paused, working, open (with its tasks), idle – a task with its time ahead is not open yet', () => {
  const h = world();
  assert.deepEqual(h.of('ag_max'), { state: 'paused', open: 0 });
  assert.deepEqual(h.of('ag_mika', true), { state: 'working', open: 0 });
  assert.deepEqual(h.of('ag_lea'), { state: 'open', open: 2 });
  assert.deepEqual(h.of('ag_ivo'), { state: 'idle', open: 0 });
  assert.equal(h.of('ag_lea', true).state, 'working', 'a running run is working, whatever is open');
  h.clock.advance(DAY);
  assert.deepEqual(h.of('ag_ivo'), { state: 'open', open: 1 });
});

test('"## My team now": names by state in at most three lines; no reports, no section', () => {
  const h = world();
  assert.equal(teamNowSection(h.services, h.org.require('ag_ida')), [
    '## My team now',
    'Working: Mika.',
    'Open, not running: Lea (2 tasks).',
    'Idle: Ivo. Paused: Max.',
  ].join('\n'));
  assert.equal(teamNowSection(h.services, h.org.require('ag_ava')), '', 'no reports');
});
