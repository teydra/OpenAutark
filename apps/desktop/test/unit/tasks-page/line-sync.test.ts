// The unsent line of the Tasks field and the tasks given without the PC: nothing written or spoken is lost, and one task
// arrives once – with pages that close between two writes, two open pages, a device that stores nothing, answers that got lost
// and what older versions left behind. The sides: line-rig.ts.
// Owns: these assertions. Never: the rows' markup (unsent-tasks.test.ts) or the field's (task-input-*.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '../../../src/shared/model/tasks.ts';

const { bytes, cold, door, lost, pc, picture, rec, side, storage, wait } = await import('./line-rig.ts');
const { RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');

const errors = () => toasts.peek().filter((toast) => toast.tone === 'error').length;
const refusal = () => new RpcError({ code: 'bad_request', message: 'no' });
const old = (body: { text: string; attachments?: unknown[] }, more: object = {}) => ({ key: 'line', at: 5, body: { attachments: [], ...body }, ...more });

test('a crash keeps the words, the time choice, the picture and the recording; deleted stays deleted', async (t) => {
  const pcDoor = door(t);
  const here = await side({ open: false });
  const file = picture();
  await here.type('Call Ada at 9:00', [file, rec('take')]);
  here.line.choice.value = { picked: null, dropped: new Set(['9:00']) };
  await wait();
  here.crash();
  await cold(file.fileId);
  const next = await side({ kv: here.kv });
  assert.deepEqual([next.text(), next.files(), [...next.line.choice.peek().dropped]], ['Call Ada at 9:00', [file.fileId, 'take'], ['9:00']]);
  assert.deepEqual(pcDoor.asked, [], 'what is only written goes nowhere');
  await next.type('', []);
  assert.equal(next.kv.map.size, 0, 'an empty field leaves nothing behind');
  assert.equal(await bytes.get(file.fileId), undefined, 'nor the bytes of its picture');
  next.crash();
  assert.equal((await side({ kv: here.kv })).text(), '');
});

test('three tasks given offline are three rows, survive a restart and arrive once each, by themselves', async (t) => {
  const pcDoor = door(t);
  const all = ['Water the plants', 'Call the printer', 'Book a table'];
  const here = await side({ open: false });
  for (const text of all) { await here.type(text); void here.give(); await wait(5); }
  await wait(1_600);
  assert.deepEqual(here.rows(), all);
  here.crash();
  const next = await side({ kv: here.kv });
  await wait(80);
  assert.deepEqual([...pcDoor.made.values()], all);
  assert.deepEqual([next.rows(), next.queued(), next.text()], [[], [], '']);
});

test('a lost answer: asked again with the same id, no second task, and no error shown', async (t) => {
  const pcDoor = door(t);
  const before = errors();
  const here = await side();
  pcDoor.loseAnswers = 1;
  await here.type('Book a train');
  await here.give();
  here.crash();
  const next = await side({ kv: here.kv });
  assert.equal(new Set(pcDoor.asked).size, 1);
  assert.ok(pcDoor.asked.length >= 2);
  assert.deepEqual([[...pcDoor.made.values()], next.queued(), errors()], [['Book a train'], [], before]);
});

test('a page that closed between storing the Give and emptying the field sends it once and shows it nowhere', async (t) => {
  const pcDoor = door(t);
  const here = await side({ open: false });
  await here.type('Buy milk');
  const draft = [...here.kv.map].find(([key]) => key.startsWith('taskdraft:'))!;
  void here.give(); await wait();
  here.crash();
  here.kv.map.set(...draft);
  const next = await side({ kv: here.kv });
  assert.deepEqual([next.text(), [...pcDoor.made.values()], next.kv.map.size], ['', ['Buy milk'], 0]);
  next.crash();
  assert.equal((await side({ kv: here.kv })).text(), '');
});

test('a picture goes up with its task, under the PC\'s id, and its bytes leave this device after', async (t) => {
  const pcDoor = door(t);
  const here = await side({ open: false });
  const file = picture();
  await here.type('File this', [file]);
  void here.give({ files: [rec('take')], marks: { dictated: [{ start: 0, end: 4, file: 'take' }] } }); await wait();
  assert.ok(await bytes.get(file.fileId));
  await here.online(true); await wait(80);
  assert.deepEqual((pcDoor.params[0]!.attachments as { fileId: string }[]).map((one) => one.fileId), ['on-the-pc', 'take']);
  assert.equal(await bytes.get(file.fileId), undefined);
});

test('refused words come back into a free field with their files, and stay there over a restart', async (t) => {
  const pcDoor = door(t, () => true);
  const here = await side({ open: false });
  await here.type('One\nTwo', [rec('a')]);
  void here.give(); await wait();
  await here.online(true); await wait(80);
  assert.deepEqual([here.text(), here.files(), here.queued(), here.rows()], ['One\nTwo', ['a'], [], []]);
  here.crash();
  const next = await side({ kv: here.kv });
  assert.deepEqual([next.text(), next.files(), pcDoor.asked.length], ['One\nTwo', ['a'], 1], 'a refused line does not go by itself again');
});

test('refused words wait as a row while the field is in use; a tap puts them below, and neither borrows from the other', async (t) => {
  const pcDoor = door(t, (row) => row.startsWith('Call Ben'));
  const here = await side({ open: false });
  await here.type('Call Ben 9:00', [rec('a')]);
  here.line.choice.value = { picked: null, dropped: new Set(['9:00']) };
  void here.give(); await wait();
  await here.type('Buy milk 9:00', [rec('b')]);
  await here.online(true); await wait(80);
  assert.deepEqual([here.text(), here.files(), here.rows()], ['Buy milk 9:00', ['b'], ['Call Ben 9:00']]);
  assert.equal(here.line.choice.peek().dropped.size, 0);
  await here.tap('Call Ben 9:00');
  assert.deepEqual([here.text(), here.files(), here.rows(), here.queued()], ['Buy milk 9:00\nCall Ben 9:00', ['b', 'a'], [], []]);
  assert.deepEqual(here.kept()?.text, here.text());
  assert.equal(pcDoor.asked.length, 1);
});

test('one line of three refused: the two that stand are not asked again', async (t) => {
  const pcDoor = door(t, (row) => row === 'Two');
  const here = await side();
  await here.type('One\nTwo\nThree');
  await here.give();
  assert.deepEqual([here.text(), [...pcDoor.made.values()]], ['Two', ['One', 'Three']]);
});

test('a call the PC refuses whole says so once and gives everything back', async (t) => {
  const pcDoor = door(t);
  const before = errors();
  const here = await side();
  pcDoor.error = refusal();
  await here.type('Nothing goes', [rec('a')]);
  await here.give();
  assert.deepEqual([here.text(), here.files(), errors() - before], ['Nothing goes', ['a'], 1]);
});

test('the field says who else got the task', async (t) => {
  const pcDoor = door(t);
  pcDoor.tasks = [{ id: 'task_1', title: 'Post it', assigneeKind: 'agent', assigneeId: 'a1' } as Task];
  const here = await side();
  await here.type('Post it');
  await here.give();
  assert.deepEqual(here.line.told.peek().map((task) => task.title), ['Post it']);
});

test('two open pages: the one looked at shows what the other wrote; what both wrote stays, once each', async (t) => {
  door(t);
  const here = await side({ open: false });
  const there = await side({ kv: here.kv, open: false });
  await here.type('Buy milk');
  await there.sync.seen(); await wait();
  assert.equal(there.text(), 'Buy milk');
  await there.type('Buy milk and bread');
  await here.type('Call Ada');
  await here.sync.seen(); await wait();
  assert.equal(here.text(), 'Call Ada');
  assert.deepEqual(here.rows(), ['Buy milk and bread']);
  assert.equal(here.kept()?.text, 'Call Ada');
});

test('two open pages show the line, one deletes it: it is back nowhere, whatever the other does then', async (t) => {
  door(t);
  for (const other of ['is looked at', 'is typed in', 'only closes'] as const) {
    const here = await side({ open: false });
    const there = await side({ kv: here.kv, open: false });
    await here.type('Buy milk');
    await there.sync.seen(); await wait();
    assert.equal(there.text(), 'Buy milk');
    await here.type('');
    if (other !== 'only closes') { await there.sync.seen(); await wait(); assert.equal(there.text(), '', other); }
    if (other === 'is typed in') await there.type('Call Ada');
    await there.sync.settle(); there.crash();
    await here.sync.seen(); await here.sync.settle(); here.crash();
    const next = await side({ kv: here.kv, open: false });
    assert.deepEqual([next.text(), next.rows(), next.queued()], [other === 'is typed in' ? 'Call Ada' : '', [], []], other);
    next.crash();
  }
});
test('two open pages, one queue: each task arrives once', async (t) => {
  const pcDoor = door(t);
  const here = await side({ open: false });
  const there = await side({ kv: here.kv, open: false });
  await here.type('From here'); void here.give(); await wait();
  await there.sync.seen();
  await there.type('From there'); void there.give(); await wait();
  await Promise.all([here.online(true), there.online(true)]); await wait(80);
  assert.deepEqual([...pcDoor.made.values()].sort(), ['From here', 'From there']);
  assert.deepEqual(here.queued(), []);
});

test('a device that is full says so once, keeps trying by itself, and a restart waits for it', async (t) => {
  door(t);
  const before = errors();
  const here = await side({ open: false });
  here.kv.fails = true;
  await here.type('Buy'); await here.type('Buy milk');
  assert.equal(errors() - before, 1);
  await assert.rejects(here.sync.settle());
  here.kv.fails = false;
  await wait(2_500);
  assert.equal(here.kept()?.text, 'Buy milk');
  await here.sync.settle();
});

test('given on a full device: it still goes out from this page, and what was stored of it stays until then', async (t) => {
  const pcDoor = door(t);
  const here = await side({ open: false });
  await here.type('Buy milk');
  here.kv.fails = true;
  void here.give(); await wait();
  assert.equal(here.kept()?.text, 'Buy milk', 'a crash now finds the words');
  here.kv.fails = false;
  await here.online(true); await wait(80);
  assert.deepEqual([[...pcDoor.made.values()], here.kept(), here.text()], [['Buy milk'], undefined, '']);
});

test('a page without any storage loses nothing while it is open', async (t) => {
  const pcDoor = door(t);
  const here = await side({ kv: null, open: false });
  await here.type('Buy milk'); void here.give(); await wait(1_600);
  assert.deepEqual(here.rows(), ['Buy milk']);
  await here.online(true); await wait(80);
  assert.deepEqual([...pcDoor.made.values()], ['Buy milk']);
});

test('what older versions left: the line, the places of other pages, and entries that went once', async (t) => {
  const pcDoor = door(t);
  const kv = storage();
  kv.map.set('taskdraft:owner:line', old({ text: 'In the field' }));
  kv.map.set('taskdraft:owner:tab2', old({ text: 'Another page' }, { slot: 'tab2', at: 6 }));
  kv.map.set('taskdraft:owner:tab3', { key: 'line', half: true });
  const entry = { at: 1, attachments: [], picked: null, dropped: [], sound: { files: [] } };
  kv.map.set('taskgive:owner:e1', { ...entry, id: 'e1', text: 'Went once', tried: true, edited: true });
  kv.map.set('taskgive:owner:e2', { ...entry, id: 'e2', text: 'Said no', refused: true });
  kv.map.set('taskgive:owner:e3', { id: 'e3' });
  const here = await side({ kv }); await wait(80);
  assert.equal(here.text(), 'In the field');
  assert.deepEqual(here.rows().sort(), ['Another page', 'Said no']);
  assert.deepEqual([pcDoor.asked, [...pcDoor.made.values()]], [['e1'], ['Went once']]);
  assert.equal(kv.map.has('taskdraft:owner:tab2'), false, 'it stands once: as a row');
  await here.tap('Another page');
  assert.equal(here.text(), 'In the field\nAnother page');
});

test('the line of a version without scopes moves here once', async (t) => {
  door(t);
  const kv = storage();
  kv.map.set('taskdraft:line', old({ text: 'From long ago' }));
  const here = await side({ kv, legacy: true });
  assert.deepEqual([here.text(), here.kept()?.text, kv.map.has('taskdraft:line')], ['From long ago', 'From long ago', false]);
});

test('typed before storage was read: the kept line is a row, not gone', async (t) => {
  door(t);
  const kv = storage();
  kv.map.set('taskdraft:owner:line', old({ text: 'Kept' }));
  const here = await side({ kv, open: false, early: 'New' });
  assert.deepEqual([here.text(), here.kept()?.text, here.rows()], ['New', 'New', ['Kept']]);
});

test('another pairing neither sees nor sends what waits', async (t) => {
  const pcDoor = door(t);
  const here = await side({ open: false });
  await here.type('Given'); void here.give(); await wait();
  await here.type('Written');
  here.crash();
  const other = await side({ kv: here.kv, scope: 'someone' });
  assert.deepEqual([other.text(), other.rows(), pcDoor.asked], ['', [], []]);
});

test('a line left on the PC: a tap takes it and empties exactly that state, also when the answer got lost', async (t) => {
  door(t);
  const server = pc();
  server.put('Left there', ['a']);
  const here = await side({ server });
  await here.type('Mine');
  const left = here.line.onPc.peek()!;
  assert.equal(left.text, 'Left there');
  here.state.loseEmpty = 1;
  await assert.rejects(here.sync.recall(`line-${left.store}-${left.rev}`));
  assert.deepEqual([here.text(), here.files(), here.kept()?.text], ['Mine\nLeft there', ['a'], 'Mine\nLeft there']);
  await here.online(true);
  assert.deepEqual([here.text(), here.line.onPc.peek(), server.emptied], ['Mine\nLeft there', undefined, 1]);
});

test('a line written anew on the PC after it was read here is not emptied away', async (t) => {
  door(t);
  const server = pc();
  server.put('First');
  const here = await side({ server });
  const left = here.line.onPc.peek()!;
  server.put('Second');
  await here.sync.recall(`line-${left.store}-${left.rev}`);
  assert.deepEqual([here.text(), here.line.onPc.peek()?.text, server.line.text], ['First', 'Second', 'Second']);
});

test('a removed file does not come back, and its bytes go', async (t) => {
  door(t);
  const here = await side({ open: false });
  const file = picture();
  await here.type('With a picture', [file]);
  await here.type('With a picture', []);
  assert.equal(await bytes.get(file.fileId), undefined);
  here.crash();
  assert.deepEqual((await side({ kv: here.kv })).files(), []);
});

test('no room for the picture: the words are kept at once, the picture once there is room', async (t) => {
  door(t);
  const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
  const { batch, set } = pageStorage!;
  let full = true;
  const guard = <A extends unknown[]>(run: (...args: A) => Promise<void>) => async (...args: A) => { if (full) throw new Error('full'); return run(...args); };
  Object.assign(pageStorage!, { batch: guard(batch!), set: guard(set) });
  t.after(() => Object.assign(pageStorage!, { batch, set }));
  const here = await side({ open: false });
  const file = picture('big.png');
  await here.type('With a picture', [file]);
  assert.deepEqual([here.kept()?.text, here.kept()?.attachments, here.files()], ['With a picture', [], [file.fileId]]);
  full = false;
  await wait(2_500);
  assert.deepEqual(here.kept()?.attachments.map((one) => one.fileId), [file.fileId]);
});

test('the link breaks under the call: it waits, and late words stay in the new line', async (t) => {
  const pcDoor = door(t);
  const here = await side();
  pcDoor.error = lost();
  await here.type('First'); void here.give(); await wait();
  await here.type('Second');
  pcDoor.error = undefined;
  await here.online(true); await wait(80);
  assert.deepEqual([[...pcDoor.made.values()], here.text(), here.kept()?.text], [['First'], 'Second', 'Second']);
});
