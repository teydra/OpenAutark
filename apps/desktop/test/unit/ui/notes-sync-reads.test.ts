// Notes editor: a read that lost to newer truth (a local edit, a save, a newer read) changes nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatNotes } from '../../../src/shared/model/notes.ts';
import { NotesSync, type NotesCalls } from '../../../src/ui/workspace/notes-sync.ts';

const note = (text: string, version: number): ChatNotes => ({ conversationId: 'c', text, version, updatedBy: 'a', updatedAt: version });

function fixture(start = note('start', 1)) {
  let stored = start;
  const calls: NotesCalls = {
    get: async () => stored,
    save: async (text) => (stored = note(text, stored.version + 1)),
    errorText: (error) => (error as Error).message,
  };
  const sync = new NotesSync(calls, 60_000);
  return { sync, calls, stored: () => stored, state: () => sync.state.peek() };
}

test('a read that returns after a local edit and save does not put the old text back', async () => {
  const f = fixture();
  await f.sync.load();
  const old = f.stored(), gate = Promise.withResolvers<ChatNotes>();
  f.calls.get = () => gate.promise;
  const pending = f.sync.load();
  f.sync.edit('approved');
  await f.sync.flush();
  gate.resolve(old);
  await pending;
  assert.equal(f.state().text, 'approved');
  f.sync.edit(f.state().text + '!');
  await f.sync.flush();
  assert.equal(f.stored().text, 'approved!');
});

test('a fresh read after a save still loads, also when the document changed without a higher version', async () => {
  const f = fixture();
  await f.sync.load();
  f.sync.edit('mine');
  await f.sync.flush();
  f.calls.get = async () => note('replaced', f.stored().version); // same version, other text
  await f.sync.load();
  assert.equal(f.state().text, 'replaced');
});

test('a failure of a read that a newer read overtook is ignored', async () => {
  const f = fixture();
  const gate = Promise.withResolvers<ChatNotes>();
  f.calls.get = () => gate.promise;
  const pending = f.sync.load();
  f.calls.get = async () => note('online', 2);
  await f.sync.load();
  gate.reject(new Error('offline'));
  await pending;
  assert.equal(f.state().loaded, true);
  assert.equal(f.state().text, 'online');
  assert.equal(f.state().error, undefined);
});

test('a failure of the newest read is shown and the next good read clears it', async () => {
  const f = fixture();
  f.calls.get = async () => { throw new Error('offline'); };
  await f.sync.load();
  assert.equal(f.state().error, 'offline');
  f.calls.get = async () => note('back', 2);
  await f.sync.load();
  assert.equal(f.state().error, undefined);
  assert.equal(f.state().text, 'back');
});

test('a finished read does not clear a save error', async () => {
  const f = fixture();
  await f.sync.load();
  f.calls.save = async () => { throw new Error('Notes are too long.'); };
  f.sync.edit('x');
  await f.sync.flush();
  assert.equal(f.state().error, 'Notes are too long.');
  await f.sync.load(); // dirty text waits: the read changes nothing
  assert.equal(f.state().error, 'Notes are too long.');
  assert.equal(f.state().text, 'x');
});
