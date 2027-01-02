// A spoken to-do (2.1.114, owner 21.12.2026: the wrong names must go): tasks.addLine's `marks` say which words were spoken with
// which attached recording (the phone's bubble, the Tasks page's line given before its better words came); the hearing model
// writes that line anew (voice/retake.ts) and the to-do's title and notes follow (tasks/spoken-title.ts) – quietly, and never
// over a title somebody changed. An untitled chat named after a spoken line follows it the same way.
// Owns: these assertions only. Never: a real hearing model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { VoiceRetake } from '../../../src/runtime/voice/retake.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { AddLineResult } from '../../../src/shared/model/task-center.ts';
import { OWNER, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import { LOCAL, models, said, wav } from '../voice/retake-harness.ts';

const FAST = 'fahr nach Verona';

function setup(answer: () => string | Promise<string> = () => said('Fahr nach Freilassing', '"Freilassing" 80 %, maybe "Verlassing"')) {
  const f = rpcFixture({ table: createHandlerTable() });
  Object.assign(f.services, models([LOCAL]), { stt: { state: () => 'ready' } });
  const told: unknown[] = [];
  f.services.bus.on('message.created', (message) => { if (message.authorKind === 'system') told.push(message); });
  new VoiceRetake(() => f.services, async () => ({ text: await answer(), modelId: 'ollama:hears', paid: false }));
  const owner = new TestClient(f.server, OWNER);
  let sounds = 0;
  const sound = async () => (await owner.call<{ id: string }>('files.upload', { name: 'dictation.wav', mime: 'audio/wav', dataBase64: wav(sounds += 1) })).id;
  const say = async (text: string, fileId: string, clientId: string, words = FAST) => (await owner.call<AddLineResult>('tasks.addLine', {
    text, clientId, attachments: [{ fileId }], from: 'phone', marks: { dictated: [{ start: text.indexOf(words), end: text.indexOf(words) + words.length, file: fileId }] },
  })).tasks[0];
  const line = (taskId: string) => {
    const row = f.services.db.get<{ id: string }>(`SELECT id FROM messages WHERE task_id = ? AND author_kind = 'human' ORDER BY seq LIMIT 1`, [taskId]);
    return new MessageRepo(f.services.db).get(row!.id)!;
  };
  const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 5)); };
  return { ...f, owner, sound, say, line, settle, told };
}

test('a spoken to-do is heard again: its line, its title and what its card asks have the better words; nobody is told of a change', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const task = await f.say(`Montag: ${FAST}\nund ruf vorher an`, await f.sound(), 'spoken-1');
  await f.settle();
  const line = f.line(task.id);
  assert.equal(line.body, 'Montag: Fahr nach Freilassing');
  assert.equal(line.meta.marks?.dictated?.[0].notes?.length, 1, 'the note, for whoever works on it');
  assert.equal(f.tasks.get(task.id)!.title, 'Montag: Fahr nach Freilassing');
  const widget = f.tasks.get(task.id)!.widget;
  assert.equal(widget?.type === 'confirm' && widget.instructions, 'Montag: Fahr nach Freilassing');
  assert.equal(f.told.length, 0);
});

test('a title somebody changed meanwhile stays; so does one without a recording of its own', async (t) => {
  let give!: (text: string) => void;
  const f = setup(() => new Promise<string>((resolve) => { give = resolve; }));
  t.after(f.cleanup);
  const task = await f.say(FAST, await f.sound(), 'spoken-3');
  await f.owner.call('tasks.save', { id: task.id, patch: { title: 'Ausflug' } }).catch(() => f.tasks.update(task.id, { title: 'Ausflug' }, HUMAN_ID));
  await f.settle();
  give(said('Fahr nach Freilassing'));
  await f.settle();
  assert.equal(f.line(task.id).body, 'Fahr nach Freilassing');
  assert.equal(f.tasks.get(task.id)!.title, 'Ausflug');
  const plain = (await f.owner.call<AddLineResult>('tasks.addLine', { text: FAST, clientId: 'typed', marks: { dictated: [{ start: 0, end: 4, file: 'f'.repeat(64) }] } })).tasks[0];
  await f.settle();
  assert.equal(f.tasks.get(plain.id)!.title, FAST, 'a file that is not this line\'s own is no recording of it');
});
