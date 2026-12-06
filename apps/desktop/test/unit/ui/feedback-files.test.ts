// R42 (the feedback form takes any file, not only photos), the page side: the + picks any file; a raster image becomes a
// photo to paint on, anything else (a log, a PDF, an SVG, an image the page cannot open) a file of the draft, sent as it is.
// At most FEEDBACK_FILES_MAX files of FEEDBACK_FILE_BYTES_MAX together: a file past the limit is never read and the form
// says its size and the limit; what fit stays. Files go through the outbox entry into the letter, survive a reload and a
// refused send, and take their bytes off the images' budget.
// Owns: these assertions. Never: a real picker, canvas or mailbox.

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { attachPicked, base64Of, isPhotoFile } from '../../../src/ui/feedback/attach.ts';
import { letterOf } from '../../../src/ui/feedback/direct.ts';
import {
  addFile, EMPTY_DRAFT, feedbackDraft, fileBytes, fileProblem, fileRoom, FILES_LIMIT_TEXT, isEmptyDraft, removeFile, sizeText,
} from '../../../src/ui/feedback/draft.ts';
import type { DraftFile } from '../../../src/ui/feedback/draft.ts';
import { draftOf, keptFiles } from '../../../src/ui/feedback/outbox.ts';
import type { OutboxEntry } from '../../../src/ui/feedback/outbox.ts';
import { imagesOf } from '../../../src/ui/feedback/report.ts';
import { FEEDBACK_FILE_BYTES_MAX, FEEDBACK_FILES_MAX, FEEDBACK_IMAGES_MAX, imageBudget } from '../../../src/shared/model/feedback-delivery.ts';

beforeEach(() => { feedbackDraft.value = EMPTY_DRAFT; });

/** A picked file as the page sees it (only what attach.ts reads). */
const picked = (name: string, type: string, size: number) => ({ name, type, size }) as unknown as File;
const fakeDeps = (failImages = false) => ({
  image: async (file: File) => { if (failImages) throw new Error('cannot decode'); return `data:image/png;base64,${file.name}`; },
  read: async (file: File): Promise<Omit<DraftFile, 'id'>> => ({ name: file.name, mime: file.type, size: file.size, base64: 'QUJD' }),
});

test('which picks are photos: raster images by type (or by name without one); SVG and everything else are files', () => {
  assert.equal(isPhotoFile({ name: 'a.png', type: 'image/png' }), true);
  assert.equal(isPhotoFile({ name: 'a.HEIC', type: '' }), true);
  assert.equal(isPhotoFile({ name: 'logo.svg', type: 'image/svg+xml' }), false);
  assert.equal(isPhotoFile({ name: 'app.log', type: 'text/plain' }), false);
  assert.equal(isPhotoFile({ name: 'report', type: '' }), false);
});

test('sizes and the limit as the form says them', () => {
  assert.equal(sizeText(512), '512 B');
  assert.equal(sizeText(12_400), '12 KB');
  assert.equal(sizeText(2_140_000), '2.1 MB');
  assert.match(FILES_LIMIT_TEXT, /400 KB together, at most 4/);
  assert.equal(base64Of(new TextEncoder().encode('hello')), 'aGVsbG8=');
  assert.equal(base64Of(new Uint8Array(100_000)).length, Math.ceil(100_000 / 3) * 4, 'a long file is read in chunks');
});

test('fileProblem: no room, empty, or past the bytes left – with the name, the size and the limit', () => {
  assert.equal(fileProblem({ name: 'a.log', size: 10 }, EMPTY_DRAFT), null);
  assert.equal(fileProblem({ name: 'empty.txt', size: 0 }, EMPTY_DRAFT), '“empty.txt” is empty.');
  assert.equal(fileProblem({ name: 'big.zip', size: 2_100_000 }, EMPTY_DRAFT), `“big.zip” is 2.1 MB – too large. ${FILES_LIMIT_TEXT}`);
  const half = { ...EMPTY_DRAFT, files: [{ id: 'f', name: 'x', mime: 'text/plain', size: 300_000, base64: '' }] };
  assert.match(fileProblem({ name: 'b.log', size: 150_000 }, half)!, /“b\.log” is 150 KB – too large/);
  const full = { ...EMPTY_DRAFT, files: Array.from({ length: FEEDBACK_FILES_MAX }, (_, i) => ({ id: `${i}`, name: 'x', mime: 'x/y', size: 1, base64: 'QQ==' })) };
  assert.equal(fileRoom(full), 0);
  assert.equal(fileProblem({ name: 'c', size: 1 }, full), `A report carries at most ${FEEDBACK_FILES_MAX} files.`);
});

test('addFile / removeFile keep the draft true; a draft with only a file is not empty', () => {
  assert.equal(addFile({ name: 'a.log', mime: 'text/plain', size: 3, base64: 'QUJD' }), true);
  assert.equal(addFile({ name: 'huge', mime: 'x/y', size: FEEDBACK_FILE_BYTES_MAX, base64: '' }), false, 'past the bytes left: not added');
  const [file] = feedbackDraft.value.files;
  assert.equal(file!.name, 'a.log');
  assert.equal(fileBytes(feedbackDraft.value), 3);
  assert.equal(isEmptyDraft(feedbackDraft.value), false);
  removeFile(file!.id);
  assert.deepEqual(feedbackDraft.value.files, []);
  assert.equal(isEmptyDraft(feedbackDraft.value), true);
});

test('attachPicked: images become photos, other files files; a file past the limit is never read and the first reason comes back', async () => {
  const read: string[] = [];
  const deps = fakeDeps();
  const problem = await attachPicked([
    picked('shot.png', 'image/png', 50_000), picked('app.log', 'text/plain', 1200), picked('dump.zip', 'application/zip', 3_000_000), picked('logo.svg', 'image/svg+xml', 800),
  ], { ...deps, read: async (file) => { read.push(file.name); return deps.read(file); } });
  assert.deepEqual(feedbackDraft.value.photos.map((photo) => photo.src), ['data:image/png;base64,shot.png']);
  assert.deepEqual(feedbackDraft.value.files.map((file) => file.name), ['app.log', 'logo.svg']);
  assert.deepEqual(read, ['app.log', 'logo.svg'], 'the 3 MB file was never read');
  assert.equal(problem, `“dump.zip” is 3.0 MB – too large. ${FILES_LIMIT_TEXT}`);
});

test('attachPicked: an image the page cannot open goes as a file; photos past their room are said, files still join', async () => {
  assert.equal(await attachPicked([picked('photo.heic', 'image/heic', 900)], fakeDeps(true)), null);
  assert.deepEqual(feedbackDraft.value.files.map((file) => file.name), ['photo.heic']);
  feedbackDraft.value = { ...EMPTY_DRAFT, photos: Array.from({ length: FEEDBACK_IMAGES_MAX }, (_, i) => ({ id: `p${i}`, src: 'data:', marks: [] })) };
  const problem = await attachPicked([picked('one-more.jpg', 'image/jpeg', 10), picked('notes.txt', 'text/plain', 10)], fakeDeps());
  assert.equal(problem, `A report carries at most ${FEEDBACK_IMAGES_MAX} images.`);
  assert.deepEqual(feedbackDraft.value.files.map((file) => file.name), ['notes.txt']);
});

test('the images\' budget shrinks by the files\' bytes', async () => {
  const budgets: number[] = [];
  const flat = async (src: string, _marks: unknown, budget: number) => { budgets.push(budget); return src; };
  await imagesOf({ ...EMPTY_DRAFT, photos: [{ id: 'p', src: 'data:image/png;base64,QQ==', marks: [] }], files: [{ id: 'f', name: 'a', mime: 'x/y', size: 200_000, base64: '' }] }, flat as never);
  assert.deepEqual(budgets, [imageBudget(1, 200_000)]);
});

test('files ride the entry into the letter, come back with a refused report and survive a reload', () => {
  const entry: OutboxEntry = {
    clientId: 'fc-1', at: 1, text: 'See the log', where: {}, client: 'Windows · app',
    files: [{ name: 'app.log', mime: 'text/plain', base64: 'QUJD' }],
  };
  const letter = JSON.parse(new TextDecoder().decode(letterOf(entry, '0.3.34')));
  assert.deepEqual(letter.files, [{ name: 'app.log', mime: 'text/plain', base64: 'QUJD' }]);
  assert.equal(JSON.parse(new TextDecoder().decode(letterOf({ ...entry, files: undefined }, '0.3.34'))).files, undefined);
  const back = draftOf(entry);
  assert.deepEqual(back.files.map(({ name, size }) => ({ name, size })), [{ name: 'app.log', size: 3 }]);
  assert.deepEqual(keptFiles([{ id: 'a', name: 'n', mime: 'x/y', base64: 'QUI=', size: 999 }, { id: 'b', name: 'n' }, null, 'x']), [{ id: 'a', name: 'n', mime: 'x/y', base64: 'QUI=', size: 2 }],
    'only whole files; the size counted again from the bytes');
  assert.deepEqual(keptFiles(undefined), []);
});
