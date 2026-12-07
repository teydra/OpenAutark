// "## My calendar" (src/runtime/context/calendar.ts) against the real scheduler and wake queue: '' when nothing of mine is
// ahead; my check-in (runtime/idle/check-in.ts – 04.12.2026: it follows a turn without <idle/>) and my notes and posts that
// still run, soonest first, with time and what – a repeating one with its rule; at most six lines with the header, the last
// counting the rest; another agent's times stay out; the live block carries the section.
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { calendarSection } from '../../../src/runtime/context/calendar.ts';
import { armCheckIn } from '../../../src/runtime/idle/check-in.ts';

const H = 3_600_000;

function setup() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.org.add(agent('ag_ida', 'Ida'));
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_ida', 'ag_tom'], createdBy: 'human' });
  const section = () => calendarSection(h.services, 'ag_ida', 'UTC');
  const note = (text: string, inMs: number) => h.scheduler.create({ ownerId: 'ag_ida', kind: 'reminder', title: text, spec: { at: h.clock.now() + inMs }, payload: { note: text } });
  return { ...h, chat, section, note };
}

test('nothing ahead: no section', () => {
  const h = setup();
  assert.equal(h.section(), '');
  h.scheduler.create({ ownerId: 'ag_tom', kind: 'reminder', title: 'Tom\'s', spec: { at: h.clock.now() + H }, payload: { note: 'Tom\'s' } });
  assert.equal(h.section(), '', 'another agent\'s times are its own');
});

test('my check-in and my notes and posts, soonest first, each with time and what', () => {
  const h = setup();
  const once = h.note('Call the bank back.', 2 * H);
  const daily = h.scheduler.create({ ownerId: 'ag_ida', kind: 'reminder', title: 'Inbox', spec: { times: ['10:00'], tz: 'UTC' }, payload: { note: 'Look at the inbox.' } });
  const post = h.scheduler.create({ ownerId: 'ag_ida', kind: 'message', conversationId: h.chat.id, title: 'Standup', spec: { at: h.clock.now() + 3 * H }, payload: { body: 'Standup in 5.' } });
  const paused = h.note('Paused one.', H);
  h.scheduler.update(paused.id, { active: false }, 'human');
  armCheckIn(h.services.wakes, 'ag_ida', { dueAt: h.clock.now() + 30 * 60_000, note: 'My last turn ended without <idle/>.' });
  assert.equal(h.section(), [
    '## My calendar',
    '- Sat 17 Oct 09:30 · my check-in: the last resort after a turn of mine ended without <idle/> or with work open and nothing else brings me back (a turn that ends with <idle/> and nothing open ends it)',
    `- Sat 17 Oct 10:00 · my note ${daily.id} (daily at 10:00): Look at the inbox.`,
    `- Sat 17 Oct 11:00 · my note ${once.id}: Call the bank back.`,
    `- Sat 17 Oct 12:00 · my post in ${h.chat.id} ${post.id}: Standup in 5.`,
  ].join('\n'));
});

test('at most six lines: the fifth entry line counts the rest', () => {
  const h = setup();
  for (let i = 1; i <= 7; i++) h.note(`Note ${i}`, i * H);
  const lines = h.section().split('\n');
  assert.equal(lines.length, 6);
  assert.match(lines[4], /Note 4$/);
  assert.equal(lines[5], '- (+3 more – tasks.remind list)');
});

test('the live block carries "## My calendar" after "## My quests"', async () => {
  const { volatileSections } = await import('../../../src/runtime/context/prompt-volatile.ts');
  const h = setup();
  h.note('Look again.', H);
  const names = volatileSections(h.services, { agent: h.org.get('ag_ida')!, route: { engine: 'fake', accountId: 'acc', modelId: 'fake:model', effort: 'medium' } as never })
    .map((section) => section.name);
  assert.ok(names.includes('calendar'), names.join(', '));
});
