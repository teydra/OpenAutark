// Round 59 D + H: the notes store checks the COMPLETE assembled document against the shared bound (an agent's append
// can no longer make a document the editor then refuses to save), and an append keeps the Markdown it was given –
// only blank lines before and whitespace after the addition go.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bus } from '../../../src/runtime/bus.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { appendNotes, getNotes, saveNotes } from '../../../src/runtime/notes/store.ts';
import { notesTools } from '../../../src/runtime/tools/builtin/notes.ts';
import { NOTES_MAX_CHARS } from '../../../src/shared/model/notes.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

function world() {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock();
  const bus = new Bus();
  const now = clock.now();
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('ch_1', 'One', 'human', ?, ?)`, [now, now]);
  const chats = { get: (id: string) => (id === 'ch_1' ? { id } : undefined), members: () => [{ memberId: 'ag_a' }] };
  const updates: Array<{ version: number }> = [];
  bus.on('notes.updated', (event) => updates.push(event));
  const services = { db, clock, bus, chats } as unknown as RuntimeServices;
  return { db, services, updates };
}

const write = notesTools.find((tool) => tool.name === 'chat.notes.write')!;
const agent = (services: RuntimeServices) => ({ services, conversationId: 'ch_1', agent: { id: 'ag_a' } }) as never;

test('D: an append whose assembled document exceeds the bound is refused, nothing changes', async () => {
  const w = world();
  saveNotes(w.services, 'ch_1', 'x'.repeat(NOTES_MAX_CHARS - 1), 'human');
  await assert.rejects(async () => write.run({ text: 'OK', append: true }, agent(w.services)), /at most 30000|too long/i);
  const after = getNotes(w.services, 'ch_1');
  assert.equal(after.text.length, NOTES_MAX_CHARS - 1);
  assert.equal(after.version, 1);
  assert.equal(w.updates.length, 1);
  assert.throws(() => saveNotes(w.services, 'ch_1', 'x'.repeat(NOTES_MAX_CHARS + 1), 'ag_a'), /at most 30000|too long/i);
  assert.equal(getNotes(w.services, 'ch_1').version, 1);
});

test('D: an exact fit is saved, one more character is not; an oversized document can still be read and shortened', () => {
  const w = world();
  const empty = appendNotes(w.services, 'ch_1', 'x'.repeat(NOTES_MAX_CHARS - 1), 'ag_a'); // text + final newline = exactly the bound
  assert.equal(empty.text.length, NOTES_MAX_CHARS);
  assert.throws(() => appendNotes(w.services, 'ch_1', 'y', 'ag_a'), /at most 30000|too long/i);
  // a document that is already too long (written by an older version) is still readable and can be shortened
  w.db.run(`UPDATE chat_notes SET text = ? WHERE conversation_id = 'ch_1'`, ['z'.repeat(NOTES_MAX_CHARS + 4)]);
  assert.equal(getNotes(w.services, 'ch_1').text.length, NOTES_MAX_CHARS + 4);
  assert.equal(saveNotes(w.services, 'ch_1', 'z'.repeat(NOTES_MAX_CHARS - 10), 'human').text.length, NOTES_MAX_CHARS - 10);
});

test('H: an append keeps the indentation of its first line, the blank line, the final newline and the original text', async () => {
  const w = world();
  saveNotes(w.services, 'ch_1', '    old()\nstart  \n\n', 'human');
  await write.run({ text: '    first()\n    second()', append: true }, agent(w.services));
  assert.equal(getNotes(w.services, 'ch_1').text, '    old()\nstart\n\n    first()\n    second()\n');
  await write.run({ text: '\n\n  third()  \n\n', append: true }, agent(w.services));
  assert.equal(getNotes(w.services, 'ch_1').text, '    old()\nstart\n\n    first()\n    second()\n\n  third()\n');
});

test('H: a whitespace-only addition is still refused, and an append to an empty note starts with its indentation', async () => {
  const w = world();
  const refused = await write.run({ text: '   \n ', append: true }, agent(w.services));
  assert.equal((refused as { isError?: boolean }).isError, true);
  assert.equal(getNotes(w.services, 'ch_1').version, 0);
  await write.run({ text: '    code()', append: true }, agent(w.services));
  assert.equal(getNotes(w.services, 'ch_1').text, '    code()\n');
});
