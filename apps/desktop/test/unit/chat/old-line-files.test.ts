// The files of messages that went as old ones (src/runtime/chat/reclaim.ts noteOldLines/forgetOldLines): the note keeps them
// from the clean-up while another PC may still show the message, and lets go of them with the chat.
// Owns: these assertions on one PC with a real blob store. Never: two PCs (devices/sync-old-lines.test.ts), which messages
// count as old (old-lines.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { removeOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { NamedFiles } from '../../../src/runtime/files/named.ts';
import { OLD_LINE_FILES_NS, fileUses, firstUse } from '../../../src/runtime/files/references.ts';
import type { Blobs } from '../../../src/runtime/files/store.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { APP_FILES_NS } from '../../../src/runtime/tasks/app-files.ts';
import { str } from '../media/fixtures.ts';
import { mediaSetup } from '../media/setup.ts';

const DAY = 86_400_000;

function setup(t: TestContext) {
  const s = mediaSetup();
  const { cleanup } = s.h.services.files as unknown as Blobs;
  t.after(() => { cleanup.dispose(); s.temp.cleanup(); });
  const say = (chat: string, body: string) => s.h.chats.send({ conversationId: chat, authorId: 'human', body });
  return {
    ...s,
    say,
    /** 40 days pass and ten newer lines come: everything this chat held before goes as old. */
    async expire(chat: string, ...gone: string[]) {
      s.h.clock.advance(40 * DAY);
      for (let i = 0; i < 10; i++) say(chat, `later ${i}`);
      await removeOldLines(s.h.services);
      for (const id of gone) assert.equal(s.h.chats.message(id), undefined, 'the message went as an old one');
    },
    settle: async () => { await cleanup.idle(); await s.media.idle(); },
    there: (id: string) => existsSync(s.h.services.files.path(id)) && Boolean(s.h.services.files.get(id)),
    notes: () => new KvRepo(s.h.db).list(OLD_LINE_FILES_NS).map((row) => row.key),
  };
}

test('the file of an old message stays when the same file is deleted in another chat, and goes with its own chat', async (t) => {
  const s = setup(t);
  const file = await s.put(str('the plan'), 'plan.txt');
  s.attach(s.other.id, file); // this chat owns the library row
  const old = s.attach(s.chat.id, file);
  const plain = s.say(s.chat.id, 'no file here');
  await s.expire(s.chat.id, old.id, plain.id);
  assert.deepEqual(s.notes(), [old.id], 'only a message with files leaves a note');

  s.h.chats.remove(s.other.id);
  await s.settle();
  assert.ok(s.there(file.id), 'another PC may still show the old message');
  assert.equal(s.media.get(file.id)?.conversationId, s.chat.id, 'the library row moved to the chat of the old message');

  s.h.chats.remove(s.chat.id);
  await s.settle();
  assert.deepEqual(s.notes(), []);
  assert.equal(s.there(file.id), false, 'nothing holds it any more');
  assert.equal(s.media.get(file.id), undefined);
});

test('a file an old message only names in its text is kept like a link, and its chat does not take it along', async (t) => {
  const s = setup(t);
  const file = await s.put(str('report data'), 'data.txt');
  const shown = s.attach(s.other.id, file);
  const old = s.say(s.chat.id, `Report: see ${file.id}, not ${'d'.repeat(64)}`);
  await s.expire(s.chat.id, old.id);
  assert.deepEqual(new KvRepo(s.h.db).get(OLD_LINE_FILES_NS, old.id), { chat: s.chat.chatRef, files: [], named: [file.id] });

  s.h.chats.removeMessage(shown.id, 'human');
  await s.settle();
  assert.ok(s.there(file.id), 'the link on the other PC still works');
});

test('what a mini-app of an old message took goes with the chat', async (t) => {
  const s = setup(t);
  const take = await s.put(str('a recording'), 'take.webm');
  const old = s.say(s.chat.id, 'the mini-app');
  new KvRepo(s.h.db).set(APP_FILES_NS, `${old.id}:0`, { ids: [take.id], bytes: take.size }, s.h.clock.now());
  await s.expire(s.chat.id, old.id);
  assert.equal(new KvRepo(s.h.db).get(APP_FILES_NS, `${old.id}:0`), undefined);
  assert.deepEqual(firstUse(s.h.db, take.id), { kind: 'message', conversationId: s.chat.id });

  s.h.chats.remove(s.chat.id);
  await s.settle();
  assert.equal(s.there(take.id), false);
});

test('an old message refuses no media.delete and is no use a person is shown; a file it holds is not named as going along', async (t) => {
  const s = setup(t);
  const [file, held] = [await s.put(str('photo'), 'photo.txt'), await s.put(str('second photo'), 'second.txt')];
  const old = s.attach(s.chat.id, file, held);
  await s.expire(s.chat.id, old.id);
  assert.deepEqual(fileUses(s.h.db, file.id), { messages: [], other: [] });

  const both = s.attach(s.other.id, file, held);
  assert.equal(s.media.uses(file.id).alongside, undefined, 'the clean-up would not remove the second one');
  await s.media.delete(file.id, { messageIds: [both.id] });
  await s.settle();
  assert.equal(s.there(file.id), false, 'the person deleted it');
  assert.ok(s.there(held.id));
});

test('the clean-up of unused data reads the note as a name of the file, until the note goes', async (t) => {
  const s = setup(t);
  const file = await s.put(str('the plan'), 'plan.txt');
  const old = s.attach(s.chat.id, file);
  await s.expire(s.chat.id, old.id);
  const names = async () => {
    const named = new NamedFiles(s.h.db, path.join(s.temp.dir, 'settings.json'));
    assert.equal(await named.read({ now: () => 0 }, 1, async () => {}), true);
    const has = named.has(file.id);
    await named.close(async () => {});
    return has;
  };
  assert.equal(await names(), true);
  s.h.chats.remove(s.chat.id);
  await s.settle();
  assert.equal(await names(), false);
});
