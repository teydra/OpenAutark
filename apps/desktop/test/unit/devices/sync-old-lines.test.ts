// Messages that went as old on one PC (src/runtime/chat/old-lines.ts) between linked PCs: each PC removes its own, tells nobody,
// and takes none of them back; the chat's time and a stored file keep in step.
// Owns: these assertions over the fake mesh. Never: what counts as old (chat/old-lines.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { OLD_GONE } from '../../../src/runtime/chat/lifecycle.ts';
import { removeOldLines, wentOld } from '../../../src/runtime/chat/old-lines.ts';
import { noteAgain, removedChat } from '../../../src/runtime/devices/sync/chat-ref.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { visionFile, visionPart } from '../../../src/runtime/media/vision-image.ts';
import { halves, SVG } from '../media/vision-image-fixture.ts';
import { needBlob } from '../../../src/runtime/devices/sync/blobs.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { tempDir } from '../store/helpers.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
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
/** A real blob store for one PC. */
function store(t: TestContext, one: Pc) {
  const temp = tempDir();
  const { db, clock, services } = one.h;
  const timers = new FakeTimers();
  const files = new Blobs({ db, clock, blobs: temp.dir, log: services.log, timers });
  services.files = files;
  t.after(() => { files.cleanup.dispose(); temp.cleanup(); });
  return { files, timers, paths: { ...services.paths, blobs: temp.dir, temp: temp.dir } };
}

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

for (const source of ['none', 'path', 'tool'] as const) test(`a PC can first open an attachment after expiry on the only PC with the bytes (conversion: ${source})`, async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  const here = store(t, a);
  const there = store(t, b);
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  const bytes = source === 'none' ? new TextEncoder().encode('the plan') : SVG;
  const file = await here.files.put(bytes, source === 'none' ? 'plan.txt' : 'plan.svg');
  const first = say(a, chat, 'open later', { attachments: [{ fileId: file.id, name: file.name, size: file.size, mime: file.mime }] });
  await settled();
  assert.ok(there.files.get(file.id), 'the file card arrived');
  assert.equal(existsSync(there.files.path(file.id)), false);
  net.up = false;
  daily(net, a, chat, 1, 45);
  await clean(a);
  await here.files.cleanup.idle();
  assert.ok(wentOld(a.h.db, first.id));
  const other = path.join(here.paths.temp, 'other.svg');
  if (source !== 'none') {
    const s = { ...a.h.services, ...here, host: { ...a.h.services.host, media: {
      keyframes: async () => { throw new Error('unused'); },
      image: async () => ({ data: halves(40, 20), mime: 'image/png' as const, width: 40, height: 20 }),
    } } };
    if (source === 'path') {
      writeFileSync(other, bytes);
      assert.ok((await visionFile(s, other, chat)).converted);
    } else {
      assert.equal((await visionPart(s, { mime: file.mime, dataBase64: Buffer.from(bytes).toString('base64') }, chat)).type, 'image');
    }
    await here.files.cleanup.idle();
    pass(net, 1);
    if (here.timers.only()) here.timers.fire();
    await here.files.cleanup.idle();
  }
  net.up = true;
  relink(net);
  await settled();
  const line = b.h.chats.messages(chat, { limit: 100 }).find((m) => m.id === first.id);
  assert.equal(line?.attachments?.[0]?.fileId, file.id, 'the other PC still has the message');
  const fetched = await needBlob({ ...b.h.services, ...there }, file.id);
  assert.deepEqual({
    row: !!here.files.get(file.id), stored: existsSync(here.files.path(file.id)),
    external: existsSync(other), fetched, opened: existsSync(there.files.path(file.id)),
  }, { row: true, stored: true, external: source === 'path', fetched: true, opened: true });
  assert.deepEqual(await there.files.read(file.id), bytes);
});

for (const way of ['message', 'chat', 'chat, by then under another reference,'] as const) test(`the file of a message that went as old here stays for the other PC, until the ${way} is deleted there`, async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  const here = store(t, a);
  const there = store(t, b);
  link(a, b);
  const [chat, second] = [1, 2].map(() => a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id);
  const file = await here.files.put(new TextEncoder().encode('the plan'), 'plan.txt');
  const attachments = [{ fileId: file.id, name: file.name, size: file.size, mime: file.mime }];
  const first = say(a, chat, 'the plan', { attachments });
  daily(net, a, chat, 1, 45);
  const again = say(a, second, 'the plan once more', { attachments });
  await settled();
  await clean(a);
  assert.ok(wentOld(a.h.db, first.id));
  pass(net, 1);
  if (way.startsWith('chat,')) {
    // B had updated later and worked out a reference of its own; of two company PCs the higher one stands.
    const [ref, line] = ['z_ff', b.sync.core.feed.get('conversations', chat)!];
    b.h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [ref, chat]);
    noteAgain(b.h.db, b.sync.core.feed, line, b.h.clock.now());
    const before = new KvRepo(a.h.db).get(OLD_GONE, a.h.chats.get(chat)!.chatRef!);
    relink(net);
    await settled();
    assert.equal(a.h.chats.get(chat)?.chatRef, ref);
    assert.ok(before);
    assert.equal(new KvRepo(a.h.db).get(OLD_GONE, ref), before, 'how far its old messages went is still known');
  }

  b.h.chats.removeMessage(again.id, 'human');
  await settled();
  await here.files.cleanup.idle();
  assert.equal(a.h.chats.message(again.id), undefined, 'the delete arrived');
  assert.ok(existsSync(here.files.path(file.id)), 'the other PC has the first message and not the bytes yet');
  assert.equal(await needBlob({ ...b.h.services, ...there }, file.id), true);

  if (way === 'message') b.h.chats.removeMessage(first.id, 'human');
  else b.h.chats.remove(chat);
  await settled();
  await here.files.cleanup.idle();
  assert.deepEqual([existsSync(here.files.path(file.id)), here.files.get(file.id)], [false, undefined], 'nobody needs it any more');
  relink(net);
  await settled();
  assert.equal(b.h.chats.message(first.id), undefined);
  assert.equal(a.h.chats.message(first.id), undefined);
});

test('each of several messages that went as old here lets go of its own file when it is deleted on the other PC, and only then', async (t) => {
  const { net, pc } = rig(t);
  const a = pc('dev_a');
  const b = pc('dev_b');
  const here = store(t, a);
  store(t, b);
  link(a, b);
  const chat = a.h.chats.create({ agentIds: [MARA], createdBy: 'human' }).id;
  const sent: Array<{ id: string; file: string }> = [];
  for (const name of ['one', 'two', 'three']) {
    const file = await here.files.put(new TextEncoder().encode(name), `${name}.txt`);
    sent.push({ id: say(a, chat, name, { attachments: [{ fileId: file.id, name: file.name, size: file.size, mime: file.mime }] }).id, file: file.id });
  }
  daily(net, a, chat, 1, 45);
  await settled();
  await clean(a);
  assert.ok(sent.every(({ id }) => wentOld(a.h.db, id)));
  const stored = async () => { await settled(); await here.files.cleanup.idle(); return sent.map(({ file }) => existsSync(here.files.path(file))); };

  // B wrote nothing since, so its Delete stands right above the version both had.
  net.up = false;
  b.h.chats.removeMessage(sent[2]!.id, 'human');
  const line = b.sync.core.feed.get('messages', sent[2]!.id)!;
  assert.ok(line.gone);
  await a.sync.receive([{ k: line.kind, id: line.id, l: line.l, at: line.at, by: line.by, s: null, ...removedChat(line), chatRef: 'c_another' }], 'dev_b');
  assert.deepEqual(await stored(), [true, true, true], 'the message of another chat under the same number');
  net.up = true;
  relink(net);
  assert.deepEqual(await stored(), [true, true, false]);
  b.h.chats.removeMessage(sent[1]!.id, 'human');
  assert.deepEqual(await stored(), [true, false, false]);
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
