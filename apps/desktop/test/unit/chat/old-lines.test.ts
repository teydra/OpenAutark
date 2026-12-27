// Messages older than their chat's time go once a day (src/runtime/chat/old-lines.ts, chat/keep.ts): what holds one back, what
// goes with it, and that what reads old messages still answers right without them.
// Owns: these assertions on one PC. Never: two PCs (devices/sync-old-lines.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oldRemoved, removeOldLines, startOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { RECLAIM_NS } from '../../../src/runtime/files/references.ts';
import { askTarget } from '../../../src/runtime/people/ask-target.ts';
import { ConversationRepo, OLD_READ } from '../../../src/runtime/chat/conversation-repo.ts';
import { OLD_GONE } from '../../../src/runtime/chat/lifecycle.ts';
import { PersonTokens } from '../../../src/runtime/people/tokens.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { peopleRig } from '../people/rig.ts';
import { rpcFixture, OWNER, TestClient } from '../rpc/s1-helpers.ts';
import { agent, harness, tick } from './harness.ts';

const DAY = 86_400_000;
const AVA = 'ag_ava';
const LENA = 'per_lena000001';
type H = ReturnType<typeof harness>;

function setup() {
  const h = harness();
  h.org.add(agent(AVA, 'Ava'));
  return h;
}
const chatWithAva = (h: H, settings?: Partial<ConversationSettings>) => h.chats.create({ agentIds: [AVA], createdBy: HUMAN_ID, ...(settings ? { settings } : {}) });
/** One line of the person a day, `n` times: "1", "2" … */
function daily(h: H, id: string, n: number): void {
  for (let i = 1; i <= n; i++) {
    h.clock.advance(DAY);
    h.chats.send({ conversationId: id, authorId: HUMAN_ID, body: String(i) });
  }
}
let runs = 0;
const answer = (h: H, id: string, body: string) => h.chats.postAgentMessage(id, AVA, `run_${++runs}`, { body, state: 'final' });
const readAll = (h: H, id: string) => h.chats.markRead(id, HUMAN_ID, h.chats.get(id)!.lastSeq);
const bodies = (h: H, id: string) => h.chats.messages(id, { limit: 200 }).filter((m) => m.kind === 'text').map((m) => m.body);
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

test('a new chat keeps a month: what is older goes, one event tells of it', async () => {
  const h = setup();
  const chat = chatWithAva(h);
  assert.equal(chat.settings.keep, 'month');
  assert.equal(chat.settings.keepSince, h.clock.now());
  daily(h, chat.id, 45);
  await removeOldLines(h.services);
  assert.deepEqual(bodies(h, chat.id), numbers(15, 45), 'line 15 is exactly 30 days old and stays');
  assert.deepEqual(h.of('messages.oldRemoved'), [{ conversationId: chat.id, chatRef: chat.chatRef, before: h.clock.now() - 30 * DAY }]);
  await removeOldLines(h.services);
  assert.equal(h.of('messages.oldRemoved').length, 1, 'nothing went, so nothing is told');
});

test('a week and a year', async () => {
  const h = setup();
  const week = chatWithAva(h, { keep: 'week' });
  daily(h, week.id, 20);
  const year = chatWithAva(h, { keep: 'year' });
  daily(h, year.id, 40);
  await removeOldLines(h.services);
  assert.equal(bodies(h, week.id).length, 10, 'quiet since 40 days: the last ten');
  assert.equal(bodies(h, year.id).length, 40);
});

test('the last ten a person sees stay, however old; quiet lines do not count', async () => {
  const h = setup();
  const chat = chatWithAva(h);
  daily(h, chat.id, 15);
  for (let i = 0; i < 12; i++) h.chats.send({ conversationId: chat.id, authorId: AVA, authorKind: 'agent', body: `quiet ${i}`, silent: true });
  h.clock.advance(300 * DAY);
  await removeOldLines(h.services);
  assert.deepEqual(bodies(h, chat.id).filter((body) => !body.startsWith('quiet')), numbers(6, 15));
});

test('an unread line stays, with everything after it, until it is read', async () => {
  const h = setup();
  const chat = chatWithAva(h);
  daily(h, chat.id, 5);
  readAll(h, chat.id);
  h.clock.advance(1);
  const unread = answer(h, chat.id, 'not read yet');
  for (let i = 0; i < 20; i++) { h.clock.advance(DAY); answer(h, chat.id, `later ${i}`); }
  h.clock.advance(60 * DAY);
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id).length, 21);
  assert.equal(h.chats.messages(chat.id).find((m) => m.kind === 'text')!.id, unread.id);
  readAll(h, chat.id);
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id).length, 10);
});

test('a person of the organisation holds a line only on the PC they read on', async () => {
  const h = setup();
  h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const chat = chatWithAva(h);
  h.db.run(`INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at) VALUES (?, ?, 'human', 'member', 0, 0)`, [chat.id, LENA]);
  daily(h, chat.id, 20);
  h.clock.advance(60 * DAY);
  new PersonTokens(h.db, h.clock).issue(LENA, 'Chrome');
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id).length, 20, 'she signs in here and has read nothing');
  h.db.run(`INSERT INTO users (n, ref, kind, added_at) VALUES (2, ?, 'human', 0)`, [LENA]);
  h.db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, n, user_n) VALUES ('dev_lena', 'Lena-PC', 'pc', 'home', 'fp', 7, 2)`);
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id).length, 10, 'she has her own PC: her mark here says nothing');
});

test('an open question holds its line and what came after it; once answered they go', async () => {
  const h = setup();
  const chat = chatWithAva(h);
  daily(h, chat.id, 5);
  h.clock.advance(1);
  const ask = answer(h, chat.id, 'Which one?');
  const [todo] = h.tasks.ingestBlocks(ask, [{ type: 'choice', question: 'Which film goes out first?', important: true, options: ['The garden', 'The house'], why: 'I cut the one you name today and send it on Friday.' }]);
  assert.ok(todo, 'the question is a to-do');
  daily(h, chat.id, 20);
  h.clock.advance(60 * DAY);
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id)[0], 'Which one?');
  assert.equal(bodies(h, chat.id).length, 21);
  h.db.run(`UPDATE tasks SET status = 'done' WHERE id = ?`, [todo.id]);
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id).length, 10);
});

test('nothing goes in a chat without a time, with "always", in the first day after a change, or in a task\'s room, open or done', async () => {
  const h = setup();
  const older = chatWithAva(h); // a chat from before the setting
  h.db.run(`UPDATE conversations SET settings = json_remove(settings, '$.keep', '$.keepSince') WHERE id = ?`, [older.id]);
  const always = chatWithAva(h, { keep: 'always' });
  const task = h.tasks.create({ title: 'Cut the film', assigneeKind: 'agent', assigneeId: AVA, createdBy: HUMAN_ID });
  const room = threadOf(h.services as never, task.id);
  for (const id of [older.id, always.id, room.id]) daily(h, id, 20);
  h.clock.advance(400 * DAY);
  await removeOldLines(h.services);
  for (const id of [older.id, always.id, room.id]) assert.equal(bodies(h, id).length, 20);

  h.chats.update(older.id, { settings: { keep: 'month' } }, HUMAN_ID);
  h.chats.update(room.id, { settings: { keep: 'week' } }, HUMAN_ID); // no screen offers it there
  h.db.run(`UPDATE tasks SET status = 'done' WHERE id = ?`, [task.id]);
  h.clock.advance(DAY - 1);
  await removeOldLines(h.services);
  assert.equal(bodies(h, older.id).length, 20, 'its first day');
  h.chats.update(older.id, { title: 'Films' }, HUMAN_ID);
  h.chats.update(older.id, { settings: { keep: 'month' } }, HUMAN_ID);
  h.clock.advance(1);
  await removeOldLines(h.services);
  assert.equal(bodies(h, older.id).length, 10, 'neither a new name nor the same time again starts the day anew');
  assert.equal(bodies(h, room.id).length, 20, 'the task is done and its room has a time: its history stays');
});

test('a caller cannot set when the time was chosen', () => {
  const h = setup();
  const chat = chatWithAva(h, { keep: 'week', keepSince: 5 });
  assert.equal(chat.settings.keepSince, h.clock.now());
  h.clock.advance(1000);
  assert.equal(h.chats.update(chat.id, { settings: { keepSince: 5 } }, HUMAN_ID).settings.keepSince, chat.settings.keepSince);
  assert.equal(h.chats.update(chat.id, { settings: { keep: 'decade' as never } }, HUMAN_ID).settings.keep, 'week');
  assert.equal(h.chats.update(chat.id, { settings: { keep: 'year' } }, HUMAN_ID).settings.keepSince, h.clock.now());
});

/** A chat with `n` read lines, one a millisecond, all two months old. */
function many(h: H, n: number) {
  const chat = chatWithAva(h);
  const lines = Array.from({ length: n }, (_, i) => { h.clock.advance(1); return h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: `line ${i}` }); });
  h.clock.advance(60 * DAY);
  const left = () => h.db.all<{ body: string }>('SELECT body FROM messages WHERE conversation_id = ? ORDER BY created_at, seq', [chat.id]).map((row) => row.body);
  return { chat, lines, left };
}

test('many lines go in portions; stopped between two, the next run finishes', async () => {
  const h = setup();
  const { lines, left } = many(h, 1210);
  let asked = 0;
  await removeOldLines(h.services, () => ++asked > 1);
  assert.equal(left().length, 710, 'one portion');
  await removeOldLines(h.services);
  assert.equal(left().length, 10);
  // A page drops exactly what each portion took.
  assert.deepEqual(h.of('messages.oldRemoved').map((event) => event.before), [lines[500], lines[1000], lines[1200]].map((line) => line!.createdAt));
});

test('an old line that arrives between two portions and is not read yet stays, and so does what came after it', async () => {
  const h = setup();
  const { chat, lines, left } = many(h, 800);
  const run = removeOldLines(h.services); // up to its first pause: one portion
  assert.equal(left().length, 300);
  const late = answer(h, chat.id, 'written offline two months ago');
  h.db.run('UPDATE messages SET created_at = ? WHERE id = ?', [lines[600]!.createdAt, late.id]);
  await run;
  assert.equal(left().length, 201);
  assert.ok(left().includes(late.body));
  assert.ok(h.of('messages.oldRemoved').every((event) => event.before <= lines[600]!.createdAt), 'no page drops it either');
});

test('a late catch-up cannot clear the new occupant of a chat number', async () => {
  const h = setup();
  const { chat } = many(h, 30);
  await removeOldLines(h.services);
  assert.ok(chat.chatRef);
  assert.equal(oldRemoved(h.db)[0]!.chatRef, chat.chatRef);
  h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', ['another', chat.id]);
  assert.deepEqual(oldRemoved(h.db), []);
});

test('the line a read mark stood on is noted for its chat, not for the new occupant of the number', async () => {
  const h = setup();
  const chat = chatWithAva(h);
  const lines = Array.from({ length: 30 }, (_, i) => { h.clock.advance(1); return answer(h, chat.id, `line ${i}`); });
  h.chats.markRead(chat.id, HUMAN_ID, lines[14]!.seq);
  h.clock.advance(60 * DAY);
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id)[0], 'line 15', 'every line read went');
  const mark = () => new ConversationRepo(h.db).syncMembers(chat.id).find((member) => member.member_id === HUMAN_ID)?.read_id;
  assert.equal(mark(), lines[14]!.id);
  h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', ['another', chat.id]);
  assert.equal(mark(), undefined);
});

test('what went is noted for a phone that was away: up to a line that came late, never less than before, and not for a deleted chat', async () => {
  const h = setup();
  const { chat, lines } = many(h, 30);
  assert.deepEqual(oldRemoved(h.db), []);
  await removeOldLines(h.services);
  const gone = [{ conversationId: chat.id, chatRef: chat.chatRef, before: lines[20]!.createdAt }];
  assert.deepEqual(oldRemoved(h.db), gone);
  const late = answer(h, chat.id, 'written offline two months ago');
  h.db.run('UPDATE messages SET created_at = ? WHERE id = ?', [lines[5]!.createdAt, late.id]);
  await removeOldLines(h.services);
  assert.deepEqual(oldRemoved(h.db), [{ conversationId: chat.id, chatRef: chat.chatRef, before: lines[5]!.createdAt }], 'it stands here, unread');
  readAll(h, chat.id);
  await removeOldLines(h.services);
  assert.equal(oldRemoved(h.db)[0]!.before >= gone[0]!.before, true);
  const notes = () => h.db.all<{ ns: string }>('SELECT ns FROM kv WHERE ns IN (?, ?) ORDER BY ns', [OLD_GONE, OLD_READ]).map((row) => row.ns);
  assert.deepEqual(notes(), [OLD_GONE, OLD_READ], 'the late line was the last one read');
  h.chats.remove(chat.id);
  assert.deepEqual([oldRemoved(h.db), notes()], [[], []]);
});

test('a person of the organisation sees the time of their chats and what went there, and nothing of the others', async (t) => {
  const r = peopleRig();
  t.after(r.cleanup);
  const anna = await r.join('Anna');
  const make = (people: string[]) => {
    const { id } = r.chats.create({ agentIds: ['ag_research'], people, createdBy: HUMAN_ID, settings: { keep: 'week' } });
    for (let i = 0; i < 12; i++) { r.clock.advance(1); r.chats.send({ conversationId: id, authorId: HUMAN_ID, body: `line ${i}` }); }
    r.chats.markRead(id, anna.person.id, r.chats.get(id)!.lastSeq);
    return id;
  };
  const [hers, other] = [make([anna.person.id]), make([])];
  r.clock.advance(60 * DAY);
  await removeOldLines(r.services);
  assert.deepEqual(oldRemoved(r.db).map((chat) => chat.conversationId).sort(), [hers, other].sort());
  assert.deepEqual((await anna.client.call<Array<{ conversationId: string }>>('chats.oldRemoved')).map((chat) => chat.conversationId), [hers]);
  assert.deepEqual((await anna.client.call<{ settings: ConversationSettings }>('chats.get', { id: hers })).settings, { keep: 'week' });
});

test('a chat set to keep everything between two portions keeps all that is left', async () => {
  const h = setup();
  const { chat, left } = many(h, 800);
  const run = removeOldLines(h.services);
  h.chats.update(chat.id, { settings: { keep: 'always' } }, HUMAN_ID);
  await run;
  assert.equal(left().length, 300);
});

test('expiry clears blocks and search, not a file a kept step of a finished run can still name', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent(AVA, 'Ava'));
  new Feed(f.db, () => f.clock.now()).watch(); // as the app does from its start on (devices/sync/service.ts)
  const chat = chatWithAva(f);
  const file = await f.services.files.put(new TextEncoder().encode('the plan'), 'plan.txt');
  const first = f.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'orchid', attachments: [{ fileId: file.id, name: 'plan.txt', mime: file.mime, size: file.size }] });
  f.db.run(`INSERT INTO kv (ns, key, value, updated_at) VALUES ('block_state', ?, '{}', 0), ('block_state', 'msg_other:0', '{}', 0)`, [`${first.id}:0`]);
  f.db.run("INSERT INTO runs (id, agent_id, trigger, status, ended_at) VALUES ('run_plan', ?, 'message', 'done', ?)", [AVA, f.clock.now()]);
  f.db.run("INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_plan', 'run_plan', 1, 'tool_call', 'files.read', ?, ?)",
    [JSON.stringify({ callId: 'plan', args: { file: file.id } }), f.clock.now()]);
  new KvRepo(f.db).set('fold', AVA + '|main', { at: f.clock.now(), keep: ['ri_plan'], hidden: [], rewritten: {} }, f.clock.now());
  daily(f, chat.id, 12);
  f.clock.advance(60 * DAY);
  const queued = () => f.db.all<{ key: string }>('SELECT key FROM kv WHERE ns = ?', [RECLAIM_NS]).map((row) => row.key);
  assert.deepEqual(queued(), []);
  await removeOldLines(f.services);
  assert.deepEqual(queued(), [], 'expiry never queues a stored file');
  const kept = f.db.get<{ id: string }>("SELECT json_extract(data, '$.args.file') AS id FROM run_items WHERE id = 'ri_plan'")!;
  assert.equal(new TextDecoder().decode(await f.services.files.read(kept.id)), 'the plan');
  assert.deepEqual(f.db.all<{ key: string }>(`SELECT key FROM kv WHERE ns = 'block_state'`).map((row) => row.key), ['msg_other:0']);
  assert.deepEqual(f.chats.search('orchid'), []);
  assert.equal(Number(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages_fts')!.n), 10);

  // A page that asks for what was before a line that went gets an answer; a line that never was stays an error.
  const owner = new TestClient(f.server, OWNER);
  assert.deepEqual(await owner.call('messages.list', { conversationId: chat.id, before: first.id }), []);
  await assert.rejects(owner.call('messages.list', { conversationId: chat.id, before: 'msg_never' }));
});

test('before a time is set, a person hears how many messages it would take', async (t) => {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent(AVA, 'Ava'));
  const owner = new TestClient(f.server, OWNER);
  const [big, small] = [260, 150].map((n) => {
    const { id } = chatWithAva(f); // a chat from before the setting
    f.db.run(`UPDATE conversations SET settings = json_remove(settings, '$.keep', '$.keepSince') WHERE id = ?`, [id]);
    daily(f, id, n);
    return id;
  }) as [string, string];
  const asked = (id: string, keep: string) => owner.call<{ count: number; offer: boolean }>('chats.oldLines', { id, keep });
  f.chats.send({ conversationId: small, authorId: AVA, authorKind: 'agent', body: 'quiet', silent: true });
  assert.deepEqual(await asked(small, 'month'), { count: 119, offer: false }, 'too few to ask about');
  assert.deepEqual(await asked(small, 'always'), { count: 0, offer: false });
  assert.deepEqual([(await asked(big, 'month')).offer, (await asked(big, 'month')).count], [true, 250], 'quiet for 150 days: all but the last ten');

  await assert.rejects(owner.call('chats.update', { id: big, settings: { keep: 'decade' } }));
  await assert.rejects(asked(big, 'decade'));
  await owner.call('chats.update', { id: big, settings: { keep: 'month' } });
  assert.equal(f.chats.get(big)!.settings.keep, 'month');
  assert.equal((await asked(big, 'month')).offer, false, 'asked once');
  f.clock.advance(DAY);
  const { count } = await asked(big, 'month');
  await removeOldLines(f.services);
  assert.deepEqual([count, bodies(f, big).length], [250, 10], 'as many went as it said');
});
test('the name of a chat stays when the line it came from is gone', async () => {
  const h = setup();
  const chat = chatWithAva(h);
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Plan the garden' });
  const named = h.chats.get(chat.id)!.title;
  assert.ok(named);
  h.clock.advance(1);
  for (let i = 0; i < 12; i++) answer(h, chat.id, `answer ${i}`);
  readAll(h, chat.id);
  h.clock.advance(60 * DAY);
  await removeOldLines(h.services);
  assert.equal(bodies(h, chat.id).includes('Plan the garden'), false);
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Thanks' });
  assert.equal(h.chats.get(chat.id)!.title, named);
});

test('an ask still goes to the only person in a chat when none of their lines is left', () => {
  const h = setup();
  h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [LENA]);
  const chat = chatWithAva(h);
  answer(h, chat.id, 'Which one?');
  const target = () => askTarget(h.db, chat.id, 99);
  assert.equal(target(), undefined, 'the owner alone');
  h.db.run(`INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at) VALUES (?, ?, 'human', 'member', 0, 0)`, [chat.id, LENA]);
  assert.equal(target(), undefined, 'the owner is in it too');
  h.db.run(`DELETE FROM members WHERE conversation_id = ? AND member_id = ?`, [chat.id, HUMAN_ID]);
  assert.equal(target(), LENA);
});

test('it looks ten minutes after the start and then every day, until it is ended', async () => {
  const h = setup();
  const chat = chatWithAva(h, { keep: 'week' });
  daily(h, chat.id, 20);
  h.clock.advance(60 * DAY);
  h.scheduler.start();
  const off = startOldLines(h.services);
  const fire = async () => { h.timers.fire(); for (let i = 0; i < 6; i++) await tick(); };
  h.clock.advance(9 * 60_000);
  await fire();
  assert.equal(bodies(h, chat.id).length, 20);
  h.clock.advance(60_000);
  await fire();
  assert.equal(bodies(h, chat.id).length, 10);
  for (let i = 0; i < 5; i++) h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: `new ${i}` });
  h.clock.advance(20 * DAY);
  await fire();
  assert.equal(bodies(h, chat.id).length, 10, 'the next day');
  off();
});
