// AttachmentTexts' document read (research 53, A and H): a file whose bytes arrive later is read
// then, a broken one is not parsed again, and a long Windows text keeps its ending.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renameSync } from 'node:fs';
import { AttachmentTexts } from '../../../src/runtime/context/attachments.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { docx, pptx } from '../files/office-fixture.ts';
import { sttSetup } from '../media/stt-fixture.ts';

async function setup() {
  const t = sttSetup({ stt: 'missing' });
  const attach = async (bytes: Uint8Array, name: string): Promise<Attachment> => {
    const file = await t.put(new Uint8Array(bytes), name);
    await t.media.idle();
    return { fileId: file.id, name: file.name, mime: file.mime, size: file.size };
  };
  return { t, attach, texts: new AttachmentTexts(() => t.services) };
}

const settled = async (texts: AttachmentTexts, file: Attachment) => {
  for (let i = 0; i < 500 && texts.text(file).pending; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  return texts.text(file);
};

test('an attachment whose bytes arrive later is read then – by prepare() and by the background read', async () => {
  const { t, attach, texts } = await setup();
  try {
    const plan = await attach(docx(), 'Plan.docx');
    const deck = await attach(pptx(), 'Launch.pptx');
    const paths = [plan, deck].map((file) => t.services.files.path(file.fileId));
    for (const path of paths) renameSync(path, `${path}.away`);

    await texts.prepare([plan]);
    assert.equal(texts.text(plan).pending, false, 'no background loop while the bytes are missing');
    assert.equal(texts.text(deck).pending, true);
    assert.equal((await settled(texts, deck)).pending, false);

    for (const path of paths) renameSync(`${path}.away`, path);
    await texts.prepare([plan]);
    assert.match(texts.text(plan).text ?? '', /# Quarterly plan/);
    assert.match((await settled(texts, deck)).text ?? '', /^# Slide 1: Launch review/);
  } finally { t.temp.cleanup(); }
});

test('a broken file whose bytes are here is parsed once', async () => {
  const { t, attach, texts } = await setup();
  try {
    const scan = await attach(Buffer.from('%PDF-1.7 broken'), 'scan.pdf');
    const read = t.services.files.text.bind(t.services.files);
    let reads = 0;
    t.services.files.text = (id, max) => { reads++; return read(id, max); };
    await texts.prepare([scan]);
    await texts.prepare([scan]);
    assert.deepEqual(await settled(texts, scan), { text: undefined, pending: false });
    assert.equal(reads, 1);
  } finally { t.temp.cleanup(); }
});

test('a long Windows text keeps its ending, or says that it was cut', async () => {
  const { t, attach, texts } = await setup();
  try {
    const fits = await attach(Buffer.from(`${'Part one\r\n'.repeat(870)}FINAL TERMS`), 'fits.txt');
    const long = await attach(Buffer.from(`${'Part one\r\n'.repeat(1000)}FINAL TERMS`), 'long.txt');
    await texts.prepare([fits, long]);
    assert.ok(texts.text(fits).text?.endsWith('FINAL TERMS'), `${texts.text(fits).text?.length} chars`);
    assert.ok(texts.text(long).text?.endsWith('… (truncated)'), `${texts.text(long).text?.length} chars`);
    assert.deepEqual(new AttachmentTexts(() => t.services).text(fits), texts.text(fits), 'the same from the stored preview');
  } finally { t.temp.cleanup(); }
});
