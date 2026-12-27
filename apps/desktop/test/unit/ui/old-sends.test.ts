// A snapshot can name an author, but it says nothing about which chat a number meant when the line was written.
// Owns: retention of both earlier shapes across page start and author changes. Never: a real connection.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { installFakeIdb } from '../../helpers/fake-idb.ts';

const db = installFakeIdb();
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { conversations, messagesFor } = await import('../../../src/ui/lib/store.ts');
const { session } = await import('../../../src/ui/lib/session.ts');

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
/** The later shape, still without its author. */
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
const same = async (line: Row) => assert.deepEqual(await plain(row(line.id as string)), await plain(line));

async function open(info: SessionInfo): Promise<void> {
  session.value = info;
  startChatOutbox();
  await db.idle();
  for (const line of LINES) assert.deepEqual(messagesFor(line.conversationId).peek(), []);
  assert.equal([...db.data.keys()].some((key) => key.startsWith('chat-v2:')), false);
}

beforeEach(() => {
  db.full = false;
  db.data.clear();
  conversations.value = LINES.map((line) => ({ id: line.conversationId, chatRef: 'new-' + line.id })) as never;
  for (const line of LINES) db.data.set(`chat:${line.id}`, structuredClone(line));
});

for (const was of [who('owner'), who('device'), who('person', 'per/1 ä')]) {
  test(`a ${was.kind} snapshot and matching author still cannot claim either shape`, async () => {
    db.data.set('offline', { v: 5, session: was });
    await open(who('person', 'per_other'));
    await open(was);
    for (const line of LINES) await same(line);
    assert.deepEqual(db.data.get('offline'), { v: 5, session: was });
  });
}

test('absent and unreadable snapshots leave the lines intact too', async () => {
  for (const snapshot of [undefined, null, 'broken', { not: 'a snapshot' }, { session: null }, { session: who('person') }, { session: who('guest', 'per_a') }]) {
    if (snapshot === undefined) db.data.delete('offline'); else db.data.set('offline', snapshot);
    await open(who('person', 'per_a'));
    for (const line of LINES) await same(line);
  }
});

test('an author alone is no chat binding; unknown rows are left alone too', async () => {
  const theirs = { ...TODAY, id: 'msg_theirs', recordKey: 'composer:person:per_b:ch%2Ftoday%201' };
  db.data.set('offline', { session: who('person', 'per_b') });
  db.data.set('chat:msg_theirs', structuredClone(theirs));
  db.data.set('chat:msg_nothing', { id: 'msg_nothing', note: 'no line' });
  await open(who('person', 'per_b'));
  await same(theirs);
  assert.deepEqual(db.data.get('chat:msg_nothing'), { id: 'msg_nothing', note: 'no line' });
});

test('neither a full device nor its recovery reclaims a legacy line', async () => {
  db.data.set('offline', { session: who('person', 'per_a') });
  for (const full of [true, false]) {
    db.full = full;
    await open(who('person', 'per_a'));
    for (const line of LINES) await same(line);
  }
});

test('a late read never rewrites another window’s deletion or refusal', async () => {
  db.data.set('offline', { session: who('person', 'per_a') });
  const refused = { ...EARLIER, recordKey: 'composer:person:per_a:ch_earlier', refused: 'Not sent: this chat is gone.' };
  const pending = open(who('person', 'per_a'));
  db.data.delete('chat:msg_today');
  db.data.set('chat:msg_earlier', structuredClone(refused));
  await pending;
  await open(who('person', 'per_a'));
  assert.equal(row('msg_today'), undefined);
  await same(refused);
});
