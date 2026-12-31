// The bubble can hand a note to the team's router. A quoted call is not a task.
// Owns: the speech decision through addLine and placement, in memory. Never: a running agent or a real chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { spokenCommand } from '../../../src/runtime/calls/spoken-command.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { agent, harness } from '../chat/harness.ts';

const reports = [
  'Gestern habe ich dem Handy gesagt Ruf Thomas an. Und es hat jemand anderen angerufen.',
  'Gestern habe ich dem Handy gesagt. Uf Thomas an. und es hat jemand anderen angerufen.',
  'Yesterday, I told the phone. Call Thomas. And it called somebody else.',
  'I talked yesterday. I told the phone, call Thomas, and it called somebody else.',
  'Yesterday I told the phone, call Thomas. And I called somebody else.',
];
const chats = ['Thomas', 'Clara'].map((name) => ({
  id: name, title: name, displayTitle: name, settings: {}, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_' + name, kind: 'agent' }],
})) as unknown as ConversationSummary[];

function company() {
  const h = harness();
  h.org.add(agent('ag_helper', 'Helper', { template: 'manager' }));
  Object.assign(h.services, { settings: { get: () => ({ day: { aiHelps: true }, profile: { timezone: 'UTC' } }) } });
  let count = 0;
  // Simulate the phone's quiet send. Use the actual Tasks line and wait for placement, but run no dispatcher.
  async function take(words: string, want: 'task' | 'note' | 'tell', locked = false, final = false) {
    const command = await spokenCommand(h.services, { words, places: true, tasksDestination: true, locked, final }, chats, new Set(), async (ask) => ({
      want, sure: .99, done: true, risk: 'none', ...(want === 'tell' ? { place: ask.places.find((p) => p.id === 'Clara') } : {}),
    }));
    if ((command.kind === 'note' || command.kind === 'send' || (command.kind === 'more' && command.done)) && !command.to && !command.hold) {
      const result = await addLine(h.services, { text: command.text, clientId: 'proof-' + ++count, from: 'phone' }, HUMAN_ID);
      for (const task of result.tasks) await h.tasks.placed(task.id);
    }
    return command;
  }
  return { h, take, posts: () => count };
}

test('reported commands never go to an agent through notes, a genuine task does', async () => {
  const { h, take, posts } = company();
  for (const words of reports) for (const locked of [false, true]) for (const want of ['note', 'task'] as const) {
    assert.deepEqual(await take(words, want, locked), { kind: 'more' }, words);
    assert.deepEqual(await take(words, want, locked, true), { kind: 'request', text: words }, words);
  }
  assert.equal(posts(), 0);
  assert.deepEqual(h.wakeRows(), []);
  const order = 'Make a task to review the offer.';
  await take(order, 'task');
  assert.equal(posts(), 1);
  assert.ok(h.wakeRows().some((row) => row.agent_id === 'ag_helper' && row.task_id));
});

test('hold a quote in a draft, keep it whole in an addressed message, never execute its contents', async () => {
  const { take, posts } = company();
  const words = 'Make a note: She said, “Call Thomas.”';
  assert.deepEqual(await take(words, 'note', false, true), { kind: 'request', text: words });
  const send = 'Tell Clara what she said. Call Thomas.';
  const sent = await take(send, 'tell');
  assert.ok(sent.kind === 'note' && sent.to?.id === 'Clara', JSON.stringify(sent));
  assert.equal(sent.text, send);
  assert.equal(posts(), 0);
});

test('a report cannot join the call it describes, even during speech', async () => {
  const { h } = company();
  const wants = ['call', 'join', 'tell', 'add', 'note', 'task'] as const;
  for (const words of reports) for (const locked of [false, true]) for (const final of [false, true]) for (const amid of [true, false]) for (const want of wants) {
    const found = await spokenCommand(h.services, { words, locked, final, amid, places: true, tasksDestination: true }, chats, new Set(['Thomas']), async (ask) => ({
      want, risk: 'none', place: ask.places.find((p) => p.id === 'Thomas'), sure: .99, done: true,
    }));
    assert.ok(found.kind === 'ask' || found.kind === 'request' || (found.kind === 'more' && !found.done), want + ': ' + words + ' -> ' + JSON.stringify(found));
  }
  for (const words of ['Join Thomas.', reports[2] + ' Now call Thomas again.', reports[2] + ' Now call him again.']) {
    const found = await spokenCommand(h.services, { words, places: true }, chats, new Set(['Thomas']), async (ask) => ({
      want: 'call', place: ask.places.find((p) => p.id === 'Thomas'), sure: .99,
    }));
    assert.equal(found.kind, 'join', words);
  }
});

test('the explicit end word sends the report to the default destination, not into the reported call', async () => {
  const { h } = company();
  for (const words of reports) for (const locked of [false, true]) for (const want of ['call', 'join'] as const) for (const running of [new Set<string>(), new Set(['Thomas'])]) {
    const found = await spokenCommand(h.services, { words: words + ' Mission complete', locked, places: true, tasksDestination: true }, chats, running, async (ask) => ({
      want, risk: 'none', place: ask.places.find((p) => p.id === 'Thomas'), sure: .99,
    }));
    assert.deepEqual(found, { kind: 'send', text: words.slice(0, -1), ...(locked ? { hold: true } : {}) }, words);
  }
});
