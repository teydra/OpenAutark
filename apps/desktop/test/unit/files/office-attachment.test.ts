// An attached Office document is readable text for agents (files/store.ts text() → office.ts):
// the mime comes from the ZIP magic refined by the extension, the text is extracted once and cached.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { nullLogger } from '../fakes.ts';
import { clock, memoryDb, tempDir } from '../store/helpers.ts';
import { docx, pptx, xlsx, zip } from './office-fixture.ts';
import { sttSetup } from '../media/stt-fixture.ts';

test('an attached .pptx is read as text and cached; a plain zip stays without text', async () => {
  const temp = tempDir();
  try {
    const store = new Blobs({ db: memoryDb(), blobs: path.join(temp.dir, 'blobs'), clock: clock(), log: nullLogger });
    const deck = await store.put(pptx(), 'Launch.pptx');
    assert.equal(deck.mime, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    const text = await store.text(deck.id);
    assert.match(text ?? '', /^# Slide 1: Launch review/);
    assert.equal(await store.text(deck.id), text, 'cached');
    const archive = await store.put(zip([{ name: 'notes.txt', data: 'plain' }]), 'bundle.zip'); // other bytes (same bytes dedupe to one file)
    assert.equal(archive.mime, 'application/zip');
    assert.equal(await store.text(archive.id), undefined);
  } finally {
    temp.cleanup();
  }
});

test('bytes first stored as .zip become readable under their Office name; nothing else about a stored file changes', async () => {
  const temp = tempDir();
  try {
    const time = clock();
    const store = new Blobs({ db: memoryDb(), blobs: path.join(temp.dir, 'blobs'), clock: time, log: nullLogger });
    const first = await store.put(xlsx(), 'download.zip');
    time.advance(60_000);
    const again = await store.put(xlsx(), 'sales.xlsx');
    assert.deepEqual(again, { ...first, name: 'sales.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    assert.match((await store.text(again.id)) ?? '', /^# Revenue/);
    const later = await store.put(xlsx(), 'download.zip');
    assert.deepEqual([later.name, later.mime], [again.name, again.mime], 'another .zip upload does not take it back');
    assert.equal((await store.put(xlsx(), 'copy.docx')).name, 'sales.xlsx', 'a duplicate of a typed file keeps its row');
    const archive = zip([{ name: 'a.txt', data: 'a' }]);
    await store.put(archive, 'a.zip');
    assert.equal((await store.put(archive, 'b.zip')).name, 'a.zip', 'a duplicate archive keeps its row');
  } finally {
    temp.cleanup();
  }
});

test("a chat turn's input carries the text of an attached .docx (extracted ahead of the turn, like a PDF)", async () => {
  const t = sttSetup({ stt: 'missing' });
  try {
    const file = await t.put(new Uint8Array(docx()), 'Plan.docx');
    assert.equal(file.mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const attachment = { fileId: file.id, name: file.name, mime: file.mime, size: file.size };
    t.h.chats.send({ conversationId: t.chat.id, body: 'summarise the plan', authorId: 'human', attachments: [attachment] });
    await t.context.prepare({ agentId: 'ag_ada', conversationId: t.chat.id, sinceSeq: 0 });
    const text = t.context.delta({ agent: t.h.org.require('ag_ada'), conversationId: t.chat.id, sinceSeq: 0 }).text;
    assert.match(text, /\[Attached file: Plan\.docx\]/);
    assert.match(text, /# Quarterly plan/, text);
    assert.match(text, /\| Mara \| 2026-11-01 \|/);
  } finally { t.temp.cleanup(); }
});

test('a temporary put leaves a stored row untouched; a normal put of the same id still registers (refines the name) and takes the file over', async () => {
  const temp = tempDir();
  try {
    const store = new Blobs({ db: memoryDb(), blobs: path.join(temp.dir, 'blobs'), clock: clock(), log: nullLogger });
    const first = await store.put(xlsx(), 'download.zip');
    const held = await store.putTemporary(xlsx(), 'sales.xlsx', 'application/zip', 60_000);
    assert.deepEqual(held.ref, first, 'a temporary put of a stored file changes nothing');
    held.release();
    const normal = await store.put(xlsx(), 'sales.xlsx');
    assert.equal(normal.name, 'sales.xlsx', 'a normal put of an existing id still goes through the insert');
    assert.equal(normal.mime, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(store.get(first.id)?.name, 'sales.xlsx');
  } finally {
    temp.cleanup();
  }
});
