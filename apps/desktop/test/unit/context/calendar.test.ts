// "## My calendar" (src/runtime/context/prompt-volatile.ts): '' when nothing of mine is ahead; my tasks with a time ahead (a
// repeating one with its rule) and the ones that wake me on an outside change, soonest first; at most six lines with the
// header, the last counting the rest; another agent's times stay out; the live block carries the section.
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { calendarSection } from '../../../src/runtime/context/prompt-volatile.ts';

const H = 3_600_000;

function setup() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_tom', 'Tom'));
  const section = () => calendarSection(h.services, 'ag_ida', 'UTC');
  const task = (title: string, inMs?: number, more: { repeat?: string; assigneeId?: string } = {}) => h.tasks.create({
    title, assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', ...(inMs === undefined ? {} : { at: h.clock.now() + inMs }), ...more,
  });
  return { ...h, section, task };
}

test('nothing ahead: no section', () => {
  const h = setup();
  h.task('Without a time');
  h.task('Tom\'s', H, { assigneeId: 'ag_tom' });
  assert.equal(h.section(), '', 'another agent\'s times are its own');
});

test('my tasks with a time, soonest first, a repeating one with its rule, then what I watch', () => {
  const h = setup();
  const watched = h.tasks.create({ title: 'Read the invoices', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', watch: { on: { folder: 'C:\\Invoices' }, since: h.clock.now() } });
  const once = h.task('Call the bank back', 2 * H);
  const daily = h.task('Look at the inbox', H, { repeat: 'daily' });
  const lines = h.section().split('\n');
  assert.deepEqual(lines.slice(0, 3), [
    '## My calendar',
    `- Sat 17 Oct 10:00 (every day) · ${daily.id} "Look at the inbox"`,
    `- Sat 17 Oct 11:00 · ${once.id} "Call the bank back"`,
  ]);
  assert.equal(lines.length, 4);
  assert.ok(lines[3].endsWith(`· ${watched.id} "Read the invoices"`), lines[3]);
});

test('at most six lines: the fifth entry line counts the rest', () => {
  const h = setup();
  for (let i = 1; i <= 7; i++) h.task(`Job ${i}`, i * H);
  const lines = h.section().split('\n');
  assert.equal(lines.length, 6);
  assert.match(lines[4], /"Job 4"$/);
  assert.equal(lines[5], '- (+3 more – tasks.list)');
});

test('the live block carries "## My calendar"', async () => {
  const { volatileSections } = await import('../../../src/runtime/context/prompt-volatile.ts');
  const h = setup();
  h.task('Look again', H);
  const names = volatileSections(h.services, { agent: h.org.get('ag_ida')!, route: { engine: 'fake', accountId: 'acc', modelId: 'fake:model', effort: 'medium' } as never })
    .map((section) => section.name);
  assert.ok(names.includes('calendar'), names.join(', '));
});
