// calendar.list at the edges of what was asked (tools/builtin/calendar.ts): free gaps stay inside the asked window, 31
// days are 31 local days (also across a clock change), and the buffer holds at the edges of the window and the workday.
// Owns: these checks only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { at, DAY, world } from './fixture.ts';

function setup() {
  const w = world({ now: '09:00', day: { workStart: '08:00', workEnd: '13:00', bufferMin: 10 } });
  const ctx = { agent: w.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {}, conversationId: w.chat().id } as unknown as ToolContext;
  const list = async (args: Record<string, unknown>) => {
    const out = await calendarTools.find((item) => item.name === 'calendar.list')!.run(args as never, ctx);
    const text = (out.content[0] as { text: string }).text;
    return { error: out.isError === true ? text : undefined, data: out.isError ? undefined : JSON.parse(text) as { free?: Array<{ free: Array<{ when: string }> }> } };
  };
  const free = async (from: string, to: string, minutes = 20) =>
    (await list({ from, to, minutes })).data!.free![0].free.map((gap) => gap.when.replace('Tue 27 Oct 2026, ', ''));
  return { ...w, list, free };
}
const iso = (hhmm: string) => new Date(at(hhmm)).toISOString();

test('free gaps stay inside the asked window', async () => {
  const w = setup();
  assert.deepEqual(await w.free(iso('10:00'), iso('10:15'), 30), []);
  assert.deepEqual(await w.free(iso('10:00'), iso('11:00'), 30), ['10:00–11:00']);
  assert.deepEqual(await w.free(iso('07:00'), iso('15:00')), ['09:00–13:00'], 'still from now on, within working hours');
  w.row({ title: 'Next', startAt: at('10:20'), endAt: at('11:00') });
  assert.deepEqual(await w.free(iso('10:00'), iso('10:15'), 10), ['10:00–10:10'], 'a meeting just after the window keeps its buffer');
});

test('31 local days are read at once, also when the clocks change in between', async () => {
  const w = setup();
  for (const [from, to] of [['2026-10-01', '2026-10-31'], ['2026-12-01', '2026-12-31'], ['2026-03-01', '2026-03-31'], ['2026-10-01T10:00:30+02:00', '2026-11-01T10:00:30+01:00']]) {
    assert.equal((await w.list({ from, to })).error, undefined, `${from} to ${to}`);
  }
  for (const [from, to] of [['2026-10-01', '2026-11-01'], ['2026-03-01', '2026-04-01'], ['2026-10-01T10:00:00+02:00', '2026-11-01T10:01:00+01:00']]) {
    assert.equal((await w.list({ from, to })).error, 'Read at most 31 days at once.', `${from} to ${to}`);
  }
});

test('a meeting that ends now or starts when the workday ends keeps its buffer', async () => {
  const w = setup();
  w.row({ title: 'Early', startAt: at('08:00'), endAt: at('09:00') });
  w.row({ title: 'Late', startAt: at('13:00'), endAt: at('14:00') });
  assert.deepEqual(await w.free(DAY, DAY), ['09:10–12:50']);
});
