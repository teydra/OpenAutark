import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { readGoogle } from '../../../src/runtime/calendar/agent-google.ts';
import { availability } from '../../../src/runtime/calendar/members.ts';
import { world } from './fixture.ts';

const turn = { agentId: 'invented', agentName: 'Invented', taskKey: 'invented', account: { provider: 'claude' as const, auth: 'cli' as const } };

test('shipping composition leaves the agent Google door off', async () => {
  const w = world({ start: false });
  createCalendar(w.s);
  try {
    assert.equal(w.s.calendarAgents, undefined);
    let used = false;
    const result = await readGoogle({ calendarSources: { list: () => [{ id: 'synthetic', kind: 'google', label: 'private@example.test', visible: true }] } as never, calendarAgents: w.s.calendarAgents, settings: { get: () => { used = true; throw Error('unexpected'); } } as never }, turn, 'human', 1, 2);
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.notes, ['Google Calendar: agents cannot read Google Calendar here.']);
    assert.equal(used, false);
    assert.equal(w.tasks.list({}).filter(t => t.origin?.source === 'calendar-consent').length, 0);
  } finally { stopCalendar(w.s); }
});

test('agent peer request refuses before consulting any transport', async () => {
  let used = false;
  const s = { devices: { online: () => { used = true; return true; }, call: () => { used = true; throw Error('unexpected'); } } } as never;
  await assert.rejects(availability(s, { who: 'synthetic', name: 'Synthetic', where: 'linked', deviceId: 'synthetic', pc: 'Synthetic', online: true }, 1, 2, 'busy'), /disabled/);
  assert.equal(used, false);
});
