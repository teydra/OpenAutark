// Notes editor: an update notice that cannot be applied at once is not lost (round 59 E), and a notice for a
// replaced document with the same version is not mistaken for a duplicate (F). The notes are the real store
// (runtime/notes/store.ts) with its real events; the editor's calls are its own fixtures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bus } from '../../../src/runtime/bus.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { appendNotes, getNotes, saveNotes } from '../../../src/runtime/notes/store.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import * as notesSync from '../../../src/ui/workspace/notes-sync.ts';
import { NotesSync, type NotesCalls } from '../../../src/ui/workspace/notes-sync.ts';
import { ManualClock } from '../fakes.ts';

const turn = () => new Promise((resolve) => setImmediate(resolve));

function world() {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock();
  const bus = new Bus();
  const now = clock.now();
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('ch_1', 'One', 'human', ?, ?)`, [now, now]);
  const services = { db, clock, bus, chats: { get: (id: string) => (id === 'ch_1' ? { id } : undefined), members: () => [] } } as unknown as RuntimeServices;
  const stored = () => getNotes(services, 'ch_1');
  const write = (text: string, by = 'human') => saveNotes(services, 'ch_1', text, by);
  const agentAppends = (text: string) => appendNotes(services, 'ch_1', text, 'ag_a');
  let reads = 0;
  const calls: NotesCalls = { get: async () => { reads++; return stored(); }, save: async (text) => write(text), errorText: (error) => (error as Error).message };
  const sync = new NotesSync(calls, 60_000);
  // The view's own wiring: every notice of the chat reaches the editor.
  bus.on('notes.updated', notesSync.notesListener(sync, 'ch_1'));
  write('start');
  return { db, sync, calls, stored, write, agentAppends, reads: () => reads, state: () => sync.state.peek() };
}

test('E: an agent write that arrived during a save is loaded once the save is acknowledged', async () => {
  const w = world();
  await w.sync.load();
  const gate = Promise.withResolvers<void>();
  w.calls.save = async (text) => { const result = w.write(text); await gate.promise; return result; }; // stored, response delayed
  w.sync.edit('mine');
  const pending = w.sync.flush();
  await turn();
  w.agentAppends('paid');
  gate.resolve();
  await pending;
  await turn();
  assert.equal(w.state().text, 'mine\n\npaid\n');
  assert.equal(w.state().dirty, false);
  w.sync.edit(w.state().text + '!');
  await w.sync.flush();
  assert.equal(w.stored().text, 'mine\n\npaid\n!', "the agent's entry is still there");
});

test('E: the editor\'s own echo during a save causes no refresh', async () => {
  const w = world();
  await w.sync.load();
  const before = w.reads();
  w.sync.edit('mine');
  await w.sync.flush(); // the store's event for this very save arrives before the acknowledgement
  await turn();
  assert.equal(w.reads(), before);
  assert.deepEqual([w.state().text, w.state().version, w.state().dirty], ['mine', 2, false]);
});

test('E: with a newer edit waiting, a notice seen during the save does not replace it (last write wins)', async () => {
  const w = world();
  await w.sync.load();
  const gate = Promise.withResolvers<void>();
  let first = true;
  w.calls.save = async (text) => { const result = w.write(text); if (first) { first = false; await gate.promise; } return result; };
  w.sync.edit('mine');
  const pending = w.sync.flush();
  await turn();
  w.agentAppends('paid');
  w.sync.edit('mine, changed');
  const before = w.reads();
  gate.resolve();
  await pending;
  await w.sync.flush();
  await turn();
  assert.equal(w.stored().text, 'mine, changed');
  assert.equal(w.state().text, 'mine, changed');
  assert.equal(w.state().dirty, false);
  assert.equal(w.reads(), before, 'the second save covers the agent write: nothing to load');
});

test('E: an agent write during the second save of a run is still loaded', async () => {
  const w = world();
  await w.sync.load();
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let n = 0;
  w.calls.save = async (text) => { const gate = gates[n++]; const result = w.write(text); await gate?.promise; return result; };
  w.sync.edit('one');
  const pending = w.sync.flush();
  await turn();
  w.sync.edit('two');
  void w.sync.flush();
  gates[0].resolve();
  await turn();
  w.agentAppends('late');
  gates[1].resolve();
  await pending;
  await turn();
  assert.equal(w.state().text, 'two\n\nlate\n');
});

test('F: a replacement with the same version and another time is loaded, an exact duplicate is not', async () => {
  const w = world();
  await w.sync.load();
  const before = w.reads();
  w.sync.changed(1, w.state().updatedAt); // exactly what is shown
  await turn();
  assert.equal(w.reads(), before, 'a duplicate costs no read');
  w.sync.changed(1); // no time given: only the version counts, as before
  await turn();
  assert.equal(w.reads(), before);
  // Another PC's accepted row: same version, later time, new text.
  w.db.run(`UPDATE chat_notes SET text = 'new plan', updated_at = 200 WHERE conversation_id = 'ch_1'`);
  w.sync.changed(1, 200);
  await turn();
  assert.deepEqual([w.state().text, w.state().version, w.state().updatedAt], ['new plan', 1, 200]);
});

test('F: a replacement notice never touches typed text', async () => {
  const w = world();
  await w.sync.load();
  w.sync.edit('mine');
  const before = w.reads();
  w.sync.changed(1, 200);
  await turn();
  assert.equal(w.reads(), before);
  assert.deepEqual([w.state().text, w.state().dirty], ['mine', true]);
});

test('F: the view hands the chat\'s notices on with their time and ignores other chats', async () => {
  const seen: Array<[number, number | undefined]> = [];
  const sync = { changed: (version: number, updatedAt?: number) => seen.push([version, updatedAt]) } as unknown as NotesSync;
  const listener = notesSync.notesListener(sync, 'ch_1');
  listener({ conversationId: 'ch_1', version: 3, updatedAt: 500 });
  listener({ conversationId: 'ch_2', version: 9, updatedAt: 900 });
  assert.deepEqual(seen, [[3, 500]]);
});
