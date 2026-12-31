// The tasks that wait for the PC: three written offline are three and go out by themselves; words the PC refused come back into
// the field, files and all; one that waits while the field is in use goes there with a tap. Nothing written is lost; one task
// arrives once. With pages that close between two writes, a device that stores nothing and an answer that got lost.
// The sides: line-rig.ts. Owns: these assertions only. Never: the rows' markup (unsent-tasks.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { NO_CHOICE } from '../../../src/shared/model/task-line.ts';
import type { PendingLine } from '../../../src/ui/tasks/line-delivery.ts';

const { connected, LineOutbox, lost, pc, rec, side, storage, typed, wait } = await import('./line-rig.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');

type Side = ReturnType<typeof side>;
const texts = async (here: Side) => (await here.entries()).map((entry) => entry.text);
const give = (here: Side, files = here.line.files.peek()) => here.sync.give(here.line.text.peek(), files, { files: [] });

/** The PC's task door: one task per row and client id, however often it is asked. */
function door(t: TestContext, refuse: (row: string) => boolean = () => false) {
  const state = { made: new Map<string, string>(), asked: [] as string[], loseAnswers: 0, block: undefined as Promise<void> | undefined };
  t.mock.method(rpc, 'call', async (_: string, params: { text: string; clientId?: string; clientMessageId?: string }) => {
    const id = params.clientId ?? params.clientMessageId ?? JSON.stringify(params);
    state.asked.push(id);
    const failed: string[] = [];
    params.text.split('\n').forEach((row, at) => { if (refuse(row)) failed.push(row); else state.made.set(`${id}:${at}`, row); });
    await state.block;
    if (state.loseAnswers > 0) { state.loseAnswers -= 1; throw lost(); }
    return { tasks: [], failed, keepFiles: failed.length > 0 };
  });
  return state;
}
const offline = async (kv = storage(), server = pc()) => {
  await connected();
  const here = side(server, kv);
  here.online(false);
  await here.sync.begin();
  return here;
};

test('three tasks written offline are three, and each arrives once, by itself', async (t) => {
  const pcDoor = door(t);
  const here = await offline();
  for (const text of ['Water the plants', 'Call the printer', 'Book a table']) { here.type(text); await give(here); }
  assert.equal(here.line.text.peek(), '');
  const entries = await here.entries();
  assert.deepEqual(entries.map((entry) => entry.text), ['Water the plants', 'Call the printer', 'Book a table']);
  assert.equal(new Set(entries.map((entry) => entry.id)).size, 3);
  here.crash();
  const again = side(pc(), here.kv);
  await again.sync.begin(); await wait(80);
  assert.deepEqual([...pcDoor.made.values()], ['Water the plants', 'Call the printer', 'Book a table']);
  assert.deepEqual(await texts(again), []);
  assert.equal(again.line.text.peek(), '');
  again.crash();
});

test('words the PC refuses come back into the field with their files, and stay there over a restart', async (t) => {
  door(t, () => true);
  const here = await offline();
  here.type('One\nTwo\nThree'); here.add('a'); await give(here);
  here.online(true); await wait(80);
  assert.deepEqual([here.line.text.peek(), here.files(), await texts(here)], ['One\nTwo\nThree', ['a'], []]);
  await typed(); here.crash();
  const again = side(pc(), here.kv);
  await again.sync.begin(); await wait(40);
  assert.deepEqual([again.row(), again.files()], ['One\nTwo\nThree', ['a']]);
  again.crash();
});

test('refused words wait while the field is in use, and a tap puts them below what is there', async (t) => {
  door(t, (row) => row === 'Call Ben');
  const here = await offline();
  here.type('Call Ben'); here.add('a'); await give(here);
  here.type('Buy milk'); here.add('b'); await typed();
  here.online(true); await wait(80);
  const [entry] = await here.entries();
  assert.deepEqual([here.line.text.peek(), entry?.text, entry?.refused], ['Buy milk', 'Call Ben', true]);
  await here.sync.recall(entry!.id); await wait(40);
  assert.deepEqual([here.line.text.peek(), here.files(), await texts(here)], ['Buy milk\nCall Ben', ['b', 'a'], []]);
  here.crash();
  const again = side(pc(), here.kv);
  await again.sync.begin(); await wait(40);
  assert.deepEqual([again.row(), again.files()], ['Buy milk\nCall Ben', ['b', 'a']]);
  again.crash();
});

test('a device that can store no entry keeps the words in the field: nothing is lost', async () => {
  const kv = storage();
  const before = await offline(kv);
  before.type('Call Ben'); await before.sync.settle(); before.crash();
  const here = await offline(kv);
  assert.equal(here.row(), 'Call Ben');
  kv.fails = true;
  here.field.text.value = 'Buy milk'; await wait(50);
  assert.deepEqual([here.field.text.peek(), here.row()], ['Call Ben\nBuy milk', undefined]);
  here.crash();
});

test('a task whose answer got lost goes again under its id, with its own words; what is written then is a new one', async (t) => {
  const pcDoor = door(t);
  pcDoor.loseAnswers = Infinity;
  const here = await offline();
  here.type('Buy milk'); await give(here);
  here.online(true); await wait(30);
  here.online(false); await wait(10);
  pcDoor.loseAnswers = 0;
  const [entry] = await here.entries();
  assert.equal(entry?.tried, true);
  here.type('Buy oat milk'); await typed();
  here.crash();
  const again = side(pc(), here.kv);
  await again.sync.begin(); await wait(60);
  assert.deepEqual([...pcDoor.made.values()], ['Buy milk']);
  assert.equal(new Set(pcDoor.asked).size, 1);
  assert.equal(again.row(), 'Buy oat milk');
  again.crash();
});

test('refused rows of a line that went out directly wait as entries, the line itself is empty and stays empty', async () => {
  await connected();
  const server = pc(), here = side(server);
  await here.sync.begin();
  here.type('One\nTwo'); await typed();
  here.line.giving.value = true;
  assert.ok(await here.sync.park('One\nTwo', NO_CHOICE, ['Two']));
  here.type(''); here.line.giving.value = false; await wait(60);
  here.crash();
  const again = side(server, here.kv);
  await again.sync.begin();
  assert.deepEqual([again.line.text.peek(), await texts(again)], ['', ['Two']]);
  again.crash();
});

test('what an older version kept is still there: its line, and a refused one as an entry', async () => {
  await connected();
  const kv = storage();
  const old = side(pc(), kv);
  old.online(false);
  await old.sync.begin();
  old.type('From before'); old.add('b'); await old.sync.settle(); old.crash();
  for (const [key, value] of kv.map) if (key.startsWith('taskdraft:')) Object.assign(value as object, { base: { store: '', rev: 0, body: { text: '', attachments: [] } }, sent: [] });
  const { LineOutbox } = await import('./line-rig.ts');
  const entry: PendingLine = { id: 'up-old', at: 1, refused: true, text: 'One\nTwo', attachments: [rec('a')], picked: null, dropped: [...NO_CHOICE.dropped], sound: { files: [] } };
  await new LineOutbox('owner', kv).put(entry);
  const here = side(pc(), kv);
  here.online(false);
  await here.sync.begin();
  assert.deepEqual([here.line.text.peek(), here.files()], ['From before', ['b']]);
  assert.deepEqual((await here.entries()).map((one) => [one.id, one.text, one.attachments.length]), [['up-old', 'One\nTwo', 1]]);
  here.crash();
});

test('three visits, three drafts under a fresh field; a tap takes one back, restart, send just that one', async (t) => {
  const server = pc(), here = side(server);
  here.online(false);
  await here.sync.begin();
  for (const text of ['A', 'B', 'C']) {
    here.field.text.value = text;
    if (text === 'A') here.field.files.value = [rec('a'), rec('b')];
    await here.sync.settle();
    here.sync.opened();
    assert.equal(here.field.text.peek(), '');
    assert.equal(here.row(), text);
  }
  const [a, b] = await here.entries();
  assert.ok(a && b);
  assert.deepEqual([a.text, b.text], ['A', 'B']);
  await here.sync.recall(a.id);
  assert.deepEqual([here.field.text.peek(), here.files(), here.row(), await texts(here)], ['A', ['a', 'b'], undefined, ['B', 'C']]);
  await here.sync.settle();
  here.crash();
  const next = side(server, here.kv);
  next.online(false);
  await next.sync.begin();
  assert.deepEqual([next.row(), next.files(), await texts(next)], ['A', ['a', 'b'], ['B', 'C']]);
  const calls: string[] = [];
  t.mock.method(rpc, 'call', async (_: string, params: any) => {
    calls.push(params.text);
    return { tasks: [], failed: [] };
  });
  next.line.files.value = [rec('b')];
  await next.sync.sendAside({ files: [] });
  next.online(true);
  await typed();
  assert.deepEqual([calls, await texts(next), next.row()], [['A'], ['B', 'C'], undefined]);
  next.crash();
});
