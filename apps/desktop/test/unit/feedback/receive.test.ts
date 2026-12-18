// Receiving: only where the service account is stored; each new report becomes one team task and leaves Firebase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { receiveFeedback, SERVICE_ACCOUNT_IDS } from '../../../src/runtime/feedback/receive.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { harness } from '../chat/harness.ts';

type Ctx = { after: (fn: () => void) => void };

/** A company with a receiver and a vault; save(id) stores a working service account key under that id. */
function company(t: Ctx, feedback: { receive?: boolean } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-feedback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'feedback'), { recursive: true });
  writeFileSync(path.join(root, 'feedback', 'receiver.json'), JSON.stringify({ project: 'autark-test', apiKey: 'AIza-test' }));
  const h = harness();
  const vault = new SecretVault({ db: h.db, clock: h.clock, host: { encrypt: async (plain) => new TextEncoder().encode(plain), decrypt: async (cipher) => new TextDecoder().decode(cipher) } });
  const s = h.services;
  Object.assign(s, { secrets: vault, paths: { resources: root, data: root, temp: root }, host: { app: { packaged: true } }, settings: { get: () => ({ feedback }) } });
  Object.assign(s, { files: new Blobs({ db: h.db, blobs: path.join(root, 'blobs'), clock: h.clock, log: s.log }) });
  const save = async (id: string) => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await vault.save({ id, label: 'Feedback service account', kind: 'token', value: JSON.stringify({ client_email: 'a@b.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) });
  };
  return { h, s, save };
}

test('a report becomes one task with its screenshot, once, and is deleted in Firebase', async (t) => {
  const { h, s, save } = company(t);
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
  await save(SERVICE_ACCOUNT_IDS[0]);


  assert.equal(await receiveFeedback(s, run), 1);
  keepDocument = true; // a delete that did not take: the same report again is the same task
  await receiveFeedback(s, run);
  const tasks = h.tasks.list();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.title, 'Feedback: Phone link breaks');
  assert.match(tasks[0]!.notes ?? '', /after a day[\s\S]*Android app/);
  assert.equal(deleted.length, 2);
});

test('a report that cannot be stored stays in Firebase and does not hold back the ones after it', async (t) => {
  const { h, s, save } = company(t);
  await save(SERVICE_ACCOUNT_IDS[0]);
  const deleted: string[] = [];
  const doc = (id: string, text: string, image?: string) => ({ name: `projects/p/databases/(default)/documents/feedback/${id}`, fields: {
    text: { stringValue: text }, at: { integerValue: '1700000000000' }, ...(image ? { image: { stringValue: image } } : {}),
  } });
  const run = (async (url: string, init: { method: string }) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
    if (init.method === 'DELETE') { deleted.push(url.slice(url.lastIndexOf('/') + 1)); return new Response('{}'); }
    return new Response(JSON.stringify({ documents: [doc('r-bad', 'Screenshot did not fit', 'data:image/png;base64,AAAA'), doc('r-good', 'Second report')] }));
  }) as unknown as typeof fetch;
  const put = s.files.put.bind(s.files);
  s.files.put = (async () => { throw new Error('disk full'); }) as typeof s.files.put;

  await receiveFeedback(s, run);
  assert.deepEqual(h.tasks.list().map((task) => task.title), ['Feedback: Second report']);
  assert.deepEqual(deleted, ['r-good'], 'only a report that became a task leaves Firebase');

  s.files.put = put; // the disk has room again: the held report arrives on the next fetch
  await receiveFeedback(s, run);
  assert.deepEqual(h.tasks.list().map((task) => task.title).sort(), ['Feedback: Screenshot did not fit', 'Feedback: Second report']);
});

test('the task names the report id, so a sender can find what became of it', async (t) => {
  const { h, s, save } = company(t);
  await save(SERVICE_ACCOUNT_IDS[0]);
  const run = (async (url: string, init: { method: string }) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
    if (init.method === 'DELETE') return new Response('{}');
    return new Response(JSON.stringify({ documents: [{ name: 'projects/p/databases/(default)/documents/feedback/0b1c2d3e-id', fields: { text: { stringValue: 'Hi there' }, at: { integerValue: '1' } } }] }));
  }) as unknown as typeof fetch;
  await receiveFeedback(s, run);
  assert.match(h.tasks.list()[0]!.notes ?? '', /0b1c2d3e-id/);
});

test('feedback.receive off: the key stays and nothing is fetched or deleted; on and not set receive', async (t) => {
  for (const [receive, count] of [[false, 0], [true, 1], [undefined, 1]] as const) {
    const { h, s, save } = company(t, receive === undefined ? {} : { receive });
    await save(SERVICE_ACCOUNT_IDS[0]);
    const calls: string[] = [];
    const run = (async (url: string, init: { method: string }) => {
      calls.push(url.includes('oauth2') ? 'token' : init.method);
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
      if (init.method === 'DELETE') return new Response('{}');
      return new Response(JSON.stringify({ documents: [{ name: 'projects/p/databases/(default)/documents/feedback/r-3', fields: { text: { stringValue: 'Hi' } } }] }));
    }) as unknown as typeof fetch;
    assert.equal(await receiveFeedback(s, run), count, String(receive));
    assert.deepEqual(calls, count ? ['token', 'GET', 'DELETE'] : [], String(receive));
    assert.equal(h.tasks.list().length, count, String(receive));
    assert.ok(s.secrets.list().some((entry) => entry.id === SERVICE_ACCOUNT_IDS[0]), 'the key stays');
  }
});

test('the key also works under the id a secrets export/import gives it', async (t) => {
  for (const id of SERVICE_ACCOUNT_IDS) {
    const { s, save } = company(t);
    await save(id);
    const run = (async (url: string, init: { method: string }) => {
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
      if (init.method === 'DELETE') return new Response('{}');
      return new Response(JSON.stringify({ documents: [{ name: 'projects/p/databases/(default)/documents/feedback/r-2', fields: { text: { stringValue: 'Hi' } } }] }));
    }) as unknown as typeof fetch;
    assert.equal(await receiveFeedback(s, run), 1, id);
  }
});