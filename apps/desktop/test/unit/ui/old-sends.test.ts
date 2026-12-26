// 16.1.20 – a line an earlier version kept for sending gets its author at page start (src/ui/chat/old-sends.ts): the one that
// version's app snapshot names, by the very key today's lines carry, and nothing else of it changes. Nobody named: it stays as it
// was. A write that failed is tried again at the next start; two windows end with one row, and a line sent or named meanwhile by
// the other one is left alone.
// Owns: these assertions. Never: shows or sends a line (pending-sends-old.test.ts) or the desktop window (old-sends-desktop.test.ts).

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
import { installFakeIdb } from '../../helpers/fake-idb.ts';

const db = installFakeIdb();
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
const { claimOldLines } = await import('../../../src/ui/chat/old-sends.ts');
const { session } = await import('../../../src/ui/lib/session.ts');

const kv = pageStorage!;
const who = (kind: string, id?: string) => ({ kind, secure: true, allowedMethods: [], ...(id ? { person: { id } } : {}) }) as unknown as SessionInfo;
const file = { fileId: 'a'.repeat(64), name: 'plan.pdf', mime: 'application/pdf', size: 3 };
const HELD = 'held/take_1';
const chip = { fileId: HELD, name: 'Dictation.wav', mime: 'audio/wav', size: 5 };

/** The shape before today's: what goes to the PC and a copy of the draft. */
const EARLIER = {
  id: 'msg_earlier', conversationId: 'ch_earlier', at: 1,
  params: { conversationId: 'ch_earlier', body: 'Look at this', attachments: [chip, file], mentions: ['ag_1'], priority: 'important', clientId: 'msg_earlier' },
  draft: { text: '/important Look at this', secrets: ['sec_1'], level: 'normal', replyTo: 'msg_before' },
  held: { [HELD]: new Blob(['sound'], { type: 'audio/wav' }) },
};
/** Today's shape, still without its author. */
const TODAY = {
  id: 'msg_today', conversationId: 'ch/today 1', at: 2, text: 'Call me', attachments: [chip], secrets: [], level: 'normal', replyTo: 'msg_before',
  body: 'Call me', mentions: [], as: 'silent', held: { [HELD]: new Blob(['voice'], { type: 'audio/wav' }) },
};
const LINES = [EARLIER, TODAY];

type Row = Record<string, unknown> & { held?: Record<string, Blob> };
const row = (id: string) => db.data.get(`chat:${id}`) as Row | undefined;
/** A row to compare: its audio as text (two copies of a Blob are not deepEqual). */
async function plain(value: Row | undefined): Promise<unknown> {
  if (!value?.held) return value;
  const held: Record<string, string> = {};
  for (const [key, blob] of Object.entries(value.held)) held[key] = `${blob.type}: ${await blob.text()}`;
  return { ...value, held };
}
const same = async (line: Row, added: object = {}) => assert.deepEqual(await plain(row(line.id as string)), await plain({ ...line, ...added }));

beforeEach(() => {
  db.full = false;
  db.data.clear();
  for (const line of LINES) db.data.set(`chat:${line.id}`, structuredClone(line));
});

for (const [name, was, author] of [
  ['the owner', who('owner'), 'owner'],
  ['a device of the owner', who('device'), 'owner'],
  ['a person', who('person', 'per/1 ä'), 'person:per%2F1%20%C3%A4'],
] as const) {
  test(`both old shapes get ${name} the snapshot names as author, and nothing else of them changes`, async () => {
    db.data.set('offline', { v: 5, session: was });
    session.value = who('person', 'per_other'); // whoever is here now is no evidence
    await claimOldLines(kv);
    session.value = was;
    for (const line of LINES) {
      await same(line, { recordKey: recordKey(line.conversationId) }); // the key a line of today would carry
      assert.equal(row(line.id)!.recordKey, `composer:${author}:${encodeURIComponent(line.conversationId)}`);
    }
    assert.deepEqual(db.data.get('offline'), { v: 5, session: was }, 'the snapshot is only read');
  });
}

test('without a snapshot that names somebody the lines stay as they were', async () => {
  for (const snapshot of [undefined, null, 'broken', { not: 'a snapshot' }, { session: null }, { session: who('person') }, { session: who('guest', 'per_a') }]) {
    if (snapshot === undefined) db.data.delete('offline'); else db.data.set('offline', snapshot);
    await claimOldLines(kv);
    for (const line of LINES) {
      await same(line);
      assert.ok(!('recordKey' in row(line.id)!), JSON.stringify(snapshot));
    }
  }
});

test('a line that has an author keeps it, and what is no line is not touched', async () => {
  const theirs = { ...TODAY, id: 'msg_theirs', recordKey: 'composer:person:per_b:ch_x' };
  db.data.set('offline', { session: who('person', 'per_a') });
  db.data.set('chat:msg_theirs', structuredClone(theirs));
  db.data.set('chat:msg_nothing', { id: 'msg_nothing', note: 'no line' });
  await claimOldLines(kv);
  await same(theirs);
  assert.deepEqual(db.data.get('chat:msg_nothing'), { id: 'msg_nothing', note: 'no line' });
});

test('a full device: the lines stay as they were, and the next start names them', async () => {
  db.data.set('offline', { session: who('person', 'per_a') });
  db.full = true;
  await claimOldLines(kv);
  for (const line of LINES) await same(line);
  db.full = false;
  await claimOldLines(kv);
  for (const line of LINES) await same(line, { recordKey: `composer:person:per_a:${encodeURIComponent(line.conversationId)}` });
});

test('two windows at once end with the same rows', async () => {
  db.data.set('offline', { session: who('person', 'per_a') });
  await Promise.all([claimOldLines(kv), claimOldLines(kv)]);
  for (const line of LINES) await same(line, { recordKey: `composer:person:per_a:${encodeURIComponent(line.conversationId)}` });
  assert.equal([...db.data.keys()].filter((key) => key.startsWith('chat:')).length, LINES.length);
});

test('the other window was faster: a line it sent does not come back, and one the PC refused there stays refused', async () => {
  db.data.set('offline', { session: who('person', 'per_a') });
  const refused = { ...EARLIER, recordKey: 'composer:person:per_a:ch_earlier', refused: 'Not sent: this chat is gone.' };
  const slow: KeyValue = { ...kv, async get(key) {
    const snapshot = await kv.get(key); // the lines are listed by now, and none is written yet
    db.data.delete('chat:msg_today');
    db.data.set('chat:msg_earlier', structuredClone(refused));
    return snapshot;
  } };
  await claimOldLines(slow);
  assert.equal(row('msg_today'), undefined);
  await same(refused);
});
