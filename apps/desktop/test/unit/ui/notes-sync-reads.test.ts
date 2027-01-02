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
