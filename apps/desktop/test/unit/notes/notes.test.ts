// A chat's shared notes (runtime/notes/store.ts, follow.ts, rpc/handlers/notes.ts): one memory file per chat,
// memory/chats/<chat>/notes.md – last write wins, the version is the time of the last change, a write sends
// notes.updated, append adds at the end, an empty text removes the file; notes.get / notes.meta / notes.save for the
// owner (an unknown chat is not found, `baseVersion` is accepted and not needed); a change on disk is told through the
// watcher's tap, a removed chat's notes go, and the old chat_notes rows move into their file once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bus } from '../../../src/runtime/bus.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { appendNotes, getNotes, notesMeta, notesPath, saveNotes } from '../../../src/runtime/notes/store.ts';
import { followNotes, moveOldNotes } from '../../../src/runtime/notes/follow.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/notes.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

function world() {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock();
  const bus = new Bus();
  const now = clock.now();
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('ch_1', 'One', 'human', ?, ?)`, [now, now]);
  const chats = { get: (id: string) => (id === 'ch_1' ? { id } : undefined) };
  const knowledge = new KnowledgeStore({ db, clock, bus });
  const updates: Array<{ conversationId: string; version: number }> = [];
  bus.on('notes.updated', (event) => updates.push(event));
  const services = { db, clock, bus, chats, knowledge } as unknown as RuntimeServices;
  return { db, clock, bus, knowledge, services, updates };
}

test('save and append: the one file, last write wins, the version is the time of the change, every write is announced', () => {
  const w = world();
  assert.deepEqual(getNotes(w.services, 'ch_1'), { conversationId: 'ch_1', text: '', version: 0 });
  const first = saveNotes(w.services, 'ch_1', '## Todo\n\nBook the venue', 'human');
  assert.equal(first.version, w.clock.now());
  assert.equal(w.knowledge.memoryRead(notesPath('ch_1'))?.text, '## Todo\n\nBook the venue', 'the chat\'s memory file holds them');
  w.clock.advance(1000);
  const appended = appendNotes(w.services, 'ch_1', 'Order the food', 'ag_a');
  assert.equal(appended.text, '## Todo\n\nBook the venue\n\nOrder the food');
  assert.equal(appended.version, w.clock.now());
  assert.equal(appended.updatedBy, 'ag_a');
  assert.deepEqual(notesMeta(w.services, 'ch_1'), { conversationId: 'ch_1', version: appended.version, updatedAt: appended.updatedAt, updatedBy: 'ag_a', size: appended.text.length });
  w.clock.advance(1000);
  assert.equal(saveNotes(w.services, 'ch_1', 'Fresh', 'human').text, 'Fresh');
  assert.equal(w.knowledge.history(`${notesPath('ch_1')}`).length >= 2, true, 'the old versions are kept');
  assert.deepEqual(w.updates.map((event) => event.version), [first.version, appended.version, w.clock.now()]);
  w.clock.advance(1000);
  assert.equal(saveNotes(w.services, 'ch_1', '  ', 'human').version, 0, 'an empty text removes the file');
  assert.equal(w.knowledge.memoryRead(notesPath('ch_1')), undefined);
  assert.equal(w.updates.at(-1)?.version, w.clock.now(), 'the removal is told with a new time');
});

test('notes.get / meta / save for the owner; an unknown chat is not found; baseVersion is accepted', async () => {
  const w = world();
  const table = new HandlerTable();
  register(table);
  const ctx = { services: w.services, scope: { kind: 'owner' }, extras: {} } as unknown as HandlerContext;
  const call = async (method: string, params: unknown) => table.get(method)!.handler(params as never, ctx);
  const saved = await call('notes.save', { conversationId: 'ch_1', text: 'Plan', baseVersion: 0 }) as { version: number; updatedBy: string };
  assert.deepEqual([saved.version > 0, saved.updatedBy], [true, 'human']);
  w.clock.advance(1000);
  assert.ok((await call('notes.save', { conversationId: 'ch_1', text: 'Plan B', baseVersion: 0 }) as { version: number }).version > saved.version, 'an older base version still saves');
  assert.equal((await call('notes.get', { conversationId: 'ch_1' }) as { text: string }).text, 'Plan B');
  assert.equal((await call('notes.meta', { conversationId: 'ch_1' }) as { size: number }).size, 6);
  await assert.rejects(call('notes.get', { conversationId: 'ch_none' }), /not found/i);
});

test('a change of the file another way is told; a removed chat\'s notes go; old rows move once', () => {
  const w = world();
  let tap: ((name: string, parts?: readonly string[]) => void) | undefined;
  w.db.run(`INSERT INTO chat_notes (conversation_id, text, version, updated_at, updated_by) VALUES ('ch_1', 'From the table', 4, 0, 'ag_a')`);
  const services = { ...w.services, rootWatcher: { tap: (listener: typeof tap) => { tap = listener; return () => undefined; } } } as unknown as RuntimeServices;
  followNotes(services);
  assert.deepEqual([getNotes(w.services, 'ch_1').text, getNotes(w.services, 'ch_1').updatedBy], ['From the table', 'ag_a'], 'moved into the file');
  assert.equal(w.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_notes')?.n, 0, 'the row is gone');
  w.clock.advance(1000);
  saveNotes(w.services, 'ch_1', 'Newer', 'human');
  moveOldNotes(services);
  assert.equal(getNotes(w.services, 'ch_1').text, 'Newer', 'a second start changes nothing');
  w.db.run(`INSERT INTO chat_notes (conversation_id, text, version, updated_at, updated_by) VALUES ('ch_1', 'Older row', 5, ?, 'ag_a')`, [w.clock.now() - 500]);
  moveOldNotes(services);
  assert.equal(getNotes(w.services, 'ch_1').text, 'Newer', 'a row older than the file only goes');
  w.clock.advance(1000);
  w.db.run(`INSERT INTO chat_notes (conversation_id, text, version, updated_at, updated_by) VALUES ('ch_1', 'Edited on the older PC', 6, ?, 'human')`, [w.clock.now() - 100]);
  moveOldNotes(services);
  assert.equal(getNotes(w.services, 'ch_1').text, 'Edited on the older PC', 'a row newer than the file wins');
  assert.ok(w.knowledge.history(notesPath('ch_1')).some((item) => item.body === 'Newer'), 'the file\'s text stays as an old version');
  assert.equal(w.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_notes')?.n, 0);

  w.updates.length = 0;
  tap!('memory', ['chats', 'ch_1', 'notes.md']);
  tap!('memory', ['chats', 'ch_1', 'other.md']);
  tap!('agents', ['chats', 'ch_1', 'notes.md']);
  assert.deepEqual(w.updates, [{ conversationId: 'ch_1', version: getNotes(w.services, 'ch_1').version, updatedAt: getNotes(w.services, 'ch_1').version }]);

  w.bus.emit('conversation.removed', { id: 'ch_1' });
  assert.equal(w.knowledge.memoryRead(notesPath('ch_1')), undefined, 'gone with the chat');
});
