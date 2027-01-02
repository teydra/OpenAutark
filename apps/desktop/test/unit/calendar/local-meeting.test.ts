// calendar.save on Autark's own entries (round 37): the place and the join link both stay, and a change that nothing
// can deliver (invitations, a generated link, place or link outside the notes, a to-do's text) is refused, never "ok".
// Agents see the join link an own entry's notes hold.
// Owns: checks of the local path only. Never: a connected calendar, network or vault.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarSources } from '../../../src/runtime/contracts/calendar.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agentEntry } from '../../../src/runtime/calendar/agent-view.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { at, world } from './fixture.ts';

const LINK = 'https://meet.google.com/abc-defg-hij';
const START = '2026-10-27T11:00';

function setup() {
  const w = world({ now: '09:00' });
  w.s.calendarSources = { freshen: async () => undefined, row: (id: string) => w.calendar.repo.get(id), writer: () => ({ reason: 'No writer' }), list: () => [] } as unknown as CalendarSources;
  const ctx = { agent: w.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {}, conversationId: w.chat().id } as ToolContext;
  const meet = async (args: Record<string, unknown>) => {
    const tool = calendarTools.find((item) => item.name === 'calendar.save')!;
    const out = await tool.run((tool.shape?.(args) ?? args) as never, ctx); // the old `action` values go through shape, as in the registry
    return { error: out.isError === true, text: (out.content[0] as { text: string }).text };
  };
  const create = async (args: Record<string, unknown>) => {
    const out = await meet({ action: 'create', company: true, title: 'Sync', start: START, ...args });
    assert.equal(out.error, false, out.text);
    return (JSON.parse(out.text) as { entry: { id: string } }).entry.id;
  };
  return { ...w, meet, create };
}

test('a local change that cannot be delivered is refused and leaves the entry as it was', async () => {
  const w = setup();
  const id = await w.create({ where: 'Room 3', notes: 'Prep' });
  const before = w.calendar.repo.get(id);
  for (const [patch, why] of [
    [{ with: ['sam@example.com'] }, /invites nobody/], [{ without: ['sam@example.com'] }, /invites nobody/], [{ online: 'any' }, /makes no link/],
    [{ where: 'Room 4' }, /pass notes/], [{ where: '' }, /pass notes/], [{ online: LINK, title: 'Renamed' }, /pass notes/],
  ] as const) {
    const out = await w.meet({ action: 'change', id, ...patch });
    assert.equal(out.error, true, `${JSON.stringify(patch)} → ${out.text}`);
    assert.match(out.text, why);
  }
  assert.deepEqual(w.calendar.repo.get(id), before);
  const ok = await w.meet({ action: 'change', id, title: 'Renamed', notes: `Room 4\n${LINK}`, with: [] });
  assert.equal(ok.error, false, ok.text);
  assert.deepEqual([w.calendar.repo.get(id)!.title, w.calendar.repo.get(id)!.notes], ['Renamed', `Room 4\n${LINK}`]);
});
