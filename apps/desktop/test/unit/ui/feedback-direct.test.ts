// Owner 18.11.2026 ("das soll doch einfach direkt zu uns gehen") and 29.11.2026 ("es gibt nicht den PC"): every device – phone, browser,
// the desktop window – seals its feedback itself and creates ONE new row in the team's mailbox with the one command
// (src/ui/feedback/direct.ts sendReport). The team's inbox opens it (runtime/feedback/seal.ts openReport, letter.ts itemOf), and the
// agent's tool (runtime/feedback/report.ts) writes the very same letter from the same builder (shared/feedback/payload.ts).
// A report that cannot go waits in the page's outbox and goes by itself; its images are the ones flattened with the person's black
// marks (report.ts imagesOf → paint-image.ts flatten), never the original beside them.
// Owns: these assertions. Never: a real mailbox or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateReceiverKeys, openReport } from '../../../src/runtime/feedback/seal.ts';
import { itemOf } from '../../../src/runtime/feedback/letter.ts';
import { letterJson, REPORT_TOO_LARGE } from '../../../src/shared/feedback/payload.ts';
import { redactText } from '../../../src/shared/secrets/redact-text.ts';
import { canSendFeedback, DirectFailed, letterOf, sealWeb, sendReport, type Receiver } from '../../../src/ui/feedback/direct.ts';
import { FeedbackOutbox, type OutboxEntry } from '../../../src/ui/feedback/outbox.ts';
import { flatten } from '../../../src/ui/feedback/paint-image.ts';
import { imagesOf } from '../../../src/ui/feedback/report.ts';
import { EMPTY_DRAFT } from '../../../src/ui/feedback/draft.ts';
import { PAINT_COLOR } from '../../../src/ui/feedback/paint.ts';

const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')}`;
const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4]).toString('base64')}`;

function entry(over: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    clientId: 'fc-abc-0123456789ab', at: 1_700_000_000_000, text: 'The list jumps. My key is password: hunter2',
    where: { view: 'tasks' } as OutboxEntry['where'], client: 'Android app 0.3.15 · Android 16 · samsung SM-S918B · 412×915 @3x · de',
    images: [JPEG, PNG], dictated: true, clientDiagnostics: 'crash at mail me@example.com',
    ...over,
  };
}

test('a page\'s sealed letter opens with the team key and reads like any sender\'s, redacted', async () => {
  const keys = generateReceiverKeys();
  const sealed = await sealWeb(keys.publicKey, letterOf(entry(), '0.3.15'));
  const opened = itemOf('fc-abc-0123456789ab', JSON.parse(openReport(keys.privateKey, sealed).toString('utf8')), 1);
  assert.ok(opened);
  assert.match(opened.item.text, /The list jumps/);
  assert.doesNotMatch(opened.item.text, /hunter2/, 'a password in the text is redacted on the device');
  assert.doesNotMatch(opened.item.clientDiagnostics ?? '', /me@example\.com/);
  assert.equal(opened.item.appVersion, '0.3.15');
  assert.equal(opened.item.os, 'Android app 0.3.15 · Android 16');
  assert.equal(opened.item.view, 'tasks');
  assert.deepEqual(opened.item.images?.map((image) => image.mime), ['image/jpeg', 'image/png'], 'every image, in order (owner 21.11.2026)');
  const older = itemOf('x', JSON.parse(new TextDecoder().decode(letterOf(entry({ images: undefined, image: JPEG }), '0.3.15'))), 1);
  assert.deepEqual(older?.item.images?.map((image) => image.mime), ['image/jpeg'], 'an entry an older build kept: its one image');
  assert.equal(opened.item.dictated, true, 'a dictated report goes as its words');
  assert.equal(JSON.parse(openReport(keys.privateKey, sealed).toString('utf8')).audio, undefined, 'never a recording (owner 20.11.2026)');
});

test('the page and the runtime build their letter in one place: shared/feedback/payload.ts', () => {
  const clean = (value: string) => redactText(value);
  const letter = JSON.parse(letterJson({ id: 'x', createdAt: 1, text: 'password: hunter2', appVersion: '1', os: 'test', fromAgent: true, kind: 'bug' }, clean));
  assert.deepEqual([letter.v, letter.id, letter.fromAgent, letter.kind], [1, 'x', true, 'bug']);
  assert.doesNotMatch(letter.text, /hunter2/);
  assert.throws(() => letterJson({ id: 'x', createdAt: 1, text: 'a', appVersion: '1', os: 't', images: [{ mime: 'image/png', base64: 'A'.repeat(1_000_000) }] }, clean), new Error(REPORT_TOO_LARGE));
});

test('a page report writes ONE row straight into the mailbox: feedback/<clientId>, 409 counts as arrived, no connection is DirectFailed', async () => {
  const keys = generateReceiverKeys();
  const receiver: Receiver = { publicKey: keys.publicKey, project: 'autark-feedback-7', apiKey: 'AIza-test' };
  const urls: string[] = [];
  let status = 200;
  const run = (async (url: string, init: RequestInit) => {
    urls.push(url);
    assert.equal(init.method, 'POST', 'only a create – never a read, patch or delete');
    assert.equal(init.credentials, 'omit');
    const body = JSON.parse(String(init.body));
    assert.equal(body.fields.v.integerValue, '1');
    assert.ok(openReport(keys.privateKey, Buffer.from(body.fields.sealed.bytesValue, 'base64')).length > 0);
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  const sent = await sendReport(entry(), receiver, run);
  assert.deepEqual(sent, { id: 'fc-abc-0123456789ab', receiptId: 'fc-abc-0123456789ab' });
  assert.equal(urls.length, 1);
  assert.match(urls[0]!, /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/autark-feedback-7\/databases\/\(default\)\/documents\/feedback\?documentId=fc-abc-0123456789ab&/);
  status = 409;
  assert.ok(await sendReport(entry(), receiver, run));
  const offline = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
  await assert.rejects(sendReport(entry(), receiver, offline), (error: unknown) => error instanceof DirectFailed && !error.refused);
  status = 403;
  await assert.rejects(sendReport(entry(), receiver, run), (error: unknown) => error instanceof DirectFailed && error.refused);
  await assert.rejects(sendReport(entry(), null, run), (error: unknown) => error instanceof DirectFailed && error.refused, 'no receiver built in: no other way, no PC');
  assert.equal(canSendFeedback(null), false);
  assert.equal(canSendFeedback(receiver), true);
});

test('offline, the report waits in the page\'s outbox and goes by itself once the mailbox answers', async () => {
  const keys = generateReceiverKeys();
  const receiver: Receiver = { publicKey: keys.publicKey, project: 'autark-feedback-7', apiKey: 'AIza-test' };
  let online = false;
  const rows: string[] = [];
  const run = (async (url: string) => {
    if (!online) throw new TypeError('Failed to fetch');
    rows.push(new URL(url).searchParams.get('documentId')!);
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch;
  const kv = new Map<string, unknown>();
  const outbox = new FeedbackOutbox({
    kv: { get: async (k) => kv.get(k), set: async (k, v) => { kv.set(k, v); }, remove: async (k) => { kv.delete(k); }, values: async (p) => [...kv].filter(([k]) => k.startsWith(p)).map(([, v]) => v) },
    now: () => 1_700_000_001_000, send: (e) => sendReport(e, receiver, run),
  });
  const report = entry();
  await outbox.put(report);
  assert.equal((await outbox.deliver(report)).kind, 'held');
  assert.equal((await outbox.pending()).length, 1, 'it waits in the outbox – the one place');
  online = true;
  await outbox.flush(() => undefined);
  assert.deepEqual(rows, ['fc-abc-0123456789ab']);
  assert.deepEqual(await outbox.pending(), []);
});

test('the blackout is applied to the image: marks are painted onto the picture before it is encoded, and the report carries that flattened picture', async () => {
  const drawn: string[] = [];
  const context = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '',
    clearRect: () => drawn.push('clear'), drawImage: () => drawn.push('image'),
    beginPath: () => undefined, moveTo: () => undefined, lineTo: () => undefined, arc: () => undefined, fill: () => undefined,
    stroke() { drawn.push(`stroke ${this.strokeStyle}`); },
  };
  const canvas = () => ({ width: 0, height: 0, getContext: () => context, toDataURL: () => 'data:image/jpeg;base64,RkxBVFRFTkVE' });
  const g = globalThis as Record<string, unknown>;
  const before = { Image: g.Image, document: g.document };
  g.Image = class { src = ''; naturalWidth = 400; naturalHeight = 300; async decode() { /* decoded */ } };
  g.document = { createElement: canvas };
  try {
    const flat = await flatten('data:image/png;base64,T1JJR0lOQUw=', [{ tool: 'pen', width: 20, points: [[10, 10], [90, 10]] }]);
    assert.equal(flat, 'data:image/jpeg;base64,RkxBVFRFTkVE');
    assert.deepEqual(drawn, ['clear', 'image', `stroke ${PAINT_COLOR}`], 'the picture first, then the opaque black marks over it');
    assert.equal(PAINT_COLOR, '#000000');
    const images = await imagesOf({ ...EMPTY_DRAFT, shot: 'data:image/png;base64,T1JJR0lOQUw=', marks: [{ tool: 'pen', width: 20, points: [[10, 10], [90, 10]] }], withShot: true, photos: [] });
    assert.deepEqual(images, ['data:image/jpeg;base64,RkxBVFRFTkVE'], 'the report carries the flattened JPEG, never the original');
    const letter = JSON.parse(new TextDecoder().decode(letterOf(entry({ images }), '1')));
    assert.deepEqual(letter.images, [{ mime: 'image/jpeg', base64: 'RkxBVFRFTkVE' }]);
    assert.ok(!JSON.stringify(letter).includes('T1JJR0lOQUw='), 'the unpainted original is nowhere in the letter');
  } finally {
    g.Image = before.Image;
    g.document = before.document;
  }
});
