// The files a question to a model brings along (media/question-files.ts): documents as cut text, pictures as pictures or,
// for a model without eyes, by name, all within QUESTION_FILES; what stays out is said, and stored secrets are masked.
// Owns: nothing in production.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { truncateSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { QUESTION_FILES, questionFiles, type QuestionFileServices } from '../../../src/runtime/media/question-files.ts';
import { encodePng } from '../../../src/runtime/computer/png.ts';
import { tempDir } from '../store/helpers.ts';

const TEMP = tempDir('wf-question-files-');
after(() => TEMP.cleanup());
const picture = path.join(TEMP.dir, 'shot.png');
writeFileSync(picture, encodePng({ width: 4, height: 4, channels: 4, pixels: new Uint8Array(4 * 4 * 4).fill(200) }));

type Stored = { name: string; mime: string; text?: string; path?: string };
function services(files: Record<string, Stored>): QuestionFileServices {
  return {
    files: {
      get: (id: string) => files[id] && { id, ...files[id] },
      local: async (id: string) => { if (!files[id].path) throw new Error('gone'); return files[id].path!; },
      text: async (id: string, max: number) => files[id].text?.slice(0, max),
    },
    paths: {}, host: {}, log: { info() {}, warn() {}, error() {}, debug() {} },
    secrets: { redact: (text: string) => text.replaceAll('hunter2-secret', '[secret]') },
  } as unknown as QuestionFileServices;
}
const texts = (parts: Awaited<ReturnType<typeof questionFiles>>) => parts.flatMap((part) => (part.type === 'text' ? [part.text] : []));
const images = (parts: Awaited<ReturnType<typeof questionFiles>>) => parts.filter((part) => part.type === 'image');

test('documents come first as their cut text, then the pictures; other files are named, secrets are masked', async () => {
  const s = services({
    pic: { name: 'shot.png', mime: 'image/png', path: picture },
    doc: { name: 'plan.pdf', mime: 'application/pdf', text: `Key hunter2-secret. ${'x'.repeat(QUESTION_FILES.documentChars)}` },
    clip: { name: 'call.mp4', mime: 'video/mp4' },
    lost: { name: 'lost.png', mime: 'image/png' },
  });
  const parts = await questionFiles(s, ['pic', 'doc', 'clip', 'lost', 'unknown'], 20_000);
  assert.deepEqual(parts.map((part) => part.type), ['text', 'text', 'text', 'image']);
  const [doc, clip, lost] = texts(parts);
  assert.ok(doc.startsWith('Document "plan.pdf":\nKey [secret].') && doc.endsWith('(cut here)'));
  assert.match(clip, /call\.mp4.*not readable here/);
  assert.match(lost, /lost\.png.*bytes are not here/);
  assert.deepEqual(images(parts), [{ type: 'image', path: picture, mime: 'image/png' }]);
});

test('a model without eyes gets the pictures by name and the documents as before', async () => {
  const s = services({ pic: { name: 'shot.png', mime: 'image/png', path: picture }, doc: { name: 'plan.txt', mime: 'text/plain', text: 'The plan.' } });
  const parts = await questionFiles(s, ['pic', 'doc'], 20_000, false);
  assert.deepEqual(texts(parts), ['(Picture "shot.png" is attached, I cannot see pictures.)', 'Document "plan.txt":\nThe plan.']);
  assert.equal(images(parts).length, 0);
});

test('the amount is bounded: pictures, documents, all their text together and one picture’s size', async () => {
  const many: Record<string, Stored> = {};
  for (let n = 1; n <= 6; n++) {
    many[`p${n}`] = { name: `p${n}.png`, mime: 'image/png', path: picture };
    many[`d${n}`] = { name: `d${n}.txt`, mime: 'text/plain', text: 'z'.repeat(50_000) };
  }
  const parts = await questionFiles(services(many), Object.keys(many), 20_000);
  assert.equal(images(parts).length, QUESTION_FILES.images);
  const documents = texts(parts).filter((text) => text.startsWith('Document '));
  assert.ok(documents.length <= QUESTION_FILES.documents);
  assert.equal(documents.join('').replace(/[^z]/g, '').length, QUESTION_FILES.allDocumentChars);
  assert.equal(texts(parts).filter((text) => /attached too, not shown here/.test(text)).length, 12 - QUESTION_FILES.images - documents.length, 'the rest is named');

  const huge = path.join(TEMP.dir, 'huge.png');
  writeFileSync(huge, encodePng({ width: 4, height: 4, channels: 4, pixels: new Uint8Array(4 * 4 * 4).fill(90) }));
  truncateSync(huge, QUESTION_FILES.imageBytes + 1);
  const big = await questionFiles(services({ big: { name: 'huge.png', mime: 'image/png', path: huge } }), ['big'], 20_000);
  assert.equal(images(big).length, 0, 'never more bytes than the limit');
  assert.equal(texts(big).length, 1, 'and it is said');
});
