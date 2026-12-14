// Receiving: only where the service account is stored; each new report becomes one team task and leaves Firebase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { receiveFeedback, SERVICE_ACCOUNT_ID } from '../../../src/runtime/feedback/receive.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { harness } from '../chat/harness.ts';

test('a report becomes one task with its screenshot, once, and is deleted in Firebase', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-feedback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'feedback'), { recursive: true });
  writeFileSync(path.join(root, 'feedback', 'receiver.json'), JSON.stringify({ project: 'autark-test', apiKey: 'AIza-test' }));
  const h = harness();
  const vault = new SecretVault({ db: h.db, clock: h.clock, host: { encrypt: async (plain) => new TextEncoder().encode(plain), decrypt: async (cipher) => new TextDecoder().decode(cipher) } });
  const s = h.services;
  Object.assign(s, { secrets: vault, paths: { resources: root, data: root, temp: root }, host: { app: { packaged: true } } });
  Object.assign(s, { files: new Blobs({ db: h.db, blobs: path.join(root, 'blobs'), clock: h.clock, log: s.log }) });

  const deleted: string[] = [];
  let keepDocument = false;
  const doc = { name: 'projects/autark-test/databases/(default)/documents/feedback/r-1', fields: {
    text: { stringValue: 'Phone link breaks\nafter a day' }, at: { integerValue: '1700000000000' }, device: { stringValue: 'Android app' },
    image: { stringValue: `data:image/png;base64,${Buffer.from('png').toString('base64')}` },
  } };
  const run = (async (url: string, init: { method: string }) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
    if (init.method === 'DELETE') { deleted.push(url); return new Response('{}'); }
    return new Response(JSON.stringify({ documents: keepDocument || !deleted.length ? [doc] : [] }));
  }) as unknown as typeof fetch;

  assert.equal(await receiveFeedback(s, run), 0, 'no service account: this company does not receive');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  await vault.save({ id: SERVICE_ACCOUNT_ID, label: 'Feedback service account', kind: 'token', value: JSON.stringify({ client_email: 'a@b.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) });

  assert.equal(await receiveFeedback(s, run), 1);
  keepDocument = true; // a delete that did not take: the same report again is the same task
  await receiveFeedback(s, run);
  const tasks = h.tasks.list();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.title, 'Feedback: Phone link breaks');
  assert.match(tasks[0]!.notes ?? '', /after a day[\s\S]*Android app/);
  assert.equal(deleted.length, 2);
});
