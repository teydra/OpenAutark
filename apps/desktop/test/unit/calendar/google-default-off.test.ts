import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { readGoogle } from '../../../src/runtime/calendar/agent-google.ts';
import { availability } from '../../../src/runtime/calendar/members.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CalendarSourcesImpl } from '../../../src/runtime/calendar/sources/index.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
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

test('shipping agent tool lists a connected Google source without its settings diagnostics', async () => {
  const w = world({ start: false });
  createCalendar(w.s);
  try {
    const sources = w.s.calendarSources as CalendarSourcesImpl;
    sources.repo.insert({
      id: 'cal_test', ownerId: HUMAN_ID, kind: 'google', label: 'invented@example.test', visible: true,
      writable: true, status: 'reconnect', error: 'invented@example.test provider failure', createdAt: 1,
    });
    const tool = calendarTools.find((item) => item.name === 'calendar.connect')!;
    const ctx = {
      agent: w.org.get('ag_mara')!, runId: 'run_invented', mode: 'secretary', services: w.s,
      signal: new AbortController().signal, status: () => {},
    } as ToolContext;
    const result = await tool.run({ action: 'list' } as never, ctx);
    assert.notEqual(result.isError, true);
    const text = (result.content[0] as { text: string }).text;
    assert.doesNotMatch(text, /invented@example|provider failure|googleAgents|meetingKinds|writable/);
    const data = JSON.parse(text);
    assert.equal(data.sources[0].label, 'Google Calendar');
    assert.equal(data.google.connected, true);
    assert.equal(sources.list(HUMAN_ID)[0].label, 'invented@example.test', 'the person still sees the label');
    assert.equal(sources.list(HUMAN_ID)[0].error, 'invented@example.test provider failure', 'the person still sees the diagnostic');
  } finally { stopCalendar(w.s); }
});
