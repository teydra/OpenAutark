import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NotesSync, type NotesCalls } from '../../../src/ui/workspace/notes-sync.ts';
import { NOTES_MAX_CHARS } from '../../../src/shared/model/notes.ts';

const turn = () => new Promise((resolve) => setImmediate(resolve));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A runtime whose saves wait for `release()` (one gate per save, in order) and refuse over-long text like the handler. */
function runtime() {
  const sent: string[] = [];
  const gates: PromiseWithResolvers<void>[] = [];
  let stored = 'start', version = 1;
  const calls: NotesCalls = {
    get: async () => ({ conversationId: 'ch_1', text: stored, version, updatedBy: 'agent-a', updatedAt: 1 }),
    save: async (text) => {
      const gate = Promise.withResolvers<void>();
      gates.push(gate);
      sent.push(text);
      await gate.promise;
      if (text.length > NOTES_MAX_CHARS) throw new Error('Notes are too long.');
      stored = text; version++;
      return { conversationId: 'ch_1', text, version, updatedBy: 'human', updatedAt: 2 };
    },
    errorText: (error) => (error as Error).message,
  };
  return { calls, sent, stored: () => stored, release: (index = gates.length - 1) => gates[index]!.resolve() };
}

test('B: closing while edits keep arriving behind a write saves the last text, however many writes it takes', async () => {
  const rt = runtime();
  const sync = new NotesSync(rt.calls, 60_000);
  await sync.load();
  sync.edit('1');
  const first = sync.flush();
  for (let next = 2; next <= 4; next++) {
    await turn();
    sync.edit(String(next)); // typed during the write, then the tab closes
    void sync.flush();
    rt.release(next - 2);
  }
  await turn();
  rt.release(); // the last write
  await first;
  await turn();
  assert.equal(rt.stored(), '4');
  assert.deepEqual([sync.state.value.dirty, sync.state.value.saving, sync.state.value.error], [false, false, undefined]);
  assert.equal(rt.sent.at(-1), '4');
  assert.equal(new Set(rt.sent).size, rt.sent.length, 'no text is sent twice');
});

test('C: a corrected text flushed behind a failing write is submitted once and saves', async () => {
  const rt = runtime();
  const sync = new NotesSync(rt.calls, 60_000);
  await sync.load();
  sync.edit('x'.repeat(NOTES_MAX_CHARS + 1));
  const first = sync.flush();
  await turn();
  sync.edit('corrected');
  const close = sync.flush();
  rt.release(0); // the long one fails
  await turn();
  rt.release();
  await Promise.all([first, close]);
  assert.deepEqual(rt.sent.map((text) => text.length), [NOTES_MAX_CHARS + 1, 'corrected'.length]);
  assert.equal(rt.stored(), 'corrected');
  assert.deepEqual([sync.state.value.dirty, sync.state.value.saving, sync.state.value.error], [false, false, undefined]);
});

test('C: unchanged text that fails stays dirty with its error and is not tried again', async () => {
  const rt = runtime();
  const sync = new NotesSync(rt.calls, 60_000);
  await sync.load();
  sync.edit('x'.repeat(NOTES_MAX_CHARS + 1));
  const first = sync.flush();
  await turn();
  const second = sync.flush();
  rt.release(0);
  await Promise.all([first, second]);
  await turn();
  assert.equal(rt.sent.length, 1);
  assert.deepEqual([sync.state.value.dirty, sync.state.value.saving, sync.state.value.error], [true, false, 'Notes are too long.']);
  assert.equal(rt.stored(), 'start');
});
