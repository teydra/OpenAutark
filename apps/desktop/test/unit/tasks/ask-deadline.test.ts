// An ask with a deadline (16.12.2026): a choice may carry a `deadline`; it is its to-do's `at` (tasks/timers.ts), and when it
// comes unanswered the recommended option counts (tasks/due.ts → tasks/human.ts answer): one line in its room says so and its
// asker is woken as for any answer. An answer before it ends it; a choice without a recommended option or marked irreversible
// can never carry one (shared/blocks/shape.ts refuses it, catalog.ts deadlineAnswer is asked again when it comes).
// Owns: these assertions only. Never: real timers, network or engines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { deadlineAnswer } from '../../../src/shared/blocks/catalog.ts';
import { validateBlock } from '../../../src/shared/blocks/validate.ts';
import { repairNotesOf } from '../../../src/runtime/agents/repair-notes.ts';
import { TaskTimes } from '../../../src/runtime/tasks/due.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import { addDays, wallOf, wallTime } from '../../../src/shared/text/when.ts';
import { center, company } from '../task-center/fixture.ts';

const H = 3_600_000;
const NOTES = 'The Windows build needs a code-signing certificate; I buy the one you pick and can switch it within 30 days.';
const OPTIONS = [{ label: 'Sectigo OV', recommended: true }, 'DigiCert EV'];

function setup() {
  const h = center();
  company(h);
  const times = new TaskTimes(h.services as ConstructorParameters<typeof TaskTimes>[0]);
  const ask = (ask: Record<string, unknown> = {}) => h.call('ag_tom', 'tasks.add', {
    title: 'Which certificate should I buy for signing?', for: 'person', notes: NOTES,
    ask: { type: 'choice', options: OPTIONS, deadline: 'PT2H', ...ask },
  });
  const lines = (room: string) => h.chats.messages(room).filter((m: { kind?: string }) => m.kind === 'answer');
  return { ...h, times, ask, lines, run: () => times.run(h.clock.now()) };
}

test('the deadline passes unanswered: the recommended option counts, the room says so, the asker is woken', async () => {
  const h = setup();
  const out = await h.ask();
  assert.equal(out.error, false, out.text);
  const id = String(out.data?.taskId);
  const task = h.tasks.get(id)!;
  assert.equal(task.at, h.clock.now() + 2 * H, 'the deadline is the to-do\'s time');
  assert.equal(task.widget?.deadline, new Date(task.at!).toISOString());
  h.clock.advance(H);
  h.run();
  assert.equal(h.tasks.get(id)!.status, 'open', 'before the deadline nothing happens');
  h.db.run('DELETE FROM wakes');
  h.clock.advance(H);
  h.run();
  const done = h.tasks.get(id)!;
  assert.equal(done.status, 'done');
  assert.deepEqual(done.result?.answer, { choice: 'Sectigo OV' });
  const lines = h.lines(id);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].authorKind, 'system', 'not the person\'s line');
  assert.match(lines[0].body, /No answer by the deadline, so the recommended option counts: Sectigo OV\. Reply here to change it\./);
  const wakes = h.wakeRows().filter((row: { agent_id: string }) => row.agent_id === 'ag_tom');
  assert.equal(wakes.length, 1, JSON.stringify(h.wakeRows()));
  assert.equal(wakes[0].reason, 'message');
  h.clock.advance(H);
  h.run();
  assert.equal(h.lines(id).length, 1, 'once');
});

test('an answer before the deadline ends it: the person\'s pick stands, nothing is taken later', async () => {
  const h = setup();
  const id = String((await h.ask()).data?.taskId);
  h.tasks.answer({ taskId: id, answer: { choice: 'DigiCert EV' }, by: HUMAN_ID });
  h.clock.advance(3 * H);
  h.run();
  assert.deepEqual(h.tasks.get(id)!.result?.answer, { choice: 'DigiCert EV' });
  const lines = h.lines(id);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].authorKind, 'human');
  assert.equal(lines[0].body, 'DigiCert EV');
});

test('"default" names the recommended option; a multi choice takes all recommended ones', () => {
  const one = validateBlock({ type: 'choice', question: 'Which one?', options: ['A', 'B'], default: 'B', deadline: 'PT1H' });
  assert.ok(one.ok);
  assert.deepEqual(deadlineAnswer(one.ok ? one.block : undefined), { choice: 'B' });
  const many = validateBlock({ type: 'choice', question: 'Which ones?', multi: true, options: [{ label: 'A', recommended: true }, 'B', { label: 'C', recommended: 'yes' }], deadline: 'PT1H' });
  assert.deepEqual(deadlineAnswer(many.ok ? many.block : undefined), { choices: ['A', 'C'] });
});

test('no recommended option or an irreversible question: a deadline is refused – by the tool and as a chat block', async () => {
  const h = setup();
  // An invalid widget is the tool's error, as every invalid widget is (tasks/timers.ts prepareWidget's bad_request).
  await assert.rejects(h.ask({ options: ['Sectigo OV', 'DigiCert EV'] }), /deadline.*recommended option/);
  await assert.rejects(h.ask({ irreversible: true }), /not irreversible/);
  assert.equal(h.tasks.todos().length, 0, 'no to-do was made');
  const body = `${NOTES}\n\n\`\`\`ui\n${JSON.stringify({ type: 'choice', todo: true, question: 'Which certificate should I buy?', options: ['A', 'B'], deadline: 'PT1H' })}\n\`\`\``;
  assert.match(repairNotesOf(body).join('\n'), /deadline.*recommended option/, 'the agent is told to fix it');
  assert.equal(deadlineAnswer({ type: 'choice', deadline: 'x', irreversible: true, options: [{ value: 'A', recommended: true }] }), undefined);
  assert.equal(deadlineAnswer({ type: 'form', deadline: 'x', options: [{ value: 'A', recommended: true }] }), undefined);
});

test('a stored ask with a deadline but no recommended option only rings – it never answers by itself', () => {
  const h = setup();
  const at = h.clock.now() + H;
  const todo = h.tasks.create({
    title: 'Which certificate?', assigneeKind: 'human', createdBy: HUMAN_ID, at,
    widget: { type: 'choice', question: 'Which certificate?', options: [{ label: 'A', value: 'A' }], deadline: new Date(at).toISOString() },
  });
  assert.equal(h.tasks.get(todo.id)!.widget?.deadline, undefined, 'the deadline it cannot keep is dropped');
  h.clock.advance(H);
  h.run();
  const after = h.tasks.get(todo.id)!;
  assert.equal(after.status, 'open');
  assert.equal(after.ledger.ringedAt, at, 'it rang as a to-do does');
});

test('a deadline at midnight and a timer just after it hold – they never wait for the start of work', async () => {
  const h = setup();
  const zone = dayZone(h.services as Parameters<typeof dayZone>[0]);
  const midnight = wallTime(addDays(wallOf(h.clock.now(), zone).date, 1), 0, zone);
  const id = String((await h.ask({ deadline: new Date(midnight).toISOString() })).data?.taskId);
  const timer = h.tasks.create({ title: 'Tea', assigneeKind: 'human', createdBy: 'ag_tom', widget: { type: 'timer', label: 'Tea', at: new Date(midnight + 30_000).toISOString() } });
  h.clock.advance(midnight - h.clock.now());
  h.run();
  assert.equal(h.tasks.get(id)!.status, 'done', 'the deadline is 00:00');
  assert.equal(h.times.next(h.clock.now()), midnight + 30_000);
  h.clock.advance(30_000);
  h.run();
  assert.equal(h.tasks.get(timer.id)!.ledger.ringedAt, midnight + 30_000);
});

test('"Later" before the deadline reminds then, and the deadline still counts', async () => {
  const h = setup();
  const id = String((await h.ask()).data?.taskId);
  const deadline = h.tasks.get(id)!.at!;
  h.tasks.snooze(id, h.clock.now() + H);
  h.clock.advance(H);
  h.run();
  assert.equal(h.tasks.get(id)!.status, 'open', 'the reminder answers nothing');
  assert.equal(h.tasks.get(id)!.at, deadline, 'its time is the deadline again');
  assert.equal(h.times.next(h.clock.now()), deadline);
  h.clock.advance(H);
  h.run();
  assert.deepEqual(h.tasks.get(id)!.result?.answer, { choice: 'Sectigo OV' });
});

test('"Later" past the deadline stops at it: the recommended option counts when the card says', async () => {
  const h = setup();
  const id = String((await h.ask()).data?.taskId);
  const deadline = h.tasks.get(id)!.at!;
  assert.equal(h.tasks.snooze(id, h.clock.now() + 3 * H).at, deadline, 'the answer says the time it really got');
  assert.equal(h.tasks.get(id)!.widget?.deadline, new Date(deadline).toISOString());
  h.clock.advance(2 * H);
  h.run();
  assert.deepEqual(h.tasks.get(id)!.result?.answer, { choice: 'Sectigo OV' });
});

test('"Later" on an overdue ask not handled yet does not postpone it; a choice without a deadline moves as asked', async () => {
  const h = setup();
  const id = String((await h.ask()).data?.taskId);
  const open = h.tasks.create({ title: 'Which colour?', assigneeKind: 'human', createdBy: 'ag_tom', widget: { type: 'choice', question: 'Which colour?', options: [{ label: 'Red', value: 'Red', recommended: true }] } }).id;
  h.clock.advance(3 * H);
  h.tasks.snooze(id, h.clock.now() + H);
  assert.equal(h.tasks.snooze(open, h.clock.now() + 24 * H).at, h.clock.now() + 24 * H);
  h.run();
  assert.equal(h.tasks.get(id)!.status, 'done');
  assert.equal(h.tasks.get(open)!.status, 'open');
});

test('the PC slept through the reminder and the deadline: the recommended option still counts', async () => {
  const h = setup();
  const id = String((await h.ask()).data?.taskId);
  h.tasks.snooze(id, h.clock.now() + H);
  h.clock.advance(3 * H);
  h.run();
  h.clock.advance(H);
  h.run();
  assert.equal(h.tasks.get(id)!.status, 'done');
});
