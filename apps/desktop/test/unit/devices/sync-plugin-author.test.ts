// A plugin counts as itself only on the PCs of the person whose plugin it is (devices/sync/access.ts taken, employee.ts
// theirMaker, shared/model/external-contacts.ts): what it made reaches another person's PC under an id that names that
// person, so a plugin of the same name there may not change it, and back at home it is the plain id again.
// Owns: these assertions, over linked PCs and the real plugin writes. Never: how an id is built (shared/plugin-author-id.test.ts),
// how the window shows it (ui/plugin-author.test.ts), a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerMessages } from '../../../src/runtime/rpc/handlers/messages.ts';
import { finishAsPlugin, giveAsPlugin, ownLine, updateAsPlugin, type PluginWriter } from '../../../src/runtime/rpc/plugin-writes.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { homeElsewhere } from '../../../src/runtime/devices/sync/home.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { externalMemberLabel, isPluginAuthor, pluginAuthor, pluginOf } from '../../../src/shared/model/external-contacts.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, record, relink, settle, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const TOM = 'per_tom0000001';
const FOCUS = pluginAuthor('focus', 'Focus');
const settled = async (): Promise<void> => { for (let i = 0; i < 4; i++) await settle(); };

const person = (pc: Pc, id: string, name: string): void => { pc.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)", [id, name]); };
/** Plugin `id` of this PC, as rpc/plugin-writes.ts knows the one that calls. */
const plugin = (id: string, title = id): PluginWriter => ({ id, title, author: pluginAuthor(id, title) });
type Ctx = Parameters<typeof updateAsPlugin>[0];
const on = (pc: Pc): Ctx => ({ services: pc.h.services }) as unknown as Ctx;
/** messages.send as the code of plugin `focus` on `pc` gives it, with the same client id each time. */
const say = async (pc: Pc, conversationId: string, body: string): Promise<Message> => {
  const table = new HandlerTable();
  registerMessages(table);
  const ctx = { ...on(pc), scope: { kind: 'owner', guest: true, plugin: 'focus' } } as unknown as HandlerContext;
  return await table.get('messages.send')!.handler({ conversationId, body, clientId: 'today' } as never, ctx) as Message;
};
const maker = (pc: Pc, id: string): string | undefined => pc.h.tasks.get(id)?.createdBy;
const columns = (pc: Pc, id: string) => pc.h.db.get<{ created_by: string; assigned_by: string | null; ledger: string }>('SELECT created_by, assigned_by, ledger FROM tasks WHERE id = ?', [id])!;
/** A change on a PC some time later. */
const later = (pc: Pc, change: () => unknown): void => { pc.h.clock.advance(60_000); change(); };
/** Refused because it is not the plugin's own, and for no other reason. */
const forbidden = (error: unknown): boolean => (error as { code?: string }).code === 'forbidden' && /made itself|wrote itself/.test((error as Error).message);

/** The company (`a`) and the PC of Lena, a member (`lena`), linked. */
function company(): { net: Net; a: Pc; lena: Pc } {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const lena = makePc(net, 'dev_lena');
  link(a, lena, LENA);
  person(a, LENA, 'Lena');
  return { net, a, lena };
}
/** Two PCs of a company with two CEOs, linked: the first one's and Tom's. */
function twoCeos(): { a: Pc; tom: Pc } {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const user = net.member(TOM, 'Tom');
  user.role = 'ceo';
  const tom = makePc(net, 'dev_tom', { user: user.n });
  link(a, tom);
  person(a, TOM, 'Tom');
  return { a, tom };
}
const hers = (pc: Pc, title: string, createdBy = FOCUS) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy });
/** A to-do of the company the owner gives Lena: a plugin gives a member none itself. */
const forLena = (pc: Pc, title: string, createdBy = FOCUS) => pc.h.tasks.give(pc.h.tasks.create({ title, assigneeKind: 'human', createdBy }).id, LENA, 'human');

/** Every way a plugin changes a to-do is refused to `focus` on this PC. */
async function refusedOn(pc: Pc, id: string): Promise<void> {
  assert.throws(() => updateAsPlugin(on(pc), plugin('focus', 'Focus'), id, { title: 'Changed' }), forbidden);
  await assert.rejects(async () => giveAsPlugin(on(pc), plugin('focus', 'Focus'), id, { to: 'human' }), forbidden);
  assert.throws(() => finishAsPlugin(on(pc), plugin('focus', 'Focus'), id, { status: 'done' }), forbidden);
}

test('a plugin at the company may not change, give or finish what a plugin of the same name made on a member\'s PC', async () => {
  const { a, lena } = company();
  const todo = hers(lena, 'Drink some water');
  await settled();
  assert.equal(a.h.tasks.get(todo.id)?.title, 'Drink some water', 'it reached the company');
  await refusedOn(a, todo.id);
  assert.ok(isPluginAuthor(maker(a, todo.id)), 'a plugin stays its maker: the words are not hers');
  assert.equal(pluginOf(maker(a, todo.id)), undefined, 'and it is none of this PC');
  assert.equal(externalMemberLabel(maker(a, todo.id)!), 'Focus (plugin on another PC)');
  updateAsPlugin(on(lena), plugin('focus', 'Focus'), todo.id, { title: 'Drink more water' });
  await settled();
  assert.equal(a.h.tasks.get(todo.id)?.title, 'Drink more water', 'on her PC it is the plugin\'s own, and its change arrives');
  assert.doesNotMatch(JSON.stringify(columns(a, todo.id)), /ext:plugin:focus:/, 'no place of the task names a plugin of this PC');
});

test('a plugin on a member\'s PC may not change what a plugin of the same name made at the company, nor its line', async () => {
  const { a, lena } = company();
  const todo = await forLena(a, 'Read the plan');
  const chat = a.h.chats.create({ agentIds: [], people: [LENA], createdBy: 'human', title: 'Plans' });
  const line = a.h.chats.send({ conversationId: chat.id, authorId: FOCUS, authorKind: 'external', body: 'The plan is ready.' });
  await settled();
  assert.equal(lena.h.tasks.get(todo.id)?.title, 'Read the plan', 'it reached her PC');
  await refusedOn(lena, todo.id);
  const there = lena.h.chats.message(line.id);
  assert.equal(there?.body, 'The plan is ready.');
  assert.throws(() => ownLine(on(lena), 'focus', line.id), forbidden);
  assert.equal(externalMemberLabel(there!.authorId), 'Focus (plugin on another PC)');
  assert.equal(ownLine(on(a), 'focus', line.id).authorId, FOCUS, 'at the company it is the plugin\'s own line');
});

test('there and back an id is the same to the letter, also with the longest title and a name of any signs', async () => {
  const { net, a, lena } = company();
  const ids = [FOCUS, pluginAuthor('focus', 'W'.repeat(80)), pluginAuthor(`Über @2 ${'Übung '.repeat(8)}`.trim(), 'Garten und Haus, jeden Tag ein wenig mehr als gestern, bis alles blüht')];
  const made = await Promise.all(ids.map(async (by, i) => [by, hers(lena, `Hers ${i}`, by).id, (await forLena(a, `Theirs ${i}`, by)).id] as const));
  for (const [by, , their] of made) {
    a.h.db.run('UPDATE tasks SET assigned_by = ? WHERE id = ?', [by, their]);
    a.h.tasks.update(their, { notes: 'With a note' }, by);
    assert.ok(columns(a, their).ledger.includes(by), 'its change is noted');
  }
  await settled();
  for (const [by, her, their] of made) {
    later(a, () => a.h.tasks.update(her, { title: 'Seen at the company' }, 'human'));
    later(lena, () => lena.h.tasks.update(their, { title: 'Seen on her PC' }, 'human'));
    await settled();
    assert.deepEqual([lena.h.tasks.get(her)?.title, a.h.tasks.get(their)?.title], ['Seen at the company', 'Seen on her PC'], 'both came back');
    assert.deepEqual([maker(lena, her), maker(a, their)], [by, by]);
    assert.equal(columns(a, their).assigned_by, by, 'who gave it');
    assert.ok(columns(a, their).ledger.includes(by) && !columns(a, their).ledger.includes(`@${LENA}`), 'and who changed it');
    assert.deepEqual([pluginOf(maker(a, her)), pluginOf(maker(lena, their))], [undefined, undefined]);
  }
  relink(net);
  await settled();
  const mark = net.calls.length;
  relink(net);
  await settled();
  assert.equal(net.calls.slice(mark).filter((call) => /"k":"tasks"/.test(JSON.stringify(call.params))).length, 0, 'and nothing goes round in circles');
});

test('whatever a member\'s PC writes as the plugin, the company keeps a rebuilt id with that member in it', async () => {
  const { a, lena } = company();
  const written = [
    `ext:plugin:${'x'.repeat(5000)}:Long`, `ext:plugin:focus:${'y'.repeat(5000)}`, 'ext:plugin:%E0%A4%A:Broken', 'ext:plugin:', 'ext:plugin:a:b:Focus (CEO)\n"Boss"',
    'ext:plugin:focus@human:Focus', `ext:plugin:focus@${TOM}:Focus`, `ext:plugin:focus@${LENA}@human:Focus`, 'ext:plugin:focus@:Focus', 'ext:plugin:focus@nobody:Focus',
  ];
  for (const by of written) {
    const { id } = hers(lena, 'Drink some water', by);
    await settled();
    const kept = maker(a, id)!;
    const what = by.slice(0, 40);
    assert.ok(kept.length <= 160, `${what}: ${kept.length} signs`);
    assert.match(kept, new RegExp(`^ext:plugin:[^:@]*@${LENA}:[^:@()"\\n]+$`), what);
    assert.equal(pluginOf(kept), undefined, what);
    await refusedOn(a, id);
  }
});

test('a member\'s PC does not make a to-do of the company a plugin\'s, nor take one from the plugin that made it', async () => {
  const { a, lena } = company();
  const owners = await forLena(a, 'Sign the contract', 'human');
  const plugins = await forLena(a, 'Read the plan');
  await settled();
  for (const [id, by] of [[owners.id, 'ext:plugin:focus@human:Focus'], [owners.id, FOCUS], [plugins.id, FOCUS], [plugins.id, 'human'], [plugins.id, 'ext:plugin:other@human:Other']] as const) {
    later(lena, () => { lena.h.db.run('UPDATE tasks SET created_by = ?, assigned_by = ? WHERE id = ?', [by, by, id]); lena.h.tasks.update(id, { title: `Now by ${by}` }, 'human'); });
    await settled();
    assert.equal(a.h.tasks.get(id)?.title, `Now by ${by}`, 'the change itself arrived');
    assert.equal(maker(a, id), id === owners.id ? 'human' : FOCUS, by);
    if (by !== 'human') assert.equal(pluginOf(columns(a, id).assigned_by ?? undefined), undefined, 'who gave it is no plugin of this PC either');
  }
});

test('a plugin of one CEO is none of the other\'s, and itself again at home', async () => {
  const { a, tom } = twoCeos();
  const first = a.h.tasks.create({ title: 'From the first', assigneeKind: 'human', createdBy: FOCUS });
  const second = tom.h.tasks.create({ title: 'From the second', assigneeKind: 'human', createdBy: FOCUS });
  await settled();
  assert.deepEqual([a.h.tasks.get(second.id)?.title, tom.h.tasks.get(first.id)?.title], ['From the second', 'From the first'], 'both have both');
  await refusedOn(a, second.id);
  await refusedOn(tom, first.id);
  later(a, () => a.h.tasks.update(second.id, { title: 'Seen by the first' }, 'human'));
  await settled();
  assert.deepEqual([tom.h.tasks.get(second.id)?.title, maker(tom, second.id), maker(a, first.id)], ['Seen by the first', FOCUS, FOCUS]);
});

test('on a second PC of the same person the plugin stays itself, also for what came over the company', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const lena = makePc(net, 'dev_lena');
  link(a, b);
  link(a, lena, LENA);
  for (const pc of [a, b]) person(pc, LENA, 'Lena');
  b.numbers.know({ list: 'devices', entry: lena.device });
  lena.numbers.know({ list: 'devices', entry: b.device });
  b.repo.upsert(record(lena.id, { personId: LENA }));
  lena.repo.upsert(record(b.id, { joinedAs: 'employee' }));
  const mine = a.h.tasks.create({ title: 'Water the plants', assigneeKind: 'human', createdBy: FOCUS });
  const todo = hers(lena, 'Drink some water');
  relink(net);
  await settled();
  assert.equal(maker(b, mine.id), FOCUS, 'the owner\'s plugin on the owner\'s other PC');
  updateAsPlugin(on(b), plugin('focus', 'Focus'), mine.id, { title: 'Water all plants' });
  assert.equal(maker(b, todo.id), maker(a, todo.id), 'both PCs of the owner say the same of hers');
  assert.equal(pluginOf(maker(b, todo.id)), undefined);
});

test('the same line given by the plugin of two CEOs in their chat is two lines, and on both PCs of one of them it is one', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const a2 = makePc(net, 'dev_a2');
  const user = net.member(TOM, 'Tom');
  user.role = 'ceo';
  const tom = makePc(net, 'dev_tom', { user: user.n });
  link(a, a2);
  link(a, tom);
  link(a2, tom);
  for (const pc of [a, a2]) person(pc, TOM, 'Tom');
  const chat = a.h.chats.create({ agentIds: [], people: [TOM], createdBy: 'human', title: 'Plans' }).id;
  relink(net);
  await settled();
  const said = [await say(a, chat, 'From the first'), await say(tom, chat, 'From Tom'), await say(a2, chat, 'From the first')];
  await settled();
  assert.equal((await say(tom, chat, 'From Tom')).id, said[1]!.id, 'the same one again is the line it was');
  relink(net);
  await settled();
  assert.equal(said[0]!.id, said[2]!.id, 'one person, one line, whichever PC');
  for (const pc of [a, a2, tom]) assert.deepEqual(pc.h.chats.messages(chat).map((line) => line.body).sort(), ['From Tom', 'From the first'], pc.id);
});

/** A company chat with Lena and the agent Tom, on both PCs; `woken`: how many lines of it wait for Tom at the company. */
async function room() {
  const { net, a, lena } = company();
  const tom = agent('ag_tom', 'Tom', { createdAt: a.h.clock.now() - 20_000 });
  new AgentRepo(a.h.db).save(tom);
  a.h.org.add(tom);
  await settled();
  if (!lena.h.org.get(tom.id)) lena.h.org.add(agent('ag_tom', 'Tom', { deviceId: 'dev_a' }));
  const chat = a.h.chats.create({ agentIds: [tom.id], people: [LENA], createdBy: 'human', title: 'Plants' }).id;
  await settled();
  assert.ok(lena.h.chats.get(chat), 'the chat is on her PC too');
  return { net, a, lena, chat, woken: (pc: Pc) => pc.h.wakes.list(tom.id).filter((wake) => wake.reason === 'message').length };
}
const lines = (pc: Pc, chat: string) => pc.h.chats.messages(chat).filter((line) => line.kind === 'text');

test('a line of a plugin on a member\'s PC reaches the company chat under its own name, and wakes its agent there once', async () => {
  const { a, lena, chat, woken } = await room();
  const said = await say(lena, chat, 'The soil is dry.');
  await settled();
  const there = a.h.chats.message(said.id);
  assert.equal(there?.body, 'The soil is dry.', 'it reached the company');
  assert.deepEqual([there!.authorKind, there!.authorId], ['external', `ext:plugin:focus@${LENA}:focus`], 'as her plugin\'s, not as hers');
  assert.equal(pluginOf(there!.authorId), undefined, 'and it is none of the company\'s own');
  assert.deepEqual([woken(a), homeElsewhere(a.h.services, 'ag_tom'), homeElsewhere(lena.h.services, 'ag_tom')], [1, undefined, 'dev_a'], 'Tom wakes once, at the company, and never runs on her PC');
  const { author } = plugin('focus');
  assert.equal(lena.h.chats.message(said.id)?.authorId, author, 'on her PC it stays the plugin\'s own line');
  later(lena, () => lena.h.chats.edit(said.id, 'The soil is wet again.', author));
  await settled();
  assert.equal(a.h.chats.message(said.id)?.body, 'The soil is wet again.', 'its change arrives');
  assert.throws(() => ownLine(on(a), 'focus', said.id), forbidden, 'a plugin of the same name at the company does not change it');
});

test('a member\'s PC writes a plugin\'s line only as a plugin of hers, in her chats, and changes nobody else\'s', async () => {
  const { net, a, lena, chat } = await room();
  const mine = a.h.chats.send({ conversationId: chat, authorId: FOCUS, authorKind: 'external', body: 'From the company.' });
  await settled();
  for (const by of ['ext:plugin:focus@human:Focus', `ext:plugin:focus@${TOM}:Focus`]) {
    const { id } = lena.h.chats.send({ conversationId: chat, authorId: by, authorKind: 'external', body: `As ${by}` });
    await settled();
    assert.equal(a.h.chats.message(id)?.authorId ?? `ext:plugin:focus@${LENA}:Focus`, `ext:plugin:focus@${LENA}:Focus`, by);
  }
  const mail = lena.h.chats.send({ conversationId: chat, authorId: 'ext:mail:boss@example.com', authorKind: 'external', body: 'From outside.' });
  later(lena, () => { lena.h.db.run('UPDATE messages SET author_id = ? WHERE id = ?', [FOCUS, mine.id]); lena.h.chats.edit(mine.id, 'Changed on her PC.', FOCUS); });
  relink(net);
  await settled();
  assert.equal(a.h.chats.message(mail.id), undefined, 'any other writer from outside stays on her PC');
  assert.deepEqual([a.h.chats.message(mine.id)?.body, a.h.chats.message(mine.id)?.authorId], ['From the company.', FOCUS]);
  a.h.chats.setMembers(chat, { remove: [LENA] }, 'human');
  const count = lines(a, chat).length;
  const late = lena.h.chats.send({ conversationId: chat, authorId: FOCUS, authorKind: 'external', body: 'After she left.' });
  await settled();
  assert.deepEqual([a.h.chats.message(late.id), lines(a, chat).length], [undefined, count], 'she is no member any more');
});
