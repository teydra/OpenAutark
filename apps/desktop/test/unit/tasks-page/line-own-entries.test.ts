// 2.1.263 (25.12.2026): the unsent tasks – three written offline are three, each edited, sent and deleted alone; the field has
// one text; what was deleted never comes back; nothing written is lost; one task arrives once. With pages that close between
// two writes, a device that stores nothing, an answer that got lost, and the phone's bubble holding the same line.
// The sides: line-rig.ts. Owns: these assertions only. Never: the rows' markup or the app's bridge (unsent-tasks.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { NO_CHOICE } from '../../../src/shared/model/task-line.ts';
import type { PendingLine } from '../../../src/ui/tasks/line-delivery.ts';

const { connected, lost, pc, rec, side, storage, typed, wait } = await import('./line-rig.ts');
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
    return { tasks: [], failed };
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

test('three tasks written offline are three: one edited, one deleted, and each that is left arrives once', async (t) => {
  const pcDoor = door(t);
  const here = await offline();
  for (const text of ['Water the plants', 'Call the printer', 'Book a table']) { here.type(text); await give(here); }
  assert.equal(here.line.text.peek(), '');
  const entries = await here.entries();
  assert.deepEqual(entries.map((entry) => entry.text), ['Water the plants', 'Call the printer', 'Book a table']);
  assert.equal(new Set(entries.map((entry) => entry.id)).size, 3);
  await here.sync.edit(entries[0]!.id, 'Water the garden');
  await here.sync.remove(entries[1]!.id);
  here.crash();
  const again = side(pc(), here.kv);
  await again.sync.begin(); await wait(80);
  assert.deepEqual([...pcDoor.made.values()], ['Water the garden', 'Book a table']);
  assert.deepEqual(await texts(again), []);
  assert.equal(again.line.text.peek(), '');
  again.crash();
});

test('rows the PC refuses are entries of their own, and Send on one sends that one', async (t) => {
  let refuse = true;
  const pcDoor = door(t, () => refuse);
  const here = await offline();
  here.type('One\nTwo\nThree'); here.add('a'); await give(here);
  here.online(true); await wait(60);
  const entries = await here.entries();
  assert.deepEqual(entries.map((entry) => [entry.text, entry.refused]), [['One', true], ['Two', true], ['Three', true]]);
  assert.equal(here.line.text.peek(), '', 'nothing of it is in the field');
  refuse = false;
  await here.sync.send(entries[1]!.id); await wait(60);
  assert.deepEqual([...pcDoor.made.values()], ['Two']);
  assert.deepEqual(await texts(here), ['One', 'Three']);
  here.crash();
});

test('both sides wrote another line: one is in the field, the other an entry, also when the page closed between the two', async () => {
  const server = pc();
  const phone = side(server);
  await phone.sync.begin();
  phone.type('Call Ben'); await typed();
  phone.online(false);
  phone.type('Call Ben\nBuy milk'); await wait(30);
  server.save({ store: server.line.store, rev: server.line.rev, save: 'window', text: 'Call Ben at 5', attachments: [] });
  const commit = phone.kv.batch!.bind(phone.kv);
  phone.kv.batch = async (changes) => { await commit(changes); phone.crash(); }; // the entry is written, the line not yet
  phone.online(true); await wait(50);
  phone.kv.batch = commit;
  assert.equal((await phone.entries()).length, 1);
  const again = side(server, phone.kv);
  await again.sync.begin(); await wait(50);
  assert.equal(again.line.text.peek(), 'Call Ben at 5');
  assert.deepEqual((await again.entries()).map((entry) => [entry.text, entry.refused]), [['Buy milk', true]]);
  again.crash();
});

test('a device that can store no entry keeps the words in the field: nothing is lost', async () => {
  const server = pc(), phone = side(server);
  await phone.sync.begin();
  phone.type('Call Ben'); await typed();
  phone.online(false);
  phone.type('Call Ben\nBuy milk'); await wait(30);
  server.save({ store: server.line.store, rev: server.line.rev, save: 'window', text: 'Call Ben at 5', attachments: [] });
  phone.kv.fails = true;
  phone.online(true); await wait(50);
  assert.deepEqual(phone.line.text.peek().split('\n').sort(), ['Buy milk', 'Call Ben at 5']);
  phone.crash();
});

test('what was deleted stays deleted: a lost answer, a restart and a second PC with the old line', async () => {
  const server = pc(), window = side(server), phone = side(server);
  await window.sync.begin(); await phone.sync.begin();
  phone.type('Old idea'); phone.add('a'); await typed();
  assert.deepEqual([window.line.text.peek(), window.files()], ['Old idea', ['a']]);
  window.online(false);
  phone.state.loseAnswers = 1;
  phone.type(''); phone.line.files.value = []; await typed();
  phone.crash();
  const again = side(server, phone.kv);
  await again.sync.begin();
  window.online(true); await wait(60);
  for (const here of [again, window]) {
    assert.deepEqual([here.line.text.peek(), here.files(), await texts(here)], ['', [], []]);
    here.crash();
  }
  assert.equal(server.line.text, '');
});

test('a deleted entry stays away when its answer comes late, also one with refused rows', async (t) => {
  const pcDoor = door(t, () => true);
  const gate = Promise.withResolvers<void>();
  pcDoor.block = gate.promise;
  const here = await offline();
  here.type('One\nTwo'); await give(here);
  here.online(true); await wait(40);
  const [entry] = await here.entries();
  assert.equal(entry?.tried, true, 'it is on its way');
  await here.sync.remove(entry!.id);
  gate.resolve(); await wait(40);
  assert.deepEqual(await texts(here), []);
  here.crash();
});

test('a task whose answer got lost goes again under its id, with its own words; what is written then is a new entry', async (t) => {
  const pcDoor = door(t);
  pcDoor.loseAnswers = Infinity;
  const here = await offline();
  here.type('Buy milk'); await give(here);
  here.online(true); await wait(30);
  here.online(false); await wait(10);
  pcDoor.loseAnswers = 0;
  const [entry] = await here.entries();
  assert.equal(entry?.tried, true);
  const mine = await here.sync.edit(entry!.id, 'Buy oat milk');
  assert.notEqual(mine, entry!.id);
  assert.deepEqual((await here.entries()).map((one) => [one.text, one.refused]).sort(), [['Buy milk', undefined], ['Buy oat milk', true]]);
  here.crash();
  const again = side(pc(), here.kv);
  await again.sync.begin(); await wait(60);
  assert.deepEqual([...pcDoor.made.values()], ['Buy milk']);
  assert.equal(new Set(pcDoor.asked).size, 1);
  assert.deepEqual(await texts(again), ['Buy oat milk']);
  again.crash();
});

test('two sides that send the same agreed line make one task; the same words written again are another', async (t) => {
  const pcDoor = door(t);
  await connected();
  const server = pc(), window = side(server), phone = side(server);
  await window.sync.begin(); await phone.sync.begin();
  phone.type('Buy milk'); await typed();
  window.online(false); phone.online(false);
  await give(window); await give(phone);
  assert.deepEqual((await window.entries())[0]?.id, `line-${server.line.store}-${server.line.rev}`);
  window.type('Buy milk'); await give(window);
  assert.equal(new Set((await window.entries()).map((entry) => entry.id)).size, 2);
  window.online(true); phone.online(true); await wait(150);
  assert.deepEqual([...pcDoor.made.values()], ['Buy milk', 'Buy milk']);
  assert.deepEqual([window.line.text.peek(), phone.line.text.peek(), server.line.text], ['', '', '']);
  window.crash(); phone.crash();
});

test('changed words of an agreed line go under an id of their own', async (t) => {
  const pcDoor = door(t);
  const server = pc(), here = side(server);
  await connected(); await here.sync.begin();
  here.type('Buy milk'); await typed();
  here.online(false); await give(here);
  const agreed = (await here.entries())[0]!.id;
  await here.sync.edit(agreed, 'Buy oat milk');
  here.online(true); await wait(60);
  assert.deepEqual([...pcDoor.made.values()], ['Buy oat milk']);
  assert.ok(!pcDoor.asked.includes(agreed), 'the bubble may send the agreed words under it');
  here.crash();
});

test('while he writes in an entry it stays; it leaves when he is done', async (t) => {
  const pcDoor = door(t);
  const here = await offline();
  here.type('Buy milk'); await give(here);
  const [entry] = await here.entries();
  here.sync.hold(entry!.id, true);
  here.online(true); await wait(40);
  assert.equal(pcDoor.asked.length, 0);
  await here.sync.edit(entry!.id, 'Buy oat milk');
  here.sync.hold(entry!.id, false); await wait(40);
  assert.deepEqual([...pcDoor.made.values()], ['Buy oat milk']);
  here.crash();
});

test('the bubble hears which agreed line went out here, and one it holds itself leaves the field, not what was added', async () => {
  await connected();
  const server = pc(), here = side(server);
  await here.sync.begin();
  here.type('Buy milk'); await typed();
  here.online(false);
  await give(here);
  assert.deepEqual(here.bubble.took, []);
  here.bubble.listens = true; here.sync.bubble(); here.sync.bubble();
  assert.deepEqual(here.bubble.took, [{ store: server.line.store, rev: server.line.rev }], 'told once, as soon as it listens');
  here.crash();

  const other = side(server);
  await other.sync.begin();
  other.online(false);
  other.type('Buy milk\nCall Ben');
  other.bubble.taken = [{ store: server.line.store, rev: server.line.rev }];
  other.sync.bubble(); await wait(40);
  assert.equal(other.line.text.peek(), 'Call Ben');
  other.sync.bubble(); await wait(40);
  assert.equal(other.line.text.peek(), 'Call Ben', 'once');
  other.crash();
});

test('the bubble holds the same task: this copy goes, but not one with other words, held, or being written in', async () => {
  await connected();
  const server = pc(), here = side(server);
  await here.sync.begin();
  here.type('Buy milk'); await typed();
  here.online(false);
  await give(here);
  const id = (await here.entries())[0]!.id;
  assert.equal(id, `line-${server.line.store}-${server.line.rev}`);
  here.sync.hold(id, true);
  await here.sync.leave(id, () => true);
  assert.deepEqual(await texts(here), ['Buy milk'], 'he writes in it');
  here.sync.hold(id, false);
  await here.sync.edit(id, 'Buy oat milk');
  await here.sync.leave(id, () => true);
  assert.deepEqual(await texts(here), ['Buy oat milk'], 'other words stand nowhere else');
  here.crash();

  const other = side(server);
  await other.sync.begin(); await wait(40);
  other.online(false);
  await give(other);
  assert.deepEqual(await texts(other), ['Buy milk']);
  await other.sync.leave(id, () => false);
  assert.deepEqual(await texts(other), ['Buy milk'], 'he sent this one: the other copy goes');
  await other.sync.leave(id, () => true);
  assert.deepEqual([await texts(other), other.line.text.peek()], [[], '']);
  other.crash();
});
test('better words for a recording do not make a second line of the first ones', async () => {
  const server = pc(), window = side(server), phone = side(server);
  await window.sync.begin(); await phone.sync.begin();
  phone.type('Bye milk'); phone.add('a'); await typed();
  phone.online(false);
  phone.sync.heard('Bye milk', 'Buy milk'); phone.type('Buy milk');
  window.type('Bye milk\nCall Ben'); await typed();
  phone.online(true); await wait(80);
  const all = [phone.line.text.peek(), ...await texts(phone)].join('\n').split('\n');
  assert.deepEqual(all.sort(), ['Buy milk', 'Call Ben']);
  window.crash(); phone.crash();
});

test('another PC and back: the line of the first is not a second task beside itself', async () => {
  const [home, office] = [pc(), pc()];
  const kv = storage();
  let here = side(home, kv);
  await here.sync.begin();
  here.type('Buy milk'); await typed(); here.crash();
  here = side(office, kv);
  await here.sync.begin(); await wait(60);
  assert.equal(office.line.text, 'Buy milk');
  here.type(''); await typed(); here.crash();
  here = side(home, kv);
  await here.sync.begin(); await wait(60);
  assert.deepEqual([here.line.text.peek(), home.line.text, await texts(here)], ['', '', []]);
  here.crash();
});

test('shortened at another PC and back at the first: the words taken out do not return, on neither side', async () => {
  const [home, office] = [pc(), pc()];
  const kv = storage();
  let here = side(home, kv);
  await here.sync.begin();
  here.type('Rake the leaves behind the shed'); here.add('a'); here.add('b'); await typed(); here.crash();
  here = side(office, kv);
  await here.sync.begin(); await wait(60);
  assert.equal(office.line.text, 'Rake the leaves behind the shed');
  here.type('Rake'); here.line.files.value = here.line.files.peek().slice(1); await typed(); here.crash();
  here = side(home, kv);
  await here.sync.begin(); await wait(60);
  assert.deepEqual([here.line.text.peek(), here.files(), await texts(here)], ['Rake', ['b'], []]);
  assert.deepEqual([home.line.text, home.line.attachments.map((file) => file.fileId)], ['Rake', ['b']]);
  here.crash();
});

test('words with another system\'s line ends stand in the field as it has them, so their marks fit', async () => {
  const server = pc(), here = side(server);
  server.save({ store: '', rev: 0, save: 'before', text: 'Call Ben\r\nShop 10:00', attachments: [] });
  await here.sync.begin(); await typed();
  assert.equal(here.line.text.peek(), 'Call Ben\nShop 10:00');
  assert.deepEqual(await texts(here), []);
  here.crash();
});

test('what an older version kept is still there: its line, and a refused one as an entry', async () => {
  await connected();
  const kv = storage();
  const old = side(pc(), kv);
  old.online(false);
  await old.sync.begin();
  old.type('From before'); old.add('b'); await old.sync.settle(); old.crash();
  for (const [key, value] of kv.map) if (key.startsWith('taskdraft:')) { const kept = value as { others?: unknown }; delete kept.others; }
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

test('a line that went out directly is empty and stays empty; its refused rows wait as entries', async () => {
  await connected();
  const server = pc(), here = side(server);
  await here.sync.begin();
  here.type('One\nTwo'); await typed();
  const id = here.sync.lineId('One\nTwo', []);
  assert.equal(id, `line-${server.line.store}-${server.line.rev}`);
  here.line.giving.value = true;
  assert.ok(await here.sync.park('One\nTwo', NO_CHOICE, ['Two']));
  here.sync.gave(id); here.type('');
  assert.notEqual(here.sync.lineId('One\nTwo', []), id);
  here.line.giving.value = false; await wait(60);
  assert.equal(server.line.text, '');
  here.crash();
  const again = side(server, here.kv);
  await again.sync.begin();
  assert.deepEqual([again.line.text.peek(), await texts(again)], ['', ['Two']]);
  again.crash();
});

test('three visits, three drafts under a fresh field; delete one and a picture, restart, send just one', async (t) => {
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
  await here.sync.remove(b.id);
  await here.sync.removeFile(a.id, 'a');
  await here.sync.settle();
  here.crash();
  const next = side(server, here.kv);
  next.online(false);
  await next.sync.begin();
  assert.deepEqual([next.field.text.peek(), next.row(), await texts(next)], ['', 'C', ['A']]);
  assert.deepEqual((await next.entries())[0]?.attachments.map((file) => file.fileId), ['b']);
  const calls: string[] = [];
  t.mock.method(rpc, 'call', async (_: string, params: any) => {
    calls.push(params.text);
    return { tasks: [], failed: [] };
  });
  next.sync.editAside('C2');
  await next.sync.sendAside({ files: [] });
  next.online(true);
  await typed();
  assert.deepEqual([calls, await texts(next), next.row()], [['C2'], ['A'], undefined]);
  next.crash();
});

test('a legacy joined line is a single draft, never input; X clears both sides even after restart', async () => {
  const server = pc(), pcPage = side(server);
  await pcPage.sync.begin();
  pcPage.type('First idea\nSecond idea\nFirst idea');
  pcPage.add('a');
  await typed();
  const phone = side(server);
  await phone.sync.begin();
  assert.equal(phone.field.text.peek(), '');
  assert.equal(phone.row(), server.line.text);
  phone.online(false);
  phone.bubble.listens = true;
  phone.sync.removeAside();
  await phone.sync.settle();
  assert.ok(phone.bubble.dropped.some((what) => what.text && what.files?.includes('a')));
  phone.crash();
  const again = side(server, phone.kv);
  await again.sync.begin();
  await typed();
  for (const device of [again, pcPage]) {
    assert.deepEqual([device.field.text.peek(), device.row(), device.files(), await texts(device)], ['', undefined, [], []]);
    device.crash();
  }
  assert.equal(server.line.text, '');
});
