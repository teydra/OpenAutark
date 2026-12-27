// Messages that went as old on one PC (src/runtime/chat/old-lines.ts) between linked PCs: each PC removes its own, tells nobody,
// and takes none of them back; the chat's time and a stored file keep in step.
// Owns: these assertions over the fake mesh. Never: what counts as old (chat/old-lines.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { removeOldLines, wentOld } from '../../../src/runtime/chat/old-lines.ts';
import { existsSync } from 'node:fs';
import { needBlob } from '../../../src/runtime/devices/sync/blobs.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { tempDir } from '../store/helpers.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { agent } from '../chat/harness.ts';
import { BEN, employee } from './ceo-net.ts';
import { link, makePc, Net, relink, settle, unitCalls, type Pc } from './sync-net.ts';

const DAY = 86_400_000;
const MARA = 'ag_mara';

function rig(t: TestContext) {
  const net = new Net();
  t.after(async () => {
    await settle();
    for (const pc of net.pcs.values()) { pc.detach(); pc.h.db.close(); }
  });
  const pc = (id: string, options?: Parameters<typeof makePc>[2]) => {
    const made = makePc(net, id, options);
    made.h.org.add(agent(MARA, 'Mara', { deviceId: 'dev_a' }));
    return made;
  };
  return { net, pc };
}
const settled = async () => { for (let i = 0; i < 3; i++) await settle(); };
/** A day passes on every PC. */
const pass = (net: Net, days: number) => { for (const pc of net.pcs.values()) pc.h.clock.advance(days * DAY); };
const say = (pc: Pc, chat: string, body: string, extra = {}) => pc.h.chats.send({ conversationId: chat, authorId: 'human', body, ...extra });
/** One line of the person on `pc` a day: "from" … "to". */
function daily(net: Net, pc: Pc, chat: string, from: number, to: number): void {
  for (let i = from; i <= to; i++) { pass(net, 1); say(pc, chat, String(i)); }
}
const bodies = (pc: Pc, chat: string) => pc.h.chats.messages(chat, { limit: 200 }).filter((m) => m.kind === 'text').map((m) => m.body);
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
const clean = (pc: Pc) => removeOldLines(pc.h.services);

test('a message removed as old on one PC stays on the other and does not come back, also not when it changes there', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  const first = say(a, chat, '0').id;
  daily(net, a, chat, 1, 45);
  await settled();
  assert.deepEqual(bodies(b, chat), numbers(0, 45));

  const sent = unitCalls(net, 'messages').length;
  await clean(a);
  await settled();
  assert.deepEqual(bodies(a, chat), numbers(15, 45));
  assert.deepEqual(bodies(b, chat), numbers(0, 45), 'the other PC works it out for itself');
  assert.equal(unitCalls(net, 'messages').length, sent, 'no PC is told');
  assert.ok(wentOld(a.h.db, first));

  relink(net);
  await settled();
  const told = a.h.of('message.created').length;
  b.h.db.run(`UPDATE messages SET body = 'changed there' WHERE id = ?`, [first]);
  b.sync.core.poke();
  await settled();
  assert.deepEqual(await a.sync.receive([await b.sync.core.itemOf('messages', first)], 'dev_b'), []);
  assert.deepEqual(bodies(a, chat), numbers(15, 45), 'passed over');
  assert.ok(wentOld(a.h.db, first));
  assert.equal(a.h.of('message.created').length, told, 'and nothing says it is new');
  say(b, chat, 'after it');
  await settled();
  assert.equal(bodies(a, chat).at(-1), 'after it', 'what comes behind it arrives');

  await clean(b);
  assert.deepEqual(bodies(b, chat), [...numbers(15, 45), 'after it']);
});

test('a PC that was away hears how far the person read, also when every message they read went as old on the other', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  const answers = (from: number, to: number) => { for (let i = from; i <= to; i++) { pass(net, 1); say(a, chat, String(i), { authorId: MARA, authorKind: 'agent' }); } };
  const read = (upTo: number) => a.h.chats.markRead(chat, 'human', a.h.chats.messages(chat, { limit: 200 }).find((m) => m.body === String(upTo))!.seq);
  const unread = () => [a, b].map((at) => at.h.chats.summary(chat).unread);
  await settled(); // what comes with the first link-up counts as read
  answers(1, 30);
  read(10);
  await settled();
  assert.deepEqual(unread(), [20, 20]);

  net.up = false;
  a.sync.core.offline(b.id);
  b.sync.core.offline(a.id);
  answers(31, 60);
  read(25);
  await clean(a);
  assert.deepEqual(bodies(a, chat), numbers(26, 60), 'nothing they read is left here');
  net.up = true;
  relink(net);
  await settled();
  assert.deepEqual(unread(), [35, 35]);
  await clean(b);
  assert.deepEqual(bodies(b, chat), numbers(26, 60), 'and the other PC removes them too');
  read(40);
  await settled();
  assert.deepEqual(unread(), [20, 20], 'a later mark counts as before');
});

test('a new PC gets what is left, past whole pages of lines that went', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a', { pageSize: 5 });
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  daily(net, a, chat, 1, 65);
  await clean(a);
  const c = pc('dev_c');
  c.h.clock.advance(65 * DAY);
  link(a, c);
  await settled();
  assert.deepEqual(bodies(c, chat), numbers(35, 65));
  say(a, chat, 'new');
  await settled();
  assert.equal(bodies(c, chat).at(-1), 'new');
});

test('a message this PC never had is taken, however old; the next run takes it with the rest', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  await settled();
  net.up = false;
  say(b, chat, 'written while away');
  daily(net, a, chat, 1, 45);
  await clean(a);
  net.up = true;
  relink(net);
  await settled();
  assert.deepEqual(bodies(a, chat).sort(), [...numbers(15, 45), 'written while away'].sort());
  assert.deepEqual(bodies(b, chat).sort(), [...numbers(15, 45), 'written while away'].sort(), 'what went in the meantime is not there to get');
  await clean(a);
  assert.deepEqual(bodies(a, chat), numbers(15, 45));
});

test('the time chosen last counts on both PCs, also against a newer change of the chat', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  await settled();
  net.up = false;
  pass(net, 1);
  const chosen = a.h.chats.update(chat, { settings: { keep: 'week' } }, 'human').settings;
  pass(net, 1);
  for (let i = 0; i < 5; i++) say(b, chat, `line ${i}`); // each raises the version of what B has
  b.h.chats.update(chat, { title: 'Garden' }, 'human');
  net.up = true;
  relink(net);
  await settled();
  for (const one of [a, b]) {
    const { title, settings } = one.h.chats.get(chat)!;
    assert.deepEqual([title, settings.keep, settings.keepSince], ['Garden', 'week', chosen.keepSince], one.id);
  }
  const calls = unitCalls(net, 'conversations').length;
  relink(net);
  await settled();
  assert.equal(unitCalls(net, 'conversations').length, calls, 'both have the same: nothing goes back and forth');
});

test('a PC can first open an attachment after its message expired on the only PC with the bytes', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  const store = (one: Pc) => {
    const temp = tempDir();
    const { db, clock, services } = one.h;
    const files = new Blobs({ db, clock, blobs: temp.dir, log: services.log });
    services.files = files;
    t.after(() => { files.cleanup.dispose(); temp.cleanup(); });
    return { files, paths: { ...services.paths, blobs: temp.dir } };
  };
  const here = store(a);
  const there = store(b);
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  const file = await here.files.put(new TextEncoder().encode('the plan'), 'plan.txt');
  const first = say(a, chat, 'open later', { attachments: [{ fileId: file.id, name: file.name, size: file.size, mime: file.mime }] });
  await settled();
  assert.ok(there.files.get(file.id), 'the file card arrived');
  assert.equal(existsSync(there.files.path(file.id)), false);
  net.up = false;
  daily(net, a, chat, 1, 45);
  await clean(a);
  await here.files.cleanup.idle();
  assert.ok(wentOld(a.h.db, first.id));
  net.up = true;
  relink(net);
  await settled();
  const line = b.h.chats.messages(chat, { limit: 100 }).find((m) => m.id === first.id);
  assert.equal(line?.attachments?.[0]?.fileId, file.id, 'the other PC still has the message');
  assert.ok(await needBlob({ ...b.h.services, ...there }, file.id));
  assert.equal(new TextDecoder().decode(await there.files.read(file.id)), 'the plan');
});

test('a file cleaned up on one PC stays on the other, and comes again when it is sent again', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  const plan = { id: 'f'.repeat(64), name: 'plan.pdf', mime: 'application/pdf', size: 1200 };
  new FileRepo(a.h.db).insert({ ...plan, createdAt: 5 });
  a.sync.core.poke();
  await settled();
  const here = (one: Pc) => Boolean(one.h.db.get('SELECT 1 FROM files WHERE id = ?', [plan.id]));
  assert.ok(here(b));

  a.h.db.run('DELETE FROM files WHERE id = ?', [plan.id]);
  a.sync.core.poke();
  relink(net);
  await settled();
  assert.ok(here(b), 'a message there may still show it');

  say(b, chat, 'The plan again', { attachments: [{ fileId: plan.id, name: plan.name, mime: plan.mime, size: plan.size }] });
  await settled();
  assert.equal(bodies(a, chat).at(-1), 'The plan again');
  assert.ok(here(a));
});

test('a chat with a colleague who reads on their own PC is cleaned on both', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const ben = pc('dev_ben');
  employee(net, a);
  link(a, ben, BEN);
  const chat = a.h.chats.create({ agentIds: [], people: [BEN], createdBy: 'human', title: 'With Ben' }).id;
  await settled(); // what is in a chat when somebody comes into it counts as read
  daily(net, a, chat, 1, 45);
  await settled();
  assert.deepEqual(bodies(ben, chat), numbers(1, 45));

  await clean(a);
  assert.deepEqual(bodies(a, chat), numbers(15, 45), 'he never read anything here, and that holds nothing');
  await clean(ben);
  assert.deepEqual(bodies(ben, chat), numbers(1, 45), 'on his own PC nothing goes that he has not read');
  ben.h.chats.markRead(chat, 'human', ben.h.chats.get(chat)!.lastSeq);
  await clean(ben);
  assert.deepEqual(bodies(ben, chat), numbers(15, 45));
  await settled();
  assert.deepEqual(bodies(a, chat), numbers(15, 45));
});
