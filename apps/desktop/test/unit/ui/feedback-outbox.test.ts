// Feedback 16.11.2026 (F15/F22): nothing written on a phone may be lost – the page's outbox (src/ui/feedback/outbox.ts)
// keeps a sent report before anything goes out, sends it with its clientId (the mailbox row's id: a lost answer never
// makes a second row), holds it while there is no way to the mailbox and flushes it on the next try, oldest first; the draft
// itself survives a reload. Einfach-Runde 29.11.2026: feedback goes one way – the outbox sends each entry with the one
// command straight to the mailbox (a fake `send` and a fake store stand in for direct.ts and IndexedDB); no PC, no create/send
// calls, no "saved" outcome. Owner 21.11.2026: an older build's entry with one `image` still goes with it; a kept draft's
// photos come back, an older draft's boxes as covering pen lines.
// Owns: these assertions. Never: a real IndexedDB, socket or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
import { EMPTY_DRAFT } from '../../../src/ui/feedback/draft.ts';
import { FeedbackOutbox, OUTBOX_MAX_AGE_MS, WORDLESS_TEXT, draftOf, entryImages, newClientId, penMarks } from '../../../src/ui/feedback/outbox.ts';
import type { OutboxEntry, Outcome } from '../../../src/ui/feedback/outbox.ts';

function memoryKv(): KeyValue & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (key) => map.get(key),
    set: async (key, value) => { map.set(key, value); },
    remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
  };
}

/** The mailbox as the one command sees it: rows by document id (= clientId, so a retry is the same row); `link` is the way to it. */
function fakeMailbox(kv: KeyValue | null, start = 1_000_000) {
  const link = { open: true };
  const rows = new Map<string, OutboxEntry>();
  const calls: string[] = [];
  let now = start;
  const mailbox = {
    link, rows, calls, tick: (ms: number) => { now += ms; },
    /** The next send reaches the mailbox but its answer is lost. */
    loseAnswer: false,
    refuses: false,
    holdId: '', gate: Promise.resolve(),
  };
  const outbox = new FeedbackOutbox({
    kv, now: () => now,
    send: async (entry) => {
      calls.push(entry.clientId);
      if (entry.clientId === mailbox.holdId) await mailbox.gate;
      if (!link.open) throw Object.assign(new Error('no connection'), { refused: false });
      if (mailbox.refuses) throw Object.assign(new Error('The feedback mailbox refused this report.'), { refused: true });
      rows.set(entry.clientId, entry); // a row under the same id is the same row
      if (mailbox.loseAnswer) { mailbox.loseAnswer = false; link.open = false; throw Object.assign(new Error('no answer'), { refused: false }); }
      return { id: entry.clientId, receiptId: entry.clientId };
    },
  });
  return { mailbox, outbox };
}

function entry(change: Partial<OutboxEntry> = {}): OutboxEntry {
  return {
    clientId: newClientId(), at: 1_000_000, text: 'The sidebar flickers', where: { view: '#/chat/ch_1', conversationId: 'ch_1' },
    client: 'Android app 0.3.15 · Android 16 · samsung SM-S918B · 412×915 @3x', ...change,
  };
}

test('a client id is short, URL-safe and new every time', () => {
  const a = newClientId(1);
  assert.match(a, /^[A-Za-z0-9_-]{1,64}$/);
  assert.notEqual(newClientId(1), a);
});

test('the entry is stored before anything goes out, sent with the one command, then deleted – the mailbox row is its only trace', async () => {
  const kv = memoryKv();
  const { mailbox, outbox } = fakeMailbox(kv);
  const report = entry({ images: ['data:image/jpeg;base64,QUJD', 'data:image/jpeg;base64,REVG'], dictated: true });
  await outbox.put(report);
  assert.ok(kv.map.has(`feedback:${report.clientId}`), 'in the page storage before anything goes out');
  const outcome = await outbox.deliver(report);
  assert.equal(outcome.kind, 'sent');
  assert.deepEqual(outcome.kind === 'sent' && outcome.report, { id: report.clientId, receiptId: report.clientId });
  assert.deepEqual([...mailbox.rows.keys()], [report.clientId]);
  assert.equal(kv.map.size, 0, 'deleted once the mailbox has its row: no list of sent reports');
  assert.deepEqual(await outbox.pending(), []);
});

test('offline: it waits in the outbox and goes by itself on the next round, oldest first, then is gone', async () => {
  const kv = memoryKv();
  const { mailbox, outbox } = fakeMailbox(kv);
  mailbox.link.open = false;
  const older = entry({ at: 1_000_000, text: 'first' });
  const newer = entry({ at: 1_000_500, text: 'second' });
  await outbox.put(newer);
  await outbox.put(older);
  const held = await outbox.deliver(newer);
  assert.equal(held.kind, 'held');
  assert.equal((await outbox.pending()).length, 2, 'both still wait in the page');
  const seen: Outcome[] = [];
  await outbox.flush((outcome) => seen.push(outcome));
  assert.equal(seen.length, 0, 'still no way out: the round ends at the first held one');
  assert.equal(mailbox.rows.size, 0);
  mailbox.link.open = true;
  await outbox.flush((outcome) => seen.push(outcome));
  assert.deepEqual(seen.map((outcome) => outcome.kind), ['sent', 'sent']);
  assert.deepEqual([...mailbox.rows.values()].map((row) => row.text), ['first', 'second'], 'oldest first');
  assert.equal(kv.map.size, 0);
});

test('a lost answer never makes a second row: the retry is the same document id', async () => {
  const kv = memoryKv();
  const { mailbox, outbox } = fakeMailbox(kv);
  const report = entry();
  await outbox.put(report);
  mailbox.loseAnswer = true;
  assert.equal((await outbox.deliver(report)).kind, 'held', 'the answer was lost with the connection');
  assert.equal(mailbox.rows.size, 1, 'the mailbox has it already');
  mailbox.link.open = true;
  await outbox.flush(() => undefined);
  assert.equal(mailbox.rows.size, 1, 'still one row');
  assert.deepEqual(mailbox.calls, [report.clientId, report.clientId]);
  assert.equal(kv.map.size, 0);
});

test('a report the mailbox refuses is deleted and comes back as a draft with its words, images and crash report', async () => {
  const kv = memoryKv();
  const { mailbox, outbox } = fakeMailbox(kv);
  mailbox.refuses = true;
  const bad = entry({ text: 'Words to keep', images: ['data:image/jpeg;base64,QUJD', 'data:image/jpeg;base64,REVG'], clientDiagnostics: 'trace' });
  await outbox.put(bad);
  const outcome = await outbox.deliver(bad);
  assert.equal(outcome.kind, 'refused');
  assert.equal(kv.map.size, 0, 'it would never go: not kept');
  const draft = draftOf(bad);
  assert.equal(draft.text, 'Words to keep');
  assert.deepEqual(draft.photos.map((photo) => [photo.src, photo.marks.length]), [['data:image/jpeg;base64,QUJD', 0], ['data:image/jpeg;base64,REVG', 0]], 'its images come back as photos (their marks are in them)');
  assert.equal(draft.shot, null, 'the next press takes the window anew');
  assert.equal(draft.diagnostics, 'trace');
  assert.equal(draftOf(entry({ text: '(crash report)' })).text, '', 'a placeholder text is not the person\'s words');
  mailbox.refuses = false;
  const unexpected = new FeedbackOutbox({ kv: null, now: () => 1, send: async () => { throw new Error('a bug'); } });
  assert.equal((await unexpected.deliver(entry())).kind, 'refused', 'an unexpected failure is not retried forever: its words come back');
});

test('one delivery of an entry at a time; a flush skips the one on its way and keeps going', async () => {
  const kv = memoryKv();
  const { mailbox, outbox } = fakeMailbox(kv);
  const first = entry({ at: 1 });
  const second = entry({ at: 2 });
  await outbox.put(first);
  await outbox.put(second);
  let release: () => void = () => undefined;
  mailbox.holdId = first.clientId;
  mailbox.gate = new Promise<void>((resolve) => { release = resolve; });
  const running = outbox.deliver(first); // the form's own Send, waiting for the mailbox
  assert.equal((await outbox.deliver(first)).kind, 'held', 'already on its way');
  const seen: Outcome[] = [];
  await outbox.flush((outcome) => seen.push(outcome));
  assert.deepEqual(seen.map((outcome) => outcome.kind), ['sent'], 'the flush delivered the other one');
  release();
  assert.equal((await running).kind, 'sent');
  assert.equal(mailbox.rows.size, 2);
  assert.equal(mailbox.calls.filter((call) => call === first.clientId).length, 1, 'never sent twice at once');
});

test('entries older than a month go without a try', async () => {
  const kv = memoryKv();
  const { mailbox, outbox } = fakeMailbox(kv, 1_000_000 + OUTBOX_MAX_AGE_MS + 1);
  await outbox.put(entry({ at: 1_000_000 }));
  assert.deepEqual(await outbox.pending(), []);
  assert.equal(kv.map.size, 0);
  assert.deepEqual(mailbox.calls, []);
});

test('without page storage (blocked IndexedDB) the entry still waits in memory', async () => {
  const { mailbox, outbox } = fakeMailbox(null);
  mailbox.link.open = false;
  const report = entry();
  await outbox.put(report);
  assert.equal((await outbox.pending()).length, 1);
  mailbox.link.open = true;
  await outbox.flush(() => undefined);
  assert.equal(mailbox.rows.size, 1);
  assert.deepEqual(await outbox.pending(), []);
});

test('storage that throws never fails a report', async () => {
  const broken: KeyValue = { get: async () => { throw new Error('quota'); }, set: async () => { throw new Error('quota'); }, remove: async () => { throw new Error('quota'); }, values: async () => { throw new Error('quota'); } };
  const { mailbox, outbox } = fakeMailbox(broken);
  const report = entry();
  await outbox.put(report);
  assert.equal((await outbox.deliver(report)).kind, 'sent');
  assert.equal(mailbox.rows.size, 1);
  assert.equal(await outbox.loadDraft(), undefined);
});
test('the draft survives a reload, an empty one clears the key; an older draft\'s recordings stay behind', async () => {
  const kv = memoryKv();
  const { outbox } = fakeMailbox(kv);
  await outbox.saveDraft({ ...EMPTY_DRAFT, text: 'Half written', shot: 'data:image/jpeg;base64,QUJD', dictated: true, where: { view: '#/home' } });
  const kept = await outbox.loadDraft();
  assert.equal(kept?.text, 'Half written');
  assert.equal(kept?.dictated, true);
  const take = { blob: new Blob([new Uint8Array([1, 2])], { type: 'audio/mp4' }), mime: 'audio/mp4', ms: 900 };
  kv.map.set('feedback-draft', { at: 1_000_000, draft: { ...EMPTY_DRAFT, text: 'Older', audio: [take], withAudio: true } });
  const older = await outbox.loadDraft();
  assert.equal(older?.text, 'Older');
  assert.equal(older && ('audio' in older || 'withAudio' in older), false);
  await outbox.saveDraft({ ...EMPTY_DRAFT, text: 'Half written', shot: 'data:image/jpeg;base64,QUJD', where: { view: '#/home' } });
  const again = await outbox.loadDraft();
  assert.deepEqual(again?.where, { view: '#/home' });
  await outbox.saveDraft({ ...EMPTY_DRAFT, shot: 'data:image/jpeg;base64,QUJD' });
  assert.equal(kv.map.has('feedback-draft'), false, 'a screenshot alone is no draft (the next press retakes it)');
  assert.equal(await outbox.loadDraft(), undefined);
  kv.map.set('feedback-draft', { at: 1, draft: { ...EMPTY_DRAFT, text: 'ancient' } });
  assert.equal(await (fakeMailbox(kv, 1 + OUTBOX_MAX_AGE_MS + 1).outbox).loadDraft(), undefined, 'a month-old draft is not brought back');
});

test('owner 21.11.2026: a kept draft\'s photos come back; photos alone are a draft; an older draft\'s box covers as a pen line', async () => {
  const kv = memoryKv();
  const { outbox } = fakeMailbox(kv);
  const pen = { tool: 'pen' as const, width: 4, points: [[1, 1], [9, 9]] as [number, number][] };
  await outbox.saveDraft({ ...EMPTY_DRAFT, photos: [{ id: 'p1', src: 'data:image/jpeg;base64,QUJD', marks: [pen] }], onStage: 'p1' });
  assert.ok(kv.map.has('feedback-draft'), 'a photo alone is worth keeping');
  const kept = await outbox.loadDraft();
  assert.deepEqual(kept?.photos, [{ id: 'p1', src: 'data:image/jpeg;base64,QUJD', marks: [pen] }]);
  assert.equal(kept?.onStage, 'p1');
  kv.map.set('feedback-draft', { at: 1_000_000, draft: { text: 'Before the update', shot: 'data:x', painted: 'data:flat', withShot: true, where: {}, marks: [{ tool: 'box', from: [30, 50], to: [10, 10] }, pen, { tool: 'blob' }] } });
  const older = await outbox.loadDraft();
  assert.deepEqual(older?.marks, [{ tool: 'pen', width: 40, points: [[10, 30], [30, 30]] }, pen], 'as tall as the box along its middle: its round ends cover it whole');
  assert.deepEqual(older?.photos, []);
  assert.equal(older?.onStage, null);
  assert.equal(older && 'painted' in older, false);
  assert.deepEqual(penMarks('nope'), []);
  assert.deepEqual(entryImages({ image: 'data:a' }), ['data:a'], 'an older build\'s entry: its one image');
  assert.deepEqual(entryImages({ images: ['data:a', 'data:b'] }), ['data:a', 'data:b']);
  assert.deepEqual(entryImages({}), []);
});

test('review 20.11.2026: an older recording-only report is held for words – never sent with its placeholder, back in an empty form', async () => {
  const kv = memoryKv();
  const { mailbox, outbox } = fakeMailbox(kv);
  const old = entry({ text: WORDLESS_TEXT, image: 'data:image/jpeg;base64,QUJD', at: 1_000_000 });
  const later = entry({ text: 'Written after it', at: 1_000_001 });
  await outbox.put(old);
  await outbox.put(later);
  assert.equal((await outbox.deliver(old)).kind, 'held');
  const seen: string[] = [];
  await outbox.flush((_outcome, done) => seen.push(done.text));
  assert.deepEqual(seen, ['Written after it'], 'held for words, it blocks nothing behind it');
  assert.equal(mailbox.calls.includes(old.clientId), false, 'the placeholder never goes out');
  const back = await outbox.takeWordless();
  assert.equal(back?.clientId, old.clientId);
  const draft = draftOf(back!);
  assert.equal(draft.text, '', 'the placeholder is no one\'s words');
  assert.deepEqual(draft.photos.map((photo) => photo.src), ['data:image/jpeg;base64,QUJD'], 'an older entry\'s one image');
  assert.equal(await outbox.takeWordless(), undefined, 'taken out of the outbox');
});