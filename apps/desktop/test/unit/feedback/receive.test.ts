// Receiving: only where the service account is stored; each new report becomes one team task and leaves Firebase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('a recommended place becomes a line of the list, not a task, and leaves Firebase', async (t) => {
  const { h, s, save } = company(t);
  await save(SERVICE_ACCOUNT_IDS[0]);
  const deleted: string[] = [];
  const doc = { name: 'projects/p/databases/(default)/documents/feedback/r-7', fields: { text: { stringValue: 'Good place: wko.at\nTopic: invoices in Austria\nWhy: Names every line an invoice needs.' }, at: { integerValue: '1700000000000' } } };
  const run = (async (url: string, init: { method: string }) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
    if (init.method === 'DELETE') { deleted.push(url.slice(url.lastIndexOf('/') + 1)); return new Response('{}'); }
    return new Response(JSON.stringify({ documents: [doc] }));
  }) as unknown as typeof fetch;
  await receiveFeedback(s, run);
  assert.equal(h.tasks.list().length, 0);
  assert.deepEqual(deleted, ['r-7']);
  assert.equal(readFileSync(path.join(s.paths.data, 'feedback', 'good-places.tsv'), 'utf8'), '2023-11-14\twko.at\tinvoices in Austria\tNames every line an invoice needs.\tr-7\n');
});

test('a test robot\'s report becomes a line of the list, not a task; the same phone with real words, or another phone, stays a task', async (t) => {
  const { h, s, save } = company(t);
  await save(SERVICE_ACCOUNT_IDS[0]);
  const deleted: string[] = [];
  const oneplus = 'Android app 0.3.76-beta.8 · Android 11; OnePlus OnePlus8Pro';
  const doc = (id: string, text: string, device: string) => ({ name: `projects/p/databases/(default)/documents/feedback/${id}`, fields: { text: { stringValue: text }, device: { stringValue: device }, at: { integerValue: '1700000000000' } } });
  const run = (async (url: string, init: { method: string }) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
    if (init.method === 'DELETE') { deleted.push(url.slice(url.lastIndexOf('/') + 1)); return new Response('{}'); }
    return new Response(JSON.stringify({ documents: [
      doc('r-robot', 'qwzxkv', oneplus), doc('r-words', 'The code does not scan', oneplus),
      doc('r-other', 'broken', 'Android app 0.3.76-beta.8 · Android 16; samsung SM-S918B'), doc('r-older', 'broken', 'Android app 0.3.76-beta.8 · Android 13; OnePlus OnePlus8Pro'),
    ] }));
  }) as unknown as typeof fetch;
  await receiveFeedback(s, run);
  await receiveFeedback(s, run); // a delete that did not take: still one line
  assert.deepEqual(h.tasks.list().map((task) => task.title).sort(), ['Feedback: The code does not scan', 'Feedback: broken', 'Feedback: broken']);
  assert.deepEqual([...new Set(deleted)].sort(), ['r-older', 'r-other', 'r-robot', 'r-words']);
  assert.equal(readFileSync(path.join(s.paths.data, 'feedback', 'robot-reports.tsv'), 'utf8'), `2023-11-14T22:13:20.000Z\tqwzxkv\t${oneplus}\tr-robot\n`);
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

test('every page is read, also letters without `at`; a sealed letter leaves Firebase only after its expiry', async (t) => {
  const { h, s, save } = company(t);
  await save(SERVICE_ACCOUNT_IDS[0]);
  const now = h.clock.now();
  const name = (id: string) => `projects/p/databases/(default)/documents/feedback/${id}`;
  const day = 24 * 60 * 60 * 1000;
  const pages: Record<string, unknown> = {
    '': { documents: [
      { name: name('old-exp'), fields: { v: { integerValue: '1' }, sealed: { bytesValue: 'V0ZCMQ==' }, exp: { timestampValue: new Date(now - day).toISOString() } } },
      { name: name('young'), fields: { v: { integerValue: '1' }, sealed: { bytesValue: 'V0ZCMQ==' }, exp: { timestampValue: new Date(now + day).toISOString() } } },
    ], nextPageToken: 'p2' },
    p2: { documents: [
      { name: name('old-noexp'), createTime: new Date(now - 40 * day).toISOString(), fields: { v: { integerValue: '1' }, sealed: { bytesValue: 'V0ZCMQ==' } } },
      { name: name('plain'), fields: { text: { stringValue: 'Plain report' }, at: { integerValue: '5' } } },
    ] },
  };
  const deleted: string[] = [];
  const listed: string[] = [];
  const run = (async (url: string, init: { method: string }) => {
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'token' }));
    if (init.method === 'DELETE') { deleted.push(url.slice(url.lastIndexOf('/') + 1)); return new Response('{}'); }
    listed.push(url);
    return new Response(JSON.stringify(pages[new URL(url).searchParams.get('pageToken') ?? '']));
  }) as unknown as typeof fetch;
  await receiveFeedback(s, run);
  assert.equal(listed.length, 2, 'both pages');
  assert.ok(listed.every((url) => !url.includes('orderBy')), 'no ordering that hides letters without `at`');
  assert.deepEqual(deleted.sort(), ['old-exp', 'old-noexp', 'plain']);
  assert.deepEqual(h.tasks.list().map((task) => task.title), ['Feedback: Plain report'], 'a sealed letter makes no task');
});

test('the old local inbox becomes tasks: open reports with their images, marked ones none; the folder goes', async (t) => {
  const { h, s } = company(t);
  const dir = path.join(s.paths.data, 'feedback-inbox');
  mkdirSync(path.join(dir, 'unreadable'), { recursive: true });
  writeFileSync(path.join(dir, 'r-open.json'), JSON.stringify({ id: 'r-open', receivedAt: 2, createdAt: 1700000000000, text: 'Old bug\nwith details', appVersion: '0.3.47', os: 'win32', kind: 'bug', fromAgent: true, images: [{ mime: 'image/jpeg', size: 3 }, { mime: 'image/png', size: 3 }], files: [{ name: 'log.txt', mime: 'text/plain' }], diagnostics: 'log line' }));
  writeFileSync(path.join(dir, 'r-open.jpg'), 'jpg');
  writeFileSync(path.join(dir, 'r-open.2.png'), 'png');
  writeFileSync(path.join(dir, 'r-open.f1.bin'), 'file');
  writeFileSync(path.join(dir, 'r-done.jpg'), 'leftover image of a marked report');
  writeFileSync(path.join(dir, 'r-done.gone'), '');
  writeFileSync(path.join(dir, 'r-done.json'), JSON.stringify({ id: 'r-done', receivedAt: 2, createdAt: 1, text: 'Built already', appVersion: '0.3.40', os: 'win32', handled: { as: 'done', at: 3 } }));
  writeFileSync(path.join(dir, 'r-gone.gone'), '');
  const run = (async () => { throw new Error('no network without a service account'); }) as unknown as typeof fetch;

  assert.equal(await receiveFeedback(s, run), 1);
  const tasks = h.tasks.list();
  assert.deepEqual(tasks.map((task) => task.title), ['Feedback: Old bug']);
  assert.match(tasks[0]!.notes ?? '', /with details[\s\S]*0\.3\.47[\s\S]*filed by an agent[\s\S]*report r-open[\s\S]*log line/);
  assert.deepEqual(tasks[0]!.files?.map((file) => file.name).sort(), ['feedback-r-open-2.png', 'feedback-r-open.jpg', 'log.txt'], 'both images and the file');
  assert.equal(existsSync(dir), false, 'nothing is left of the old inbox: the marked report, its leftovers and the .gone tombstones go too');
  assert.equal(await receiveFeedback(s, run), 0, 'a second fetch finds nothing');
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