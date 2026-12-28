// What an agent had read moves with it (src/runtime/agents/move-reads.ts). Its read mark is a number of its PC, and each PC counts
// the lines of a chat by itself. On a PC that joined while a line was unread, that line counted as read, so the agent never got
// it there; lines it had read on the old PC after the join counted as new.
// Two PCs with the real chain, sync and move (splits/two-pcs.ts).
// Owns: which lines are new to an agent after a move. Never: an engine, a real channel, parts that stay beyond their chat's mark.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { marksHere, readPages, readsOut, takeReads } from '../../../src/runtime/agents/move-reads.ts';
import { serveHandover } from '../../../src/runtime/agents/move.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { removeOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { saveRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import type { Ask } from '../../../src/runtime/devices/sync/serve.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { agent } from '../chat/harness.ts';
import { record } from '../devices/sync-net.ts';
import { TOM } from '../splits/stay-mail-rig.ts';
import { begun, done, readMark, twoPcs, type TwoPc } from '../splits/two-pcs.ts';

/** The lines of others after the agent's mark here: what its next turn in this chat is given as new. */
const unread = (pc: TwoPc, chat: string) => pc.w.db.all<{ body: string }>(
  "SELECT body FROM messages WHERE conversation_id = ? AND author_id <> ? AND kind = 'text' AND seq > ? ORDER BY seq", [chat, TOM, readMark(pc.w, chat)]).map((line) => line.body);

const quiet = { silent: true } as const;

/** Quiet lines of the person on this PC, a second apart by default; the agent reads them with the next one that is not quiet. */
function many(pc: TwoPc, chat: string, from: number, to: number, step = 1000): void {
  for (let n = from; n <= to; n++) { pc.w.clock.advance(step); pc.w.says(chat, `Line ${n}.`, quiet); }
}

/** The agent on PC a in a chat of its own with the person; `up: false`: PC b has not joined yet. */
async function daily(t: TestContext, up = true) {
  const two = twoPcs(t, done, up);
  const chat = two.a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Daily' }).id;
  await two.settle();
  const says = async (pc: TwoPc, body: string, more?: { silent: true }) => { pc.w.says(chat, body, more); await two.settle(); };
  return { two, a: two.a, b: two.b, chat, says };
}

test('a line it had not read when the new PC joined is still new to it there', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  await says(a, 'Old and read.');
  await says(a, 'The backups are full.', quiet);
  assert.deepEqual(unread(a, chat), ['The backups are full.'], 'the rig: not read on the old PC');
  await two.link(true);
  two.clear();
  two.move(b);
  await two.settle();
  await says(b, 'Are you there?');
  assert.deepEqual(two.heard('The backups are full.'), ['b main input']);
  assert.deepEqual(two.heard('Old and read.'), []);
});

test('what it read on the old PC after the join is not new to it on the next one, there and back', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  for (const body of ['First.', 'Second.', 'Third.']) await says(a, body);
  assert.deepEqual(unread(a, chat), [], 'the rig: all read on the old PC');
  two.move(b);
  await two.settle();
  assert.deepEqual(unread(b, chat), []);

  for (const body of ['Fourth.', 'Fifth.']) await says(b, body);
  two.move(a);
  await two.settle();
  assert.deepEqual(unread(a, chat), []);
});

test('the lines stand in another order on the new PC: none that was unread is lost', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  await two.link(false);
  await says(b, 'Written on the other PC.', quiet);
  await says(a, 'Written here.');
  await two.link(true);
  assert.deepEqual(unread(a, chat), ['Written on the other PC.'], 'the rig: the unread one came last here');
  two.clear();
  two.move(b);
  await two.settle();
  assert.deepEqual(unread(b, chat), [], 'the cursor stays past the one already answered');
  await says(b, 'What is next?');
  assert.deepEqual(two.heard('Written on the other PC.'), ['b main input']);
  await says(b, 'And then?');
  assert.deepEqual(two.heard('Written on the other PC.'), ['b main input']);
  assert.deepEqual(two.heard('Written here.'), [], 'the answered request never comes back');
});

test('a line only the new PC has is new to it', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  await says(a, 'Read.');
  two.wire.change = (answer) => { b.w.says(chat, 'Just written here.', quiet); return answer; };
  two.move(b);
  await two.settle();
  assert.deepEqual(unread(b, chat), ['Just written here.']);
});

test('more read lines than travel, and one of the newest there stands far earlier here: none is new again', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  many(a, chat, 1, 20);
  await two.settle();
  await two.link(false);
  many(b, chat, 1000, 1000);
  many(a, chat, 21, 150);
  await two.link(true);
  await says(a, 'And now?');
  assert.deepEqual(unread(a, chat), [], 'the rig: all read on the old PC');
  await says(a, 'Not read yet.', quiet);
  two.move(b);
  await two.settle();
  assert.deepEqual(unread(b, chat), ['Not read yet.']);
});

test('more read lines than travel, and an old one came to this PC behind newer ones: none is new again', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  many(a, chat, 1, 150);
  await says(a, 'And now?');
  const line = (pc: TwoPc, start: string) => pc.w.db.get<{ id: string; seq: number }>('SELECT id, seq FROM messages WHERE conversation_id = ? AND body LIKE ?', [chat, `${start}%`])!;
  a.w.chats.edit(line(a, 'Line 20').id, 'Line 20, changed.', 'human'); // it goes over with the newest rows
  // Reproduce an order left by a sync before chats went first. Today's first sync keeps even an edited line in place.
  const serve = a.handlers.get(PULL_METHOD)!;
  a.handlers.set(PULL_METHOD, async (params, from) => {
    const { chats: _unknown, chatsFirst: _too, ...ask } = params as Ask;
    return serve(ask, from);
  });
  (a.core as { pageSize: number }).pageSize = 40;
  await two.link(true);
  a.handlers.set(PULL_METHOD, serve);
  assert.ok(line(b, 'Line 20').seq > line(b, 'Line 40').seq, 'the rig: it stands behind newer ones here');
  assert.deepEqual(unread(a, chat), [], 'the rig: all read on the old PC');
  two.move(b);
  await two.settle();
  assert.deepEqual(unread(b, chat), []);
});

test('more read lines than travel, and an old one bears a time still to come: a line only the new PC has is new to it', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  const now = a.w.clock.now();
  a.w.clock.set(now + 86_400_000);
  await says(a, 'From a PC whose clock is a day ahead.');
  a.w.clock.set(now);
  many(a, chat, 1, 150);
  await says(a, 'And now?');
  two.wire.change = (answer) => { many(b, chat, 1000, 1000); return answer; };
  two.move(b);
  await two.settle();
  assert.deepEqual(unread(b, chat), ['Line 1000.']);
});

test('the old PC answers late: a line that counted as read here still reaches the agent, once', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  await says(a, 'Old and read.');
  await says(a, 'The backups are full.', quiet);
  await two.link(true);
  await two.link(false);
  two.move(b, b);
  await two.settle();
  await says(b, 'Are you there?');
  const mark = readMark(b.w, chat);
  assert.deepEqual(two.heard('The backups are full.'), [], 'the rig: it counted as read here');

  two.clear();
  await two.link(true);
  assert.ok(readMark(b.w, chat) >= mark, 'the agent has worked here: its mark never goes back');
  await says(b, 'And now?');
  assert.deepEqual(two.heard('The backups are full.'), ['b main input']);
  await says(b, 'And then?');
  assert.equal(two.heard('The backups are full.').length, 1);
  assert.deepEqual(two.heard('Old and read.'), []);
});

test('the old PC answers late and nothing was missed: no turn and no note', async (t) => {
  const { two, a, b, says } = await daily(t);
  await says(a, 'Read there.');
  await two.link(false);
  two.move(b, b);
  await two.settle();
  await says(b, 'Read here.');
  two.clear();
  await two.link(true);
  assert.equal(a.w.turns.length + b.w.turns.length, 0);
  await says(b, 'And now?');
  assert.deepEqual(two.heard('Read there.'), []);
});

test('the old PC answers late: a line meant for the agent starts a turn by itself, once', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  await says(a, 'Old and read.');
  two.think(async () => ({ hang: true }));
  two.hangs = true;
  await says(a, 'Please restart the server.'); // it works on that line as the new PC joins, and the move cuts it
  assert.deepEqual(two.heard('Please restart the server.'), ['a main input']);
  await two.link(true);
  await two.link(false);
  two.think(done);
  two.hangs = false;
  two.move(b, b);
  await two.settle();
  assert.deepEqual(two.got('Please restart the server.').filter((one) => one.pc === 'b'), [], 'the rig: it counted as read here');
  two.clear();
  await two.link(true);
  assert.deepEqual(two.heard('Please restart the server.'), ['b main input']);
});

test('the old PC answers late: what the agent read there is not new here any more', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  await says(a, 'Read there.');
  await two.link(false);
  two.move(b, b);
  await two.settle();
  assert.deepEqual(unread(b, chat), ['Read there.'], 'the rig: nobody told this PC yet');
  await two.link(true);
  assert.deepEqual(unread(b, chat), []);
});

test('late, a missed line starts a turn when it is meant for the agent; a quiet one waits for the next turn', async (t) => {
  const { two, a, chat, says } = await daily(t);
  await says(a, 'Please restart the server.');
  await says(a, 'The backups are full.', quiet);
  await says(a, 'Thanks.');
  const missed = async (body: string) => {
    two.clear();
    const { id } = a.w.chats.messages(chat, { limit: 100 }).find((line) => line.body === body)!;
    marksHere(a.w.services, TOM, 'dev_b');
    takeReads(a.w.services, TOM, [{ id: chat, read: [], unread: [id] }], { late: true, there: 'dev_b', placed: new Map() });
    await two.settle();
    return a.w.turns.length;
  };
  assert.equal(await missed('The backups are full.'), 0);
  await says(a, 'And now?');
  assert.deepEqual(two.heard('The backups are full.'), ['a main input']);
  assert.equal(await missed('Please restart the server.'), 1);
  assert.deepEqual(two.heard('Please restart the server.'), ['a main input']);
});

test('the old PC answers late: the chat of a part that stays is left to its place', async (t) => {
  const two = twoPcs(t, done, false);
  const chat = two.a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Reports' }).id;
  await two.settle();
  await begun(two, two.a, chat);
  await two.link(true); // the new PC joins: all of it counts as read there
  await two.link(false);
  two.move(two.b, two.b);
  await two.settle();
  const before = readMark(two.b.w, chat);
  const id = two.b.w.chats.messages(chat, { limit: 100 }).find((line) => line.body === 'Ten days of reports, please.')!.id;
  takeReads(two.b.w.services, TOM, [{ id: chat, read: [], unread: [id] }], { late: true, there: 'dev_a', placed: new Map([[chat, { splitId: 'spl_x', conversationId: chat, since: 0, rests: true, notes: [], main: [], owed: [], read: [], open: [] }]]) });
  assert.equal(readMark(two.b.w, chat), before);
  await two.settle();
  assert.deepEqual(two.heard('Ten days of reports, please.'), []);
});

test('old messages that went on the old PC are not new here; one it names as unread is', async (t) => {
  const { a, chat, says } = await daily(t);
  for (const body of ['Long ago.', 'Long ago, unread.', 'New.']) { await says(a, body); a.w.clock.advance(1000); }
  const lines = a.w.chats.messages(chat, { limit: 100 });
  const at = (body: string) => lines.find((line) => line.body === body)!;
  const gone = at('New.').createdAt;
  const take = (unread: string[]) => takeReads(a.w.services, TOM, [{ id: chat, read: [], unread, gone }], { late: false, there: 'dev_b', placed: new Map() });
  take([]);
  assert.deepEqual(unread(a, chat), ['New.']);
  take([at('Long ago, unread.').id]);
  assert.deepEqual(unread(a, chat), ['Long ago, unread.', 'New.']);
});

test('old messages that the old PC removed by itself do not come back as new on the next one, which still has them', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  a.w.chats.update(chat, { settings: { keep: 'week' } }, HUMAN_ID);
  const days = Array.from({ length: 20 }, (_, day) => `Day ${day + 1}.`);
  for (const body of days) { a.w.clock.advance(86_400_000); await says(a, body); }
  await says(a, 'Not read yet.', quiet);
  await removeOldLines(a.w.services);
  const has = (pc: TwoPc) => pc.w.chats.messages(chat, { limit: 100 }).some((line) => line.body === days[0]);
  assert.deepEqual([has(a), has(b)], [false, true], 'the rig: gone on the old PC alone');
  two.clear();
  two.move(b);
  await two.settle();
  assert.deepEqual(unread(b, chat), ['Not read yet.']);
  await says(b, 'Are you there?');
  assert.deepEqual([days.filter((body) => two.heard(body).length), two.heard('Not read yet.')], [[], ['b main input']]);
});

test("an employee's PC hears only of the chats its person is in, and of their lines since the person joined", async (t) => {
  const { two, a, chat, says } = await daily(t);
  await says(a, 'For the CEO.');
  const shared = a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Project' }).id;
  a.w.says(shared, 'Before Max came.');
  await two.settle();
  a.w.clock.advance(1000);
  a.w.db.run("INSERT INTO members (conversation_id, member_id, kind, role, joined_at, read_seq) VALUES (?, 'per_max', 'human', 'member', ?, 0)", [shared, a.w.clock.now()]);
  a.w.says(shared, 'Hello Max.');
  await two.settle();
  a.w.says(shared, 'Not read yet.', quiet);
  assert.deepEqual(readsOut(a.w.services, TOM).map((one) => one.id).sort(), [chat, shared].sort(), "a CEO's PC hears of all");

  await two.link(false); // the row changes on this PC only
  two.net.up = true;
  new DevicesRepo(a.w.db).upsert(record('dev_b', { personId: 'per_max' }));
  (a.w.org as { add(one: ReturnType<typeof agent>): unknown }).add(agent(TOM, 'Tom', { deviceId: 'dev_b' }));
  const { ok, reads } = await serveHandover(a.w.services, { agentId: TOM }, 'dev_b');
  const body = (id: string) => a.w.chats.message(id)!.body;
  assert.equal(ok, true);
  assert.deepEqual(reads?.map((one) => [one.id, one.read.map(body), one.unread.map(body)]), [[shared, ['Hello Max.'], ['Not read yet.']]]);
});

/** Unlike two.move, tell just one PC: the other can still be working through a partition. */
function tellMovedToB(pc: TwoPc): void {
  const moved = agent(TOM, 'Tom', { deviceId: 'dev_b' });
  (pc.w.org as { add(one: typeof moved): unknown }).add(moved);
  pc.w.bus.emit('agent.upserted', moved);
}

test('a chat made on the new PC while the old one was away is not given to the agent again', async (t) => {
  const { two, a, b, says } = await daily(t);
  await says(a, 'Read there.');
  await two.link(false);
  tellMovedToB(b);
  await two.settle();
  const fresh = b.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'New' }).id;
  b.w.says(fresh, 'Please restart the server.');
  await two.settle();
  assert.deepEqual(two.heard('Please restart the server.'), ['b main input'], 'the rig: read and answered on the new PC');
  two.clear();
  const off = a.core.onPulled(() => { off(); tellMovedToB(a); }); // the old PC hears of the move with the rows it pulls, the chat among them
  await two.link(true);
  assert.deepEqual(two.heard('Please restart the server.'), []);
  await says(b, 'And now?');
  assert.deepEqual(two.heard('Please restart the server.'), []);
});

test('the link breaks in the middle of the first sync and the agent moves then: a line it had not read still reaches it', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  many(a, chat, 1, 60);
  await says(a, 'And now?');
  await says(a, 'The backups are full.', quiet);
  (a.core as { pageSize: number }).pageSize = 10; // the PC serving the pages
  const pull = a.handlers.get(PULL_METHOD)!;
  let pages = 0;
  a.handlers.set(PULL_METHOD, async (params, from) => { if (++pages > 4) two.net.up = false; return pull(params, from); });
  await two.link(true);
  await two.link(false);
  const here = () => b.w.chats.messages(chat, { limit: 200 }).map((line) => line.body);
  assert.ok(here().length > 0 && !here().includes('The backups are full.'), `the rig: a part of the lines came (${here().length})`);
  two.move(b, b);
  await two.settle();
  a.w.clock.advance(1000);
  await says(a, 'A second alert after the move.', quiet);
  assert.deepEqual(unread(a, chat), ['The backups are full.', 'A second alert after the move.']);
  a.handlers.set(PULL_METHOD, pull);
  two.clear();
  await two.link(true);
  assert.ok(here().includes('A second alert after the move.'), 'the rig: all lines are here');
  assert.deepEqual(unread(b, chat), ['A second alert after the move.'], 'first sync passed the line from before the two were linked, not the one written after');
  await says(b, 'Are you there?');
  assert.deepEqual(two.heard('The backups are full.'), ['b main input']);
  assert.deepEqual(two.heard('A second alert after the move.'), ['b main input']);
  assert.deepEqual(two.heard('Line 30.'), []);
  await says(b, 'And now?');
  assert.equal(two.heard('A second alert after the move.').length, 1);
});

test('late, quiet lines missed in many chats all reach the agent with its next turn', async (t) => {
  const { two, a, b, says } = await daily(t, false);
  const chats = Array.from({ length: 8 }, (_, n) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: `Topic ${n}` }).id);
  await two.settle();
  for (const [n, id] of chats.entries()) {
    a.w.says(id, `Read in ${n}.`);
    await two.settle();
  }
  // A turn in another chat can take earlier quiet lines too. Send the batch after the last turn.
  for (const [n, id] of chats.entries()) a.w.says(id, `Quiet news ${n}.`, quiet);
  await two.settle();
  for (const [n, id] of chats.entries()) assert.deepEqual(unread(a, id), [`Quiet news ${n}.`]);
  await two.link(true);
  await two.link(false);
  two.move(b, b);
  await two.settle();
  two.clear();
  await two.link(true);
  assert.equal(b.w.turns.length, 0, 'none of them starts a turn');
  await says(b, 'And now?');
  assert.deepEqual(chats.map((_, n) => two.heard(`Quiet news ${n}.`)), chats.map(() => ['b main input']));
});

test('missed lines too long for one note: each chat is named with the place to read on from', async (t) => {
  const { two, a, says } = await daily(t);
  const chats = Array.from({ length: 12 }, (_, n) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: `Topic ${n}` }).id);
  await two.settle();
  const lines = chats.map((id) => Array.from({ length: 14 }, (_, n) => a.w.says(id, `${n} ${'long '.repeat(200)}`, quiet)));
  for (const id of chats) a.w.db.run('UPDATE members SET read_seq = (SELECT max(seq) FROM messages WHERE conversation_id = ?) WHERE conversation_id = ? AND member_id = ?', [id, id, TOM]);
  marksHere(a.w.services, TOM, 'dev_b');
  takeReads(a.w.services, TOM, chats.map((id, n) => ({ id, read: [], unread: lines[n]!.map((line) => line.id) })), { late: true, there: 'dev_b', placed: new Map() });
  await says(a, 'And now?');
  const input = a.w.turns.at(-1)!.input;
  for (const id of chats) assert.ok(input.includes(id), `chat ${id} is named`);
  assert.ok(input.includes('chat.read'));
  assert.ok(input.length < 12_000, `the turn stays short: ${input.length}`);
});

for (const late of [false, true]) {
  test(`one unread line stands before hundreds of read ones here${late ? ', and the old PC answers late' : ''}: it comes without them`, async (t) => {
    const { two, a, b, chat, says } = await daily(t);
    await two.link(false);
    await says(b, 'Written on the other PC.', quiet);
    many(a, chat, 1, 300);
    await says(a, 'And now?');
    await two.link(true);
    assert.deepEqual(unread(a, chat), ['Written on the other PC.'], 'the rig: the unread one came last there');
    if (late) await two.link(false);
    two.move(b, late ? b : undefined);
    await two.settle();
    if (late) await two.link(true);
    assert.deepEqual(unread(b, chat), []);
    two.clear();
    await says(b, 'Are you there?');
    assert.deepEqual(two.heard('Written on the other PC.'), ['b main input']);
    assert.deepEqual(two.heard('Line 100.'), []);
  });
}

test('more chats than one answer has room for: none is left out, and the marks are right in each', async (t) => {
  const { two, a, b, says } = await daily(t);
  const chats = Array.from({ length: 5 }, (_, n) => a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: `Topic ${n}` }).id);
  await two.settle();
  for (const id of chats) {
    many(a, id, 1, 8);
    a.w.clock.advance(1000);
    a.w.says(id, 'And now?');
    await two.settle();
    a.w.clock.advance(1000);
  }
  await says(a, 'Read.');
  a.w.says(chats[0]!, 'Not read yet.', quiet);
  await two.settle();
  assert.deepEqual(unread(a, chats[0]!), ['Not read yet.']);
  const small = () => readsOut(a.w.services, TOM, undefined, 12);
  assert.equal(small().length, 6);
  assert.ok(small().reduce((sum, one) => sum + one.read.length + one.unread.length, 0) <= 12);
  two.wire.change = (answer) => ({ ...answer, reads: small() });
  two.move(b);
  await two.settle();
  assert.deepEqual(chats.map((id) => unread(b, id)), [['Not read yet.'], [], [], [], []]);
});

test('late after a partition: recover a local line but not the order read before hundreds of other lines there', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  await says(a, 'Read there.');
  await two.link(false);
  tellMovedToB(b);
  await two.settle();
  b.w.clock.advance(1000);
  const local = b.w.says(chat, 'Only here.', quiet);
  a.w.clock.advance(1000);
  const order = a.w.says(chat, 'Order one cable.');
  await two.settle();
  assert.deepEqual(two.heard(order.body), ['a main input']);
  many(a, chat, 1, 250, 100); // no delayed quiet pickup during the partition
  await says(a, 'And now?');
  assert.deepEqual(unread(a, chat), [], 'the rig: A really read the backlog');
  tellMovedToB(a);
  await two.settle();
  two.clear();
  // A reverse pull can start automatically on a notice from B. Keep that direction offline until the answer.
  const serve = b.handlers.get(PULL_METHOD)!;
  b.handlers.set(PULL_METHOD, async () => { throw new Error('still offline in this direction'); });
  two.net.up = true;
  await b.core.pull(a.id);
  await two.settle();
  b.handlers.set(PULL_METHOD, serve);
  assert.ok(!a.w.chats.message(local.id), 'the rig: the local line was not in the answer, even as unread');
  const pages = two.wire.answers.map((answer) => (answer.reads as Array<{ read: string[] }>)[0]!.read);
  assert.ok(pages.length >= 3, 'read ids came over more than one continuation');
  assert.ok(!pages[0]!.includes(order.id) && pages.slice(1).some((ids) => ids.includes(order.id)));
  assert.equal(b.w.turns.length, 0, 'no repeat wake for the order');
  await says(b, 'Are you there?');
  assert.deepEqual(two.heard(local.body), ['b main input']);
  assert.deepEqual(two.heard(order.body), []);
  assert.deepEqual(two.heard('Line 1.'), []);
});

/** The agent moved to PC b, which joined while "The backups are full." was unread, and works there; what PC a knows never came. */
async function unheard(t: TestContext, linked: boolean, lines = 1) {
  const all = await daily(t, false);
  const { two, a, b, chat, says } = all;
  await says(a, 'Old and read.');
  await says(a, 'The backups are full.', quiet);
  await two.link(true);
  if (linked) two.wire.change = () => ({ ok: false }); else await two.link(false);
  two.move(b, linked ? undefined : b);
  await two.settle();
  many(b, chat, 1, lines - 1, 100); // finish before the delayed quiet pickup
  await says(b, 'Are you there?');
  assert.deepEqual(unread(b, chat), [], 'the rig: all of it counts as read there');
  assert.deepEqual(two.heard('The backups are full.'), [], 'the rig: the agent never got that line');
  delete two.wire.change;
  two.clear();
  return all;
}

test('back from a PC that never heard what it had read: the line it had not read is still new to it', async (t) => {
  const { two, a, b, chat, says } = await unheard(t, true);
  two.move(a);
  await two.settle();
  const [reads] = two.wire.answers.at(-1)!.reads as Array<{ read: string[]; unread: string[]; unsure?: number }>;
  assert.deepEqual(reads!.read.map((id) => b.w.chats.message(id)!.body), ['Are you there?'], 'it names only what the agent read there');
  assert.equal(typeof reads!.unsure, 'number');
  assert.deepEqual(unread(a, chat), []);
  await says(a, 'And now?');
  assert.deepEqual(two.heard('The backups are full.'), ['a main input']);
  assert.deepEqual(two.heard('Are you there?'), []);
  assert.deepEqual(two.heard('Old and read.'), []);
});

test('unsure after first sync: a request answered on A after B arrived must not run again on A', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  marksHere(b.w.services, TOM, a.id);
  a.w.clock.advance(1000);
  await says(a, 'Order one cable.');
  await says(a, 'Pending.', quiet);
  await two.link(true);
  assert.deepEqual(unread(b, chat), [], 'first sync automatically passed both lines');
  assert.deepEqual(unread(a, chat), ['Pending.']);
  const wire = readsOut(b.w.services, TOM);
  assert.deepEqual(wire[0]?.read, []);
  takeReads(a.w.services, TOM, wire, { late: false, there: b.id, placed: new Map() });
  assert.deepEqual(unread(a, chat), ['Pending.']);
});

test('even a long unsure reply cannot count an intervening A-only line as read', async (t) => {
  const { two, a, b, chat, says } = await unheard(t, false);
  a.w.clock.advance(100);
  const local = a.w.says(chat, 'Also only here.', quiet);
  await two.settle();
  many(b, chat, 1, 148, 100);
  await says(b, 'Any other news?');
  const wire = readsOut(b.w.services, TOM);
  assert.ok(wire[0]!.unsure! < local.createdAt && local.createdAt <= wire[0]!.since!, 'the rig: between arrival and the cut');
  const pages = await readPages(wire, async (page) => readsOut(b.w.services, TOM, undefined, undefined, page));
  assert.equal(pages?.get(chat)?.read.length, 50);
  // With the PCs still apart, return the agent to A before handing it B's answer by hand.
  two.move(a, a);
  await two.settle();
  takeReads(a.w.services, TOM, wire, { late: false, there: b.id, placed: new Map(), pages });
  assert.deepEqual(unread(a, chat), ['The backups are full.', local.body]);
  await says(a, 'And now?');
  assert.deepEqual(two.heard(local.body), ['a main input']);
});

test('back while the PCs are apart, after many lines on the other one: the unread line comes, the many do not', async (t) => {
  const { two, a, chat, says } = await unheard(t, false, 150);
  assert.deepEqual(unread(a, chat), ['The backups are full.']);
  two.move(a, a);
  await two.settle();
  await two.link(true);
  assert.ok(two.wire.answers.length >= 2, 'the read ids filled more than one page');
  assert.deepEqual(two.heard('The backups are full.'), [], 'a quiet line starts no turn');
  assert.deepEqual(unread(a, chat), [], 'the recovered line is behind the mark, so it needs a note');
  await says(a, 'And now?');
  assert.deepEqual(two.heard('The backups are full.'), ['a main input']);
  assert.deepEqual(two.heard('Line 100.'), []);
});

/** Whether this PC would answer that it does not know what the agent had read before it came. */
const unsure = (pc: TwoPc) => readsOut(pc.w.services, TOM).some((one) => one.unsure !== undefined);

test('a PC that heard only a guess passes it on as one, and one that heard all of it does not', async (t) => {
  const { two, a, b, says } = await unheard(t, true);
  two.move(a);
  await two.settle();
  assert.equal(unsure(a), true);
  await says(a, 'And now?');
  two.move(b);
  await two.settle();
  assert.equal(unsure(b), true);

  const sure = await daily(t);
  await sure.says(sure.a, 'Read.');
  sure.two.move(sure.b);
  await sure.two.settle();
  assert.equal(unsure(sure.b), false);
});

for (const [name, reads] of [
  ['an older release sends none', undefined], ['wrong values', [{ id: 7, read: 'x', unread: null }, null, 'x']], ['no list', { id: 'x' }],
  ['a bad id in an otherwise valid row', [{ id: 'x', read: [], unread: [7] }]],
  ['one bad row beside a good one', [{ id: 'x', read: [], unread: [] }, { id: 'y', read: [], unread: [], unsure: 'when' }]],
] as const) {
  test(`${name}: the move goes on, and the marks stay as they are`, async (t) => {
    const { two, a, b, chat, says } = await daily(t);
    await says(a, 'Read.');
    two.wire.change = ({ reads: _theirs, ...older }) => (reads === undefined ? older : { ...older, reads });
    const mark = readMark(b.w, chat);
    two.move(b);
    await two.settle();
    assert.equal(two.wire.answers.at(-1)?.ok, true);
    assert.equal(readMark(b.w, chat), mark);
    assert.equal(unsure(b), true, 'nothing told it what the agent had read');
  });
}

for (const kind of ['unaddressed group line', 'answer receipt', 'direct mention'] as const) {
  test(`late: ${kind} — only the explicit request wakes the agent`, async (t) => {
    const { two, a, chat } = await daily(t);
    if (kind !== 'answer receipt') {
      (a.w.org as { add(one: ReturnType<typeof agent>): unknown }).add(agent('ag_lead', 'Lead'));
      a.w.db.run("INSERT INTO members (conversation_id, member_id, kind, role, joined_at, read_seq) VALUES (?, 'ag_lead', 'agent', 'member', ?, 0)", [chat, a.w.clock.now()]);
    }
    const body = 'Which invoice should we use?';
    const line = a.w.says(chat, body, quiet);
    await two.settle();
    // A message in join history (no local routing). Even an answer receipt with a mention has its own delivery path.
    a.w.db.run('UPDATE messages SET kind = ?, silent = 0, mentions = ? WHERE id = ?',
      [kind === 'answer receipt' ? 'answer' : 'text', JSON.stringify(kind === 'unaddressed group line' ? [] : [TOM]), line.id]);
    a.w.chats.markRead(chat, TOM, line.seq);
    marksHere(a.w.services, TOM, 'dev_b');
    two.clear();
    takeReads(a.w.services, TOM, [{ id: chat, read: [], unread: [line.id] }], { late: true, there: 'dev_b', placed: new Map() });
    await two.settle();
    const turns = a.w.turns.filter((turn) => turn.agentId === TOM);
    assert.equal(turns.length, kind === 'direct mention' ? 1 : 0);
    if (kind === 'direct mention') assert.deepEqual(two.heard(body), ['a main input']);
  });
}

test('an empty answer from a current PC ends uncertainty', async (t) => {
  const { two, b } = await daily(t);
  two.move(b);
  await two.settle();
  assert.deepEqual(two.wire.answers.at(-1)?.reads, []);
  assert.equal(unsure(b), false);
});

test('immediately back after a failed hand-over: a stale low mark must not revive an answered request', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  await says(a, 'Order one cable.');
  await says(a, 'It must be blue.', quiet);
  assert.deepEqual(unread(a, chat), ['It must be blue.']);
  assert.deepEqual(unread(b, chat), ['Order one cable.', 'It must be blue.'], 'the rig: stale low mark');
  two.wire.change = () => ({ ok: false });
  two.move(b);
  await two.settle();
  two.clear();
  delete two.wire.change;
  two.move(a);
  await two.settle();
  const [answer] = two.wire.answers.at(-1)!.reads as Array<{ read: string[]; unread: string[]; unsure?: number }>;
  assert.deepEqual(answer?.read, []);
  assert.deepEqual(answer?.unread, []);
  assert.equal(typeof answer?.unsure, 'number');
  assert.deepEqual(unread(a, chat), ['It must be blue.']);
  await says(a, 'Are you there?');
  assert.deepEqual(two.heard('Order one cable.'), []);
  assert.deepEqual(two.heard('It must be blue.'), ['a main input']);

  two.move(b); // A heard only a guess, but knows the order was read before it first left
  await two.settle();
  assert.deepEqual(unread(b, chat), []);
  await says(b, 'What else do you need?');
  assert.deepEqual(two.heard('Order one cable.'), []);
  assert.deepEqual(two.heard('It must be blue.'), ['a main input']);
});

test('immediately back and away again after a failed hand-over: a stale high mark must not swallow a pending line', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  await says(a, 'Old and read.');
  await says(a, 'Pending.', quiet);
  await two.link(true);
  assert.deepEqual(unread(a, chat), ['Pending.']);
  assert.deepEqual(unread(b, chat), [], 'the rig: stale high mark');
  two.clear();
  two.wire.change = () => ({ ok: false });
  two.move(b);
  await two.settle();
  delete two.wire.change;
  two.move(a);
  await two.settle();
  assert.equal(unsure(a), true);
  assert.deepEqual(unread(a, chat), ['Pending.']);
  two.move(b);
  await two.settle();
  assert.equal(a.w.turns.length + b.w.turns.length, 0, 'no turn on either PC between moves');
  assert.deepEqual(unread(b, chat), ['Pending.']);
  await says(b, 'Are you there?');
  assert.deepEqual(two.heard('Pending.'), ['b main input']);
  await says(b, 'And now?');
  assert.deepEqual(two.heard('Pending.'), ['b main input']);
  two.move(a);
  await two.settle();
  await says(a, 'Back here?');
  assert.deepEqual(two.heard('Pending.'), ['b main input'], 'the turn on B really read it');
  assert.deepEqual(two.heard('Old and read.'), []);
});

test('while still owed a hand-over, pre-move lines synced later are not known unread either', async (t) => {
  const { two, a, b, chat, says } = await daily(t);
  await two.link(false);
  await says(a, 'Order one cable.');
  a.w.clock.advance(1000);
  two.move(b, b);
  await two.settle();
  two.wire.change = () => ({ ok: false });
  await two.link(true);
  assert.deepEqual(unread(b, chat), ['Order one cable.'], 'the rig: a stale mark and a line that came after the move');
  b.w.clock.advance(1000);
  await says(b, 'New on B.', quiet);
  const [row] = readsOut(b.w.services, TOM);
  assert.equal(typeof row?.unsure, 'number');
  assert.deepEqual(row?.unread.map((id) => b.w.chats.message(id)!.body), ['New on B.']);
});

test('a pending arrival saved by an older release keeps its marks and time', async (t) => {
  const { a, chat, says } = await daily(t);
  await says(a, 'Backups due.', quiet);
  const at = a.w.clock.now();
  new KvRepo(a.w.db).set('move.marks', TOM, { [chat]: 0 }, at);
  a.w.clock.advance(1000);
  await says(a, 'New after the move.', quiet);
  const [row] = readsOut(a.w.services, TOM);
  assert.equal(row?.unsure, at);
  assert.deepEqual(row?.unread.map((id) => a.w.chats.message(id)!.body), ['New after the move.']);
});

test('no departure backlog is guessed from a missing answer or a legacy read prefix', async (t) => {
  const { a, chat, says } = await daily(t);
  await says(a, 'Old and read.');
  const seq = readMark(a.w, chat);
  await says(a, 'Pending.', quiet);
  const kv = new KvRepo(a.w.db);
  const at = a.w.clock.now();
  kv.set('move.marks', `left:${TOM}`, { [chat]: { seq, last: seq + 1 } }, at);
  marksHere(a.w.services, TOM, 'dev_b');
  assert.deepEqual(readsOut(a.w.services, TOM)[0]?.unread, [], 'still waiting for the peer');
  kv.set('move.marks', `left:${TOM}`, { [chat]: seq }, at);
  takeReads(a.w.services, TOM, [{ id: chat, read: [], unread: [], unsure: at }], { late: false, there: 'dev_b', placed: new Map() });
  const [row] = readsOut(a.w.services, TOM);
  assert.deepEqual(row?.unread, []);
  assert.deepEqual(row?.read.map((id) => a.w.chats.message(id)!.body), ['Old and read.']);
});

test('a missing or repeated continuation cannot pass for a complete hand-over', async () => {
  const first = [{ id: 'chat', read: [], unread: ['one'], more: true }];
  for (const reply of [undefined, [], first, [{ id: 'another chat', read: [], unread: ['two'] }]]) {
    assert.equal(await readPages(first, async () => reply), undefined);
  }
  const read = [{ id: 'chat', read: ['one'], unread: [], since: 2, moreRead: true }];
  assert.equal(await readPages(read, async () => undefined, 1), undefined);
  assert.equal(await readPages(read, async () => read, 1), undefined);
  assert.deepEqual(await readPages(read, async () => assert.fail('no page needed before arrival'), 2), new Map());
});

for (const short of [false, true]) {
  test(`late: the request after ${short ? 'the last 20 ids of a full answer' : '500 quiet lines'} wakes the agent and reaches its input`, async (t) => {
    const { two, a, b, chat, says } = await daily(t, false);
    const n = short ? 20 : 500;
    for (let i = 1; i <= n; i++) a.w.says(chat, `Quiet ${i}.`, quiet);
    // Stand in for a routed line whose wake is gone. Nothing but the recovered request can start this turn.
    const request = a.w.says(chat, 'Please send the invoice.', quiet);
    a.w.db.run('UPDATE messages SET silent = 0 WHERE id = ?', [request.id]);
    await two.link(true);
    assert.deepEqual(unread(b, chat), [], 'the join treated even the request as history');
    await two.link(false);
    two.move(b, b);
    await two.settle();
    two.clear();
    if (short) two.wire.change = (answer) => {
      delete two.wire.change;
      return { ...answer, reads: readsOut(a.w.services, TOM, undefined, 0) };
    };
    await two.link(true);
    assert.ok(two.wire.answers.some((answer) => (answer.reads as Array<{ more?: boolean }> | undefined)?.some((row) => row.more)));
    assert.deepEqual(two.heard('Please send the invoice.'), ['b main input']);
    assert.ok(b.w.turns.at(-1)!.input.includes('chat.read'));
    assert.ok(b.w.turns.at(-1)!.input.includes(`(${n + 1 - 10})`), 'the number left out includes every page');
    await says(b, 'Anything else?');
    assert.deepEqual(two.heard('Please send the invoice.'), ['b main input']);
  });
}

test('a later move to an employee never carries a missed-line note from an earlier CEO move', async (t) => {
  const { two, a, b, chat, says } = await daily(t, false);
  await says(a, 'CEO news only.', quiet);
  const shared = a.w.chats.create({ agentIds: [TOM], createdBy: 'human', title: 'Project' }).id;
  const before = a.w.says(shared, 'Private until Max joins.', quiet);
  await two.link(true);
  await two.link(false);
  two.move(b, b);
  await two.settle();
  await two.link(true); // late: both messages are now waiting together in one note
  assert.equal(b.w.turns.length, 0);
  two.move(a);
  await two.settle();
  const through = JSON.stringify(two.wire.answers.at(-1)?.notes ?? []);
  assert.match(through, /CEO news only/);
  assert.match(through, /Private until Max joins/);
  await two.link(false);
  a.w.clock.advance(1000);
  a.w.db.run("INSERT INTO members (conversation_id, member_id, kind, role, joined_at, read_seq) VALUES (?, 'per_max', 'human', 'member', ?, 0)", [shared, a.w.clock.now()]);
  const visible = a.w.says(shared, 'Welcome Max.', quiet);
  saveRepairNotes(a.w.services, TOM, 'main', [
    'Lines in chat private I had not read on A before I moved here; they counted as read on this PC, so no turn gave them to me:\nCEO news only.',
    'A block was not posted.',
  ]);
  two.net.up = true;
  new DevicesRepo(a.w.db).upsert(record('dev_b', { personId: 'per_max' }));
  (a.w.org as { add(one: ReturnType<typeof agent>): unknown }).add(agent(TOM, 'Tom', { deviceId: 'dev_b' }));
  const answer = await serveHandover(a.w.services, { agentId: TOM }, 'dev_b');
  assert.deepEqual(answer.notes, ['A block was not posted.']);
  assert.deepEqual(answer.reads?.map((row) => [row.id, row.unread]), [[shared, [visible.id]]]);
  assert.doesNotMatch(JSON.stringify(answer), /CEO news only|Private until Max joins/);
  assert.deepEqual(answer.reads?.map((row) => row.read), [[]]);
  const page = await serveHandover(a.w.services, { agentId: TOM, page: { id: shared, after: before.id } }, 'dev_b');
  assert.deepEqual(page.reads, [], 'a continuation cannot name hidden history either');
  const older = await serveHandover(a.w.services, { agentId: TOM, page: { id: shared, newer: -1 } }, 'dev_b');
  assert.deepEqual(older.reads, [], 'an explicit read page cannot reach before the employee joined');
});
