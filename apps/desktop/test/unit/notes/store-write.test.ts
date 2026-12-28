// The notes store write never lies (round 59 G + I): the version comes from the stored row in the same statement
// (a failed best-effort lookup cannot turn revision 3 into 1), and text with a lone surrogate is refused before any
// write – no row change, no version, no event – for the owner's save and an agent's write alike.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bus } from '../../../src/runtime/bus.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { appendNotes, getNotes, saveNotes } from '../../../src/runtime/notes/store.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/notes.ts';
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
  const chats = { get: (id: string) => (id === 'ch_1' ? { id, settings: {} } : undefined), members: () => [{ memberId: 'ag_a' }] };
  const updates: Array<{ version: number }> = [];
  bus.on('notes.updated', (event) => updates.push(event));
  const services = { db, clock, bus, chats } as unknown as RuntimeServices;
  return { db, services, updates };
}

const BOX = String.fromCodePoint(0x1f4e6);

test('G: one failed version lookup does not turn the third revision into revision 1', () => {
  const w = world();
  saveNotes(w.services, 'ch_1', 'first', 'human');
  saveNotes(w.services, 'ch_1', 'second', 'human');
  const get = w.db.get.bind(w.db);
  let fault = true;
  w.db.get = ((sql: string, ...args: unknown[]) => {
    if (fault && sql.startsWith('SELECT version FROM chat_notes')) { fault = false; throw new Error('one failed read'); }
    return (get as (...a: unknown[]) => unknown)(sql, ...args);
  }) as typeof w.db.get;
  assert.equal(saveNotes(w.services, 'ch_1', 'third', 'human').version, 3);
  assert.equal(getNotes(w.services, 'ch_1').version, 3);
  assert.deepEqual(w.updates.map((u) => u.version), [1, 2, 3]);
  assert.equal(appendNotes(w.services, 'ch_1', 'more', 'ag_a').version, 4);
});

test('G: a truly new note starts at 1', () => {
  const w = world();
  assert.equal(saveNotes(w.services, 'ch_1', 'x', 'human').version, 1);
});

test('I: a lone surrogate is refused by the owner save, unchanged row, no event; valid emoji stay intact', async () => {
  const w = world();
  const table = new HandlerTable();
  register(table);
  const save = async (text: string) => (await table.get('notes.save')!.handler({ conversationId: 'ch_1', text }, { services: w.services, scope: { kind: 'owner' }, extras: {} } as unknown as HandlerContext)) as { text: string; version: number };
  await save('start');
  await assert.rejects(save('Box ' + BOX.slice(0, 1)), /well-formed/i);
  await assert.rejects(save(BOX.slice(1) + ' tail'), /well-formed/i);
  assert.deepEqual(getNotes(w.services, 'ch_1').text, 'start');
  assert.equal(getNotes(w.services, 'ch_1').version, 1);
  assert.equal(w.updates.length, 1);
  const ok = await save('Box ' + BOX);
  assert.equal(ok.text, 'Box ' + BOX);
  assert.equal(getNotes(w.services, 'ch_1').text, 'Box ' + BOX);
  const edge = 'x'.repeat(NOTES_MAX_CHARS - 2) + BOX;
  assert.equal((await save(edge)).text, edge);
  assert.equal(getNotes(w.services, 'ch_1').text, edge);
});

test('I: the same rule holds for an agent write and append', async () => {
  const w = world();
  const write = notesTools.find((tool) => tool.name === 'chat.notes.write')!;
  const ctx = { services: w.services, conversationId: 'ch_1', agent: { id: 'ag_a' } } as never;
  await write.run({ text: 'start' }, ctx);
  await assert.rejects(async () => write.run({ text: 'Box ' + BOX.slice(0, 1) }, ctx), /well-formed|incomplete/i);
  await assert.rejects(async () => write.run({ text: 'Box ' + BOX.slice(0, 1), append: true }, ctx), /well-formed|incomplete/i);
  assert.equal(getNotes(w.services, 'ch_1').text, 'start');
  assert.equal(getNotes(w.services, 'ch_1').version, 1);
  assert.equal(w.updates.length, 1);
  await write.run({ text: 'Box ' + BOX, append: true }, ctx);
  assert.equal(getNotes(w.services, 'ch_1').text, 'start\n\nBox ' + BOX + '\n');
});
