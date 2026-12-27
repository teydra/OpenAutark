// 2.1.263 (25.12.2026): the page's unsent tasks and those of the phone's bubble are one list, and each step on a bubble's
// task reaches the app: Send after the last words, Delete, words when he pauses. An app or phone without it changes nothing.
// Owns: these assertions only. Never: the page's own queue (line-own-entries.test.ts) or the rows' markup.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import type { PendingLine } from '../../../src/ui/tasks/line-delivery.ts';
import type { LineSync } from '../../../src/ui/tasks/line-engine.ts';
import { waitingLines } from '../../../src/ui/tasks/page-state.ts';
import { bubbleDropped, bubbleLines, sendingLine, startBubbleTasks, tellDropped, tellTook, UnsentEdit, unsentTasks } from '../../../src/ui/tasks/unsent-tasks.ts';

const own = (id: string, at: number, more: Partial<PendingLine> = {}): PendingLine =>
  ({ id, at, text: id, attachments: [], picked: null, dropped: [], sound: { files: [] }, ...more });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let sent: Array<Record<string, unknown>> = [];
let steps: string[] = [];
let here = true; // the entry is still in the page's queue
let full = false; // the storage refuses
let mayLeave = () => true;
const sync = {
  bubble: () => { steps.push('bubble'); },
  hold: (id: string, on: boolean) => { steps.push(`hold ${id} ${on}`); },
  edit: async (id: string, text: string) => { steps.push(`edit ${id} ${text}`); if (full) throw new Error('full'); return id === 'tried' ? 'new' : id; },
  leave: async (id: string, may: () => boolean) => { steps.push(`leave ${id}`); mayLeave = may; },
  send: async (id: string) => { steps.push(`send ${id}`); return here; },
  remove: async (id: string) => { steps.push(`remove ${id}`); },
} as unknown as LineSync;
let port: { postMessage(raw: unknown): void; onmessage?: (event: { data: unknown }) => void; start(): void; close(): void };
const app = (msg: Record<string, unknown>) => port.onmessage!({ data: JSON.stringify(msg) });
const read = (raw: unknown) => (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>;
const list = (...tasks: Array<Record<string, unknown>>) => app({ t: 'bubble.tasks', list: tasks });
const messages = () => sent.filter((msg) => String(msg.t).startsWith('bubble.')).map(({ t: _t, ...rest }) => rest);

beforeEach(() => {
  resetNativePort();
  sent = [];
  port = { postMessage: (raw) => { sent.push(read(raw)); }, start() {}, close() {} };
  startBubbleTasks(() => sync);
  adoptPort(port as unknown as MessagePort);
  app({ t: 'status', bubbleTasks: true });
  list();
  waitingLines.value = [];
  sendingLine.value = undefined;
  steps = [];
  sent = [];
  here = true;
  full = false;
});

test('one list, oldest first; the same task once; its state, files, receiver and reason', () => {
  waitingLines.value = [own('line-s-3', 30), own('b', 10, { refused: true, attachments: [{ fileId: 'f', name: 'a.wav', mime: 'audio/wav', size: 1 }] }), own('c', 40, { tried: true })];
  sendingLine.value = 'c';
  list({ id: 'phone', text: 'Ask Anna', files: [{ name: 'Recording', kind: 'audio' }], to: 'Manager', state: 'waiting', note: 'No connection', at: 20 },
    { id: 'e2', text: 'line-s-3', files: [], state: 'waiting', at: 5, line: { store: 's', rev: 3 } }, { id: 7 });
  assert.deepEqual(unsentTasks.value.map((task) => [task.id, task.own, task.state, task.files]), [
    ['b', true, 'held', ['a.wav']], ['phone', false, 'waiting', ['Recording']], ['line-s-3', true, 'waiting', []], ['c', true, 'sending', []],
  ]);
  assert.deepEqual([unsentTasks.value[1]!.to, unsentTasks.value[1]!.note], ['Manager', 'No connection']);
  assert.deepEqual(bubbleLines(), [{ store: 's', rev: 3 }]);
  assert.deepEqual(steps, ['leave line-s-3', 'bubble'], 'one copy is enough, and the line looks whether the bubble holds it');
});

test('a bubble task: the last words go before Send, others after a pause, and Delete drops them', async () => {
  list({ id: 'p', text: 'Ask', files: [], state: 'held', at: 1 });
  const edit = new UnsentEdit(unsentTasks.value[0]!, sync);
  await edit.write('Ask A'); await edit.write('Ask Anna');
  assert.deepEqual(messages(), [], 'not per key');
  await edit.send();
  assert.deepEqual(messages(), [{ id: 'p', act: 'text', text: 'Ask Anna' }, { id: 'p', act: 'send' }]);
  list({ id: 'p', text: 'Ask Anna', files: [], state: 'held', at: 1 });
  sent = [];
  await edit.write('Ask Ben'); await wait(450);
  assert.deepEqual(messages(), [{ id: 'p', act: 'text', text: 'Ask Ben' }]);
  await edit.write('Ask Carl'); await edit.remove(); await wait(450);
  assert.deepEqual(messages().slice(1), [{ id: 'p', act: 'delete' }]);
  list();
  assert.ok(!steps.some((step) => step.startsWith('edit')), 'deleted: its words do not come back');
});

test('a bubble task that left while he wrote: his words are a task of their own', async () => {
  list({ id: 'p', text: 'Ask', files: [], state: 'waiting', at: 1 });
  const edit = new UnsentEdit(unsentTasks.value[0]!, sync);
  await edit.write('Ask Anna');
  list({ id: 'p', text: 'Ask', files: [], state: 'sending', at: 1 });
  assert.ok(!steps.some((step) => step.startsWith('edit')), 'the app may still take them');
  list();
  assert.deepEqual(steps.filter((step) => step.startsWith('edit')), ['edit  Ask Anna']);
  await wait(450);
  assert.deepEqual(messages(), [], 'and nothing more goes to a task that is gone');
});

test('the phone is locked or the app could not take his words: they go again, once, and make no second task', async () => {
  list({ id: 'p', text: 'Ask', files: [], state: 'waiting', at: 1 });
  const edit = new UnsentEdit(unsentTasks.value[0]!, sync);
  await edit.write('Ask Anna');
  app({ t: 'bubble.tasks', list: [], away: true });
  assert.deepEqual(unsentTasks.value, []);
  await edit.end(); // its row is gone
  app({ t: 'bubble.tasks', list: [], away: true });
  sent = [];
  list({ id: 'p', text: 'Ask', files: [], state: 'waiting', at: 1 });
  list({ id: 'p', text: 'Ask', files: [], state: 'waiting', at: 1 });
  assert.deepEqual(messages(), [{ id: 'p', act: 'text', text: 'Ask Anna' }]);
  list({ id: 'p', text: 'Ask', files: [], state: 'sending', at: 1 });
  list({ id: 'p', text: 'Ask', files: [], state: 'waiting', at: 1 });
  assert.equal(messages().length, 2, 'it did not get away: the words count again');
  list({ id: 'p', text: 'Ask Anna', files: [], state: 'waiting', at: 1 });
  list();
  assert.ok(!steps.some((step) => step.startsWith('edit')));
});

test('an own task: writes follow one another and the id its words have now', async () => {
  waitingLines.value = [own('tried', 1, { tried: true })];
  const edit = new UnsentEdit(unsentTasks.value[0]!, sync);
  edit.begin();
  await Promise.all([edit.write('a'), edit.write('ab')]);
  await edit.send();
  await edit.end();
  assert.deepEqual(steps, ['hold tried true', 'edit tried a', 'edit new ab', 'send new', 'hold tried false']);
});

test('a task both hold: deleting it here deletes it there, and the bubble hears what went out', async () => {
  waitingLines.value = [own('line-s-3', 1)];
  list({ id: 'e2', text: 'x', files: [], state: 'held', at: 1, line: { store: 's', rev: 3 } });
  assert.ok(!steps.includes('leave line-s-3'), 'held there: the one that goes out by itself stays');
  sent = [];
  await new UnsentEdit(unsentTasks.value[0]!, sync).remove();
  assert.deepEqual(messages(), [{ id: 'e2', act: 'delete' }]);
  assert.ok(steps.includes('remove line-s-3'));
  assert.ok(tellTook({ store: 's', rev: 3 }));
  assert.deepEqual(messages()[1], { store: 's', rev: 3 });
});

test('sent here while a list of the bubble is on its way: one of the two copies always stays', async () => {
  const twin = { id: 'e3', text: 'x', files: [], state: 'waiting', at: 1, line: { store: 's', rev: 4 } };
  waitingLines.value = [own('line-s-4', 1, { refused: true })];
  list(twin);
  assert.ok(mayLeave());
  const sending = new UnsentEdit(unsentTasks.value[0]!, sync).send();
  await Promise.resolve();
  assert.ok(!mayLeave(), 'from the tap on this one stays');
  await sending;
  assert.deepEqual(messages(), [{ id: 'e3', act: 'delete' }]);
  list(twin);
  assert.ok(!mayLeave(), 'a list from before the delete changes nothing');
  list();
  here = false;
  sent = [];
  list({ ...twin, id: 'e4' });
  await new UnsentEdit(unsentTasks.value[0]!, sync).send();
  assert.deepEqual(messages(), [], 'this one had left for the copy there: that one stays');
  assert.ok(mayLeave());
});

test('the bubble sent the line with a screenshot: its task is never hidden or deleted for the copy here, and that copy goes', async () => {
  const shot = { id: 'e5', text: 'line-s-5', files: [{ name: 'Screenshot 1.jpg', kind: 'image' }], state: 'held', at: 1, line: { store: 's', rev: 5 }, more: true };
  list(shot);
  assert.deepEqual(bubbleLines(), [{ store: 's', rev: 5 }], 'the field here lets go of the line');
  waitingLines.value = [own('line-s-5', 2)];
  steps = [];
  list(shot);
  assert.deepEqual(steps, ['leave line-s-5', 'bubble'], 'also when it waits for him there');
  assert.ok(mayLeave());
  assert.deepEqual(unsentTasks.value.map(({ id }) => id), ['e5', 'line-s-5'], 'until then both are seen');
  sent = [];
  const mine = new UnsentEdit(unsentTasks.value[1]!, sync);
  await mine.write('line-s-5 and more'); await mine.send(); await mine.remove();
  assert.deepEqual(messages(), [], 'no step on this copy touches the screenshot');
  waitingLines.value = [];
  await new UnsentEdit(unsentTasks.value[0]!, sync).send();
  assert.deepEqual(messages().at(-1), { id: 'e5', act: 'send' });
});

test('deleted while on its way: it does not come back when it did not get away', async () => {
  const task = { id: 'd', text: 'Ask', files: [], state: 'waiting', at: 1 };
  list(task);
  await new UnsentEdit(unsentTasks.value[0]!, sync).remove();
  list(task);
  assert.deepEqual([unsentTasks.value, messages().length], [[], 1], 'a list from before it: nothing to see, nothing asked twice');
  list({ ...task, state: 'sending' });
  list(task);
  list(task);
  assert.deepEqual([unsentTasks.value, messages().length], [[], 2], 'asked once more');
});

test('words of a bubble task that left, and the storage is full: the next list tries again', async () => {
  list({ id: 'p', text: 'Ask', files: [], state: 'waiting', at: 1 });
  await new UnsentEdit(unsentTasks.value[0]!, sync).write('Ask Anna');
  full = true;
  list();
  await wait(0);
  full = false;
  list();
  list();
  assert.deepEqual(steps.filter((step) => step.startsWith('edit')), ['edit  Ask Anna', 'edit  Ask Anna']);
});

test('what he deleted of the agreed line crosses in both directions; a locked phone says nothing, and what is no such note is none', () => {
  steps = [];
  app({ t: 'bubble.tasks', list: [], gone: { store: 's', rev: 3, text: true, files: ['a', 7], more: 1 } });
  assert.deepEqual(bubbleDropped(), { store: 's', rev: 3, text: true, files: ['a'] });
  assert.deepEqual(steps, ['bubble'], 'the line looks at it');
  app({ t: 'bubble.tasks', list: [], gone: { store: 's', rev: 3, text: 'yes', files: 'a' } });
  assert.deepEqual(bubbleDropped(), { store: 's', rev: 3 }, 'nothing of it is named');
  for (const gone of [undefined, null, 'x', { rev: 3, text: true }, { store: 's', rev: '3', text: true }]) {
    app({ t: 'bubble.tasks', list: [], gone: { store: 's', rev: 3, text: true } });
    app({ t: 'bubble.tasks', list: [], gone });
    assert.equal(bubbleDropped(), undefined);
  }
  app({ t: 'bubble.tasks', list: [], gone: { store: 's', rev: 3, text: true }, away: true });
  assert.equal(bubbleDropped(), undefined);
  sent = [];
  assert.ok(tellDropped({ store: 's', rev: 3, files: ['a'] }));
  assert.deepEqual(sent, [{ t: 'bubble.gone', store: 's', rev: 3, files: ['a'] }]);
});

test('an app from before it hears nothing', () => {
  app({ t: 'status' });
  sent = [];
  assert.equal(tellTook({ store: 's', rev: 3 }), false);
  assert.equal(tellDropped({ store: 's', rev: 3, text: true }), false);
  assert.deepEqual(sent, []);
});
