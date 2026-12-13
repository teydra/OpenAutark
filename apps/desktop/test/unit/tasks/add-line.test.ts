// The one task door (tasks.addLine, Einfach-Runde 29.11.2026; runtime/tasks/line.ts, handlers task-center.ts and
// people/rpc-tasks.ts): the raw text makes one to-do per non-empty line, the used time phrase leaves the title and gives the
// time, the files go on the first to-do only, line n has the clientId `${clientId}:${n}` so a retried send makes nothing
// twice, the titles that did not stand are reported, a device with only 'todo' may call it, a colleague's call works like
// the owner's (their own to-dos, their own uploads, a quest they read), and the line takes no `target` or `private`.
// Owns: these assertions only. Never: the line rule itself (tasks-page/input-model.test.ts) or a model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import { LINE_TEXT_MAX, type AddLineResult } from '../../../src/shared/model/task-center.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { findTimes } from '../../../src/shared/text/when.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { peopleRig } from '../people/rig.ts';
import { registerPersonVoice } from '../../../src/runtime/people/rpc-voice.ts';

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  return { ...f, owner: new TestClient(f.server, OWNER), todo: new TestClient(f.server, TODO_ONLY) };
}

const upload = (client: TestClient, name: string) => client.call<{ id: string }>('files.upload', { name, mime: 'image/jpeg', dataBase64: Buffer.from(`bytes of ${name}`).toString('base64') });

test('one to-do per non-empty line; the used time phrase leaves its title and gives the time', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const text = 'Buy milk\n\nCall Anna /18:00\r\nTax';
  const at = findTimes(text, f.clock.now(), dayZone(f.services))[0].at;
  const result = await f.owner.call<AddLineResult>('tasks.addLine', { text, clientId: 'send1' });
  assert.deepEqual(result.tasks.map((task) => task.title), ['Buy milk', 'Call Anna', 'Tax']);
  assert.deepEqual(result.tasks.map((task) => f.tasks.get(task.id)!.at), [undefined, at, undefined]);
  assert.deepEqual(result.failed, []);
  assert.ok(result.tasks.every((task) => task.assigneeKind === 'human' && task.conversationId === undefined), 'the person\'s own chat-free to-dos, as quickCreate makes them');
  const dropped = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'Call Ben /18:00', clientId: 'send2', dropped: ['/18:00'] });
  assert.equal(dropped.tasks[0].title, 'Call Ben /18:00', '× on the phrase: the words stay, no time');
  assert.equal(f.tasks.get(dropped.tasks[0].id)!.at, undefined);
  const slot = f.clock.now() + 3_600_000;
  const placed = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'One\nTwo', clientId: 'send3', slotAt: slot });
  assert.deepEqual(placed.tasks.map((task) => [f.tasks.get(task.id)!.at, f.tasks.get(task.id)!.minutes]), [[slot, 30], [slot, 30]]);
  const daysAlone = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'Write Anna on Friday', clientId: 'send4' });
  assert.equal(daysAlone.tasks[0].title, 'Write Anna on Friday', 'a day alone is only offered');
  const picked = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'Write Ben on Friday', clientId: 'send5', picked: 'friday' });
  assert.equal(picked.tasks[0].title, 'Write Ben');
  assert.notEqual(f.tasks.get(picked.tasks[0].id)!.at, undefined);
});

test('a long dictated line (12.12.2026: a 16-minute prompt, about 42,000 characters) stands whole – one to-do, every word in its notes', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const words = Array.from({ length: 6000 }, (_, i) => `word${i}`).join(' ');
  assert.ok(words.length > 42_000 && words.length <= LINE_TEXT_MAX);
  const result = await f.owner.call<AddLineResult>('tasks.addLine', { text: words, clientId: 'long1', from: 'phone' });
  assert.equal(result.tasks.length, 1);
  assert.equal(f.tasks.get(result.tasks[0].id)!.notes, words, 'a cut first line: the notes hold the whole text');
  await assert.rejects(f.owner.call('tasks.addLine', { text: 'x'.repeat(LINE_TEXT_MAX + 1), clientId: 'long2' }), /text/, 'past the one limit: refused, never cut');
});

test('the files go on the first to-do only; files without words make one to-do', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const shot = await upload(f.owner, 'screen-1.jpg');
  const result = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'Fix header\nCheck footer', clientId: 'files1', attachments: [{ fileId: shot.id, name: 'screen-1.jpg' }] });
  assert.deepEqual(result.tasks.map((task) => f.tasks.get(task.id)!.files?.map((file) => file.name) ?? []), [['screen-1.jpg'], []]);
  const onlyFiles = await f.owner.call<AddLineResult>('tasks.addLine', { text: '', clientId: 'files2', attachments: [{ fileId: shot.id, name: 'dictation-1.wav' }] });
  assert.equal(onlyFiles.tasks.length, 1);
  assert.equal(onlyFiles.tasks[0].title, 'dictation-1.wav');
  await assert.rejects(f.owner.call('tasks.addLine', { text: '  ', clientId: 'files3' }), /Type what should be done/);
});

test('a retried send makes nothing twice (line n has the clientId `${clientId}:${n}`)', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const first = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'One\nTwo', clientId: 'retry1' });
  const again = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'One\nTwo', clientId: 'retry1' });
  assert.deepEqual(again.tasks.map((task) => task.id), first.tasks.map((task) => task.id));
  assert.equal((await f.owner.call<TaskView[]>('todos.list')).length, 2);
  assert.equal(f.db.get<{ client_id: string }>('SELECT client_id FROM tasks WHERE id = ?', [first.tasks[1].id])?.client_id, 'qt:human:retry1:1');
});

test('the titles that did not stand are reported; when none stood the call fails', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const real = f.tasks.create.bind(f.tasks);
  (f.tasks as unknown as { create: unknown }).create = (input: { title: string }, options: unknown) => {
    if (input.title === 'Two') throw new WorkforceError('bad_request', 'disk full');
    return (real as (a: unknown, b: unknown) => TaskView)(input, options);
  };
  const result = await f.owner.call<AddLineResult>('tasks.addLine', { text: 'One\nTwo\nThree', clientId: 'part1' });
  assert.deepEqual(result.tasks.map((task) => task.title), ['One', 'Three']);
  assert.deepEqual(result.failed, ['Two']);
  await assert.rejects(f.owner.call('tasks.addLine', { text: 'Two', clientId: 'part2' }), /disk full/);
});

test('every phone adds lines and gives work to others (Einfach-Runde 2); unknown keys are refused', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const mine = await f.todo.call<AddLineResult>('tasks.addLine', { text: 'Water the plants', clientId: 'dev1' });
  assert.equal(mine.tasks[0].assigneeKind, 'human');
  f.org.add(agent('ag_ava', 'Ava'));
  const sent = await f.todo.call<AddLineResult>('tasks.addLine', { text: 'Fix it', clientId: 'dev2' });
  assert.notEqual(sent.tasks[0].assigneeKind, 'human', 'no device tier refuses a line that goes to the router');
  assert.equal((await f.owner.request('tasks.addLine', { text: 'x', clientId: 'dev3', at: 5 })).error?.code, 'bad_request');
  assert.equal((await f.owner.request('tasks.addLine', { text: 'x' })).error?.code, 'bad_request', 'the clientId is required');
});

test('a colleague\'s call: their own to-dos ("AI helps" off), their own uploads, a quest they read; no `target` or `private`', async (t) => {
  const r = peopleRig({ modules: [registerPersonVoice] }); // files.upload: their own screenshots
  t.after(() => r.cleanup());
  const anna = await r.join('Anna Berg', { scopes: { spaces: ['sp_company'], startChats: true, assignAgents: true } });
  const ben = await r.join('Ben Vogt');
  r.services.settings.update({ day: { aiHelps: false } }); // every line stays its writer's own ("Only me")
  const shot = await upload(anna.client,'screen-1.jpg');
  const quest = await anna.client.call<TaskView>('tasks.create', { kind: 'quest', title: 'Trade fair' });
  const result = await anna.client.call<AddLineResult>('tasks.addLine', { text: 'Book the booth\nPrint the flyers', clientId: 'p1', quest: quest.id, attachments: [{ fileId: shot.id, name: 'screen-1.jpg' }] });
  assert.equal(result.tasks.length, 2);
  for (const task of result.tasks) {
    const stored = r.tasks.get(task.id)!;
    assert.deepEqual([stored.assigneeId, stored.createdBy, stored.parentId, stored.private], [anna.person.id, anna.person.id, quest.id, true]);
    assert.equal(task.createdBy, 'human', 'seen from her side');
  }
  assert.deepEqual(result.tasks.map((task) => r.tasks.get(task.id)!.files?.length ?? 0), [1, 0]);
  const again = await anna.client.call<AddLineResult>('tasks.addLine', { text: 'Book the booth\nPrint the flyers', clientId: 'p1', quest: quest.id });
  assert.deepEqual(again.tasks.map((task) => task.id), result.tasks.map((task) => task.id), 'a retry is the same send');
  await assert.rejects(ben.client.call('tasks.addLine', { text: 'x', clientId: 'p2', attachments: [{ fileId: shot.id }] }), /files you uploaded/);
  for (const [key, value] of Object.entries({ target: { kind: 'me' }, private: true })) {
    const refused = await anna.client.request('tasks.addLine', { text: 'x', clientId: 'p3', [key]: value });
    assert.deepEqual([refused.error?.code, refused.error?.details?.param], ['bad_request', `params.${key}`], 'the line names no owner');
  }
  const other = r.tasks.create({ kind: 'quest', title: 'Not hers', assigneeKind: 'agent', assigneeId: 'ag_secret', createdBy: 'ag_secret' });
  await assert.rejects(anna.client.call('tasks.addLine', { text: 'x', clientId: 'p4', quest: other.id }), /not found/i, 'only a quest they read');
});
