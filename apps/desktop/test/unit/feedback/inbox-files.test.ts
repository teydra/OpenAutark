// R42 (the feedback form takes any file, not only photos), the sealed letter and the team side: a letter carries `files`
// (name, type, base64) bounded by FEEDBACK_FILES_MAX and FEEDBACK_FILE_BYTES_MAX on both sides; the sender's names are
// redacted and cut to a file name, a type that is not a plain type/subtype becomes application/octet-stream; the inbox stores
// each file as <id>.f<n>.bin beside the report, lists it by name and size, hands it back with feedback.inboxFile and deletes it
// with its report. Files take their bytes off the image budget.
// Owns: these assertions. Never: contacts Google.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { FeedbackService } from '../../../src/runtime/feedback/service.ts';
import { RECEIVER_KEY_ID, SERVICE_ACCOUNT_ID, SETUP_KEY } from '../../../src/runtime/feedback/inbox.ts';
import { itemOf } from '../../../src/runtime/feedback/letter.ts';
import { generateReceiverKeys, sealReport } from '../../../src/runtime/feedback/seal.ts';
import { register as registerInbox } from '../../../src/runtime/rpc/handlers/feedback-inbox.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { letterJson, REPORT_TOO_LARGE } from '../../../src/shared/feedback/payload.ts';
import {
  FEEDBACK_FILE_BYTES_MAX, FEEDBACK_FILES_MAX, FEEDBACK_IMAGE_BUDGET, INBOX_DIR, feedbackFileMime, feedbackFileName, imageBudget, inboxFileName,
} from '../../../src/shared/model/feedback-delivery.ts';
import { API_KEY, PROJECT, fakeMailbox, feedbackEnv, serviceAccount, type Env } from './fakes.ts';

const envs: Env[] = [];
after(() => { for (const env of envs) env.cleanup(); });
const ID = '44444444-4444-4444-8444-444444444444';
const b64 = (text: string) => Buffer.from(text).toString('base64');
const base = { id: ID, createdAt: 1, text: 'Log attached', appVersion: '0.3.34', os: 'win32' };

test('file names and types: a plain file name (no path, no control characters, at most 120), a plain type or octet-stream', () => {
  assert.equal(feedbackFileName('C:\\Users\\someone\\logs\\app.log'), 'app.log');
  assert.equal(feedbackFileName('../../etc/passwd'), 'passwd');
  assert.equal(feedbackFileName('a\u0000b\nc.txt'), 'abc.txt');
  assert.equal(feedbackFileName(''), 'file');
  assert.equal(feedbackFileName('/'), 'file');
  assert.equal(feedbackFileName(`${'x'.repeat(200)}.zip`).length, 120);
  assert.equal(feedbackFileMime('application/pdf'), 'application/pdf');
  assert.equal(feedbackFileMime('text/plain; charset=utf-8'), 'application/octet-stream');
  assert.equal(feedbackFileMime('text/html<script>'), 'application/octet-stream');
  assert.equal(feedbackFileMime(''), 'application/octet-stream');
  assert.equal(inboxFileName(ID, 0), `${ID}.f1.bin`);
});

test('the image budget gives way to the files (never below what is left of the whole)', () => {
  assert.equal(imageBudget(2), Math.floor(FEEDBACK_IMAGE_BUDGET / 2));
  assert.equal(imageBudget(2, 100_000), Math.floor((FEEDBACK_IMAGE_BUDGET - 100_000) / 2));
  assert.equal(imageBudget(1, 10 * FEEDBACK_FILE_BYTES_MAX), FEEDBACK_IMAGE_BUDGET - FEEDBACK_FILE_BYTES_MAX, 'files count only up to their limit');
});

test('letterJson: files go redacted by name, bounded in number, their bytes as they are; a whole letter past the mailbox is refused', () => {
  const files = Array.from({ length: FEEDBACK_FILES_MAX + 2 }, (_, index) => ({ name: `C:/secret-folder/log-${index}.txt`, mime: 'text/plain', base64: b64(`line ${index}`) }));
  const letter = JSON.parse(letterJson({ ...base, files }, (value) => value.replace('secret-folder', '[x]')));
  assert.equal(letter.files.length, FEEDBACK_FILES_MAX);
  assert.deepEqual(letter.files[0], { name: 'log-0.txt', mime: 'text/plain', base64: b64('line 0') });
  assert.equal(JSON.parse(letterJson(base, String)).files, undefined, 'no files: no key');
  assert.throws(() => letterJson({ ...base, files: [{ name: 'big.bin', mime: 'application/octet-stream', base64: 'A'.repeat(1_000_000) }] }, String), new RegExp(REPORT_TOO_LARGE));
});

test('itemOf: at most FEEDBACK_FILES_MAX files, together at most FEEDBACK_FILE_BYTES_MAX – what does not fit is dropped, never the report', () => {
  const one = (name: string, bytes: number, mime = 'application/zip') => ({ name, mime, base64: Buffer.alloc(bytes, 1).toString('base64') });
  const opened = itemOf(ID, { v: 1, ...base, files: [one('a.zip', 10), { name: 'empty' }, one('../b.log', 20, 'evil type'), one('big.bin', FEEDBACK_FILE_BYTES_MAX), one('d.txt', 5)] }, 9)!;
  assert.deepEqual(opened.item.files, [{ name: 'a.zip', mime: 'application/zip', size: 10 }, { name: 'b.log', mime: 'application/octet-stream', size: 20 }]);
  assert.deepEqual(opened.files.map((bytes) => bytes.length), [10, 20]);
  assert.equal(opened.item.text, 'Log attached');
  const many = itemOf(ID, { v: 1, ...base, files: Array.from({ length: 9 }, (_, index) => one(`${index}.txt`, 3)) }, 9)!;
  assert.equal(many.item.files?.length, FEEDBACK_FILES_MAX);
  assert.equal(itemOf(ID, { v: 1, ...base, files: 'nope' }, 9)!.item.files, undefined);
});

test('fetch stores each file beside its report; feedback.inboxFile hands it back by index; deleting the report deletes its files', async () => {
  const env = feedbackEnv();
  envs.push(env);
  const keys = generateReceiverKeys();
  const account = serviceAccount();
  const box = fakeMailbox({ accountKey: account.publicKey });
  await env.vault.save({ id: RECEIVER_KEY_ID, label: 'Feedback team key', kind: 'token', value: keys.privateKey });
  await env.vault.save({ id: SERVICE_ACCOUNT_ID, label: 'Feedback mailbox service account', kind: 'token', value: account.text });
  new KvRepo(env.s.db).set(SETUP_KEY.ns, SETUP_KEY.key, { project: PROJECT, publicKey: keys.publicKey, apiKey: API_KEY }, 1);
  const letter = { v: 1, ...base, files: [{ name: 'app.log', mime: 'text/plain', base64: b64('boom at 12:00') }, { name: 'trace.zip', mime: 'application/zip', base64: b64('PK..') }] };
  box.docs.set(ID, sealReport(keys.publicKey, Buffer.from(JSON.stringify(letter))));
  const feedback = new FeedbackService({ services: () => env.s, receiver: null, fetch: box.fetch });
  assert.equal((await feedback.inbox.fetch()).added, 1);
  const dir = path.join(env.data, INBOX_DIR);
  assert.deepEqual(readdirSync(dir).sort(), [`${ID}.f1.bin`, `${ID}.f2.bin`, `${ID}.json`]);
  assert.deepEqual(feedback.inbox.list()[0]!.files, [{ name: 'app.log', mime: 'text/plain', size: 13 }, { name: 'trace.zip', mime: 'application/zip', size: 4 }]);
  assert.deepEqual(feedback.inbox.file(ID, 0), { name: 'app.log', mime: 'text/plain', dataBase64: b64('boom at 12:00') });
  assert.throws(() => feedback.inbox.file(ID, 2), /no such file/);

  const table = new HandlerTable();
  registerInbox(table);
  const ctx = { scope: { kind: 'owner' }, extras: { feedback: { inbox: feedback.inbox } } } as unknown as HandlerContext;
  assert.deepEqual(await table.get('feedback.inboxFile')!.handler({ id: ID, index: 1 } as never, ctx), { name: 'trace.zip', mime: 'application/zip', dataBase64: b64('PK..') });
  for (const index of [-1, FEEDBACK_FILES_MAX, 0.5]) {
    await assert.rejects(Promise.resolve().then(() => table.get('feedback.inboxFile')!.handler({ id: ID, index } as never, ctx)), /parameter "index"/);
  }
  await assert.rejects(Promise.resolve().then(() => table.get('feedback.inboxFile')!.handler({ id: '../x', index: 0 } as never, ctx)), /report id/);

  await feedback.inbox.remove(ID);
  assert.equal(existsSync(path.join(dir, `${ID}.f1.bin`)), false);
  assert.equal(existsSync(path.join(dir, `${ID}.f2.bin`)), false);
});
