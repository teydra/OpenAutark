// A chat number is not proof of identity. Old drafts have no proof; a bound draft follows its chat
// through a number swap, but must never become the next occupant's draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { goesAgain } from '../../../src/runtime/devices/sync/chat-ref.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { firstUse } from '../../../src/runtime/files/references.ts';
import { restamp } from '../../../src/runtime/numbers/restamp.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { chatRefOf } from '../../../src/shared/model/chat-ref.ts';
import { T } from './rig.ts';

const left = '1.1.1', right = '1.2.1';
const attachment = (digit: string, name: string) => ({ fileId: digit.repeat(64), name, mime: 'text/plain', size: 12 });

function swap(db: Db) {
  db.tx(() => restamp(db, new Map(), new Map([[1, 2], [2, 1]])));
}

test('158 → 159: a draft stays with its chat, one older than the chat is held whole, and the sync versions stay', (t) => {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db, { until: 158 });
  const feed = new Feed(db, () => T);
  for (const id of [left, right]) {
    db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES (?, 'Same', 'human', ?, ?)`, [id, T, T]);
    feed.put('conversations', id, { l: 17, at: T, by: 'other-pc', h: 'before' });
  }
  const versions = feed.of('conversations');
  assert.equal(versions.length, 2);
  const file = attachment('a', '~1.1.1');
  const old = { text: '  not sent\n', attachments: JSON.stringify([file]), updated_at: T - 1, secret_ids: '["old-ref"]' };
  const own = { text: '  its own\n', attachments: [attachment('b', '~1.2.1')] };
  db.run(`INSERT INTO drafts (conversation_id, text, attachments, updated_at, secret_ids) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)`,
    [left, old.text, old.attachments, old.updated_at, old.secret_ids, right, own.text, JSON.stringify(own.attachments), T, '["own-ref"]']);

  assert.equal(migrate(db, { until: 159 }).from, 158);
  feed.watch();
  const replay = feed.of('conversations');
  assert.ok(replay.every((line) => line.seq > versions.at(-1)!.seq));
  assert.deepEqual(replay.map(({ seq: _seq, ...version }) => version), versions.map(({ seq: _seq, ...version }) => version));
  assert.deepEqual([...replay, ...versions].map((line) => goesAgain(db, line)), [true, true, false, false], 'also to the PC that wrote them, and only these lines');
  const chats = new ConversationRepo(db);
  const a = chats.get(left)?.chatRef, b = chats.get(right)?.chatRef;
  assert.deepEqual([a, b], [chatRefOf(left, T), chatRefOf(right, T)], 'every device derives the same ones');
  assert.equal(chats.draft(left), undefined);
  assert.deepEqual([...chats.drafts([left, right]).keys()], [right]);
  const drafted = (id: string) => { const row = db.get('SELECT text, attachments, chat_ref, secret_ids FROM drafts WHERE conversation_id = ?', [id]); return row && { ...row }; };
  const kept = { text: own.text, attachments: JSON.stringify(own.attachments), chat_ref: b, secret_ids: '["own-ref"]' };
  assert.deepEqual(drafted(right), kept);
  assert.deepEqual(firstUse(db, file.fileId), { kind: 'draft' }, 'kept for recovery, not attributed to the chat');
  const held = () => db.all('SELECT * FROM held_drafts').map(row => ({ ...row }));
  assert.deepEqual(held(), [{ conversation_id: left, chat_ref: null, ...old }]);
  swap(db);
  assert.equal(chats.get(right)?.chatRef, a);
  assert.equal(chats.get(left)?.chatRef, b);
  assert.deepEqual(held(), [{ conversation_id: right, chat_ref: null, ...old }]);
  assert.deepEqual(drafted(left), kept, 'it moved along with its chat');
});

function saveAndSwap(path: string) {
  const db = new Db(path);
  function seed(id: string, next: string, key: string, name: string) {
    const chats = new ConversationRepo(db);
    chats.insert({ id, title: 'Same', titleNamed: true, createdBy: 'human', pinned: false, settings: {}, lastSeq: 1, createdAt: T, updatedAt: T });
    const chatRef = chats.get(id)?.chatRef;
    assert.ok(chatRef);
    const draft = { text: `  "${id}"\n`, attachments: [attachment(key, name)] };
    const secrets = [`ref-${key}`];
    chats.saveDraft(id, draft.text, draft.attachments, T, secrets, chatRef);
    const message: Message = {
      id: `msg_${key}`, conversationId: id, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', body: id,
      attachments: [attachment('f', name)], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef }, createdAt: T,
    };
    new MessageRepo(db).insert(message);
    return { next, chatRef, draft, secrets, message };
  }
  try {
    migrate(db);
    new Feed(db, () => T).watch();
    const a = seed(left, right, 'a', '1.1.1');
    const b = seed(right, left, 'b', '~1.1.1');
    assert.notEqual(a.chatRef, b.chatRef);
    swap(db);
    return [a, b] as const;
  } finally { db.close(); }
}

test('both numbers reused: drafts and sent lines follow their chats across a restart; a replacement inherits neither draft nor preview', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'wf-chat-ref-'));
  let reopened: Db | undefined;
  t.after(() => {
    reopened?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const path = join(dir, 'test.db');
  const before = saveAndSwap(path);

  reopened = new Db(path);
  migrate(reopened);
  const chats = new ConversationRepo(reopened);
  const messages = new MessageRepo(reopened);
  for (const { next, chatRef, draft, secrets, message } of before) {
    assert.equal(chats.get(next)?.chatRef, chatRef);
    assert.deepEqual(chats.draft(next), draft);
    assert.equal(chats.drafts([left, right]).get(next), draft.text);
    assert.equal(reopened.get<{ secret_ids: string }>('SELECT secret_ids FROM drafts WHERE conversation_id = ?', [next])?.secret_ids, JSON.stringify(secrets));
    assert.deepEqual(messages.get(message.id), { ...message, conversationId: next });
  }
  assert.equal(reopened.get('SELECT 1 FROM held_drafts'), undefined);
  const [a, b] = before;
  reopened.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', ['new-occupant', a.next]);
  assert.equal(chats.draft(a.next), undefined);
  assert.deepEqual(chats.drafts([left, right]), new Map([[b.next, b.draft.text]]));
  chats.saveDraft(a.next, 'new draft', [], T + 1, [], 'new-occupant');
  assert.equal(chats.draft(a.next)?.text, 'new draft');
  assert.deepEqual(reopened.all('SELECT * FROM held_drafts').map(row => ({ ...row })), [{
    conversation_id: a.next, chat_ref: a.chatRef, text: a.draft.text, attachments: JSON.stringify(a.draft.attachments),
    updated_at: T, secret_ids: JSON.stringify(a.secrets),
  }]);
});
