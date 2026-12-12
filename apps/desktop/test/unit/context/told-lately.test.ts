// "## Told the person lately" (context/told-lately.ts, 06.12.2026, owner: "dass praktisch mir zwei Leute selber in
// verschiedenen Chats schreiben"): what colleagues told a person in the last 30 minutes, across chats – also the ones I am
// not in – one line each, newest last; never a person's words, a quiet line or one of mine.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MAX_LINES, WINDOW_MS, toldLatelySection } from '../../../src/runtime/context/told-lately.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { chatSendTools } from '../../../src/runtime/tools/builtin/chat-send.ts';
import type { ScopeOf } from '../../../src/runtime/ranges/scope.ts';
import { agent, harness } from '../chat/harness.ts';

function office() {
  const h = harness();
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' } }) } as never;
  for (const [id, name] of [['ag_lukas', 'Lukas'], ['ag_konrad', 'Konrad'], ['ag_paula', 'Paula']]) h.org.add(agent(id, name));
  const lukas = h.chats.create({ agentIds: ['ag_lukas'], createdBy: HUMAN_ID });
  const group = h.chats.create({ title: 'Leadership', agentIds: ['ag_lukas', 'ag_konrad', 'ag_paula'], createdBy: HUMAN_ID, lead: 'ag_lukas' });
  const agentsOnly = h.chats.create({ title: 'Ops', agentIds: ['ag_lukas', 'ag_konrad'], humans: false, createdBy: 'ag_lukas' });
  const say = (conversationId: string, authorId: string, body: string, extra: Record<string, unknown> = {}) =>
    h.chats.send({ conversationId, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body, ...extra });
  return { ...h, lukas, group, agentsOnly, say };
}

/** The section as ag_konrad reads it in a run of the company's. */
const told = (o: ReturnType<typeof office>) => toldLatelySection(o.services, 'ag_konrad', { principal: 'company' });

test('colleagues\' lines to the person in the last 30 minutes, across chats, newest last – none of mine, no person\'s words, no quiet line', () => {
  const o = office();
  o.say(o.lukas.id, HUMAN_ID, 'Who is using my phone? It is private.');
  o.say(o.lukas.id, 'ag_lukas', 'It was Konrad\'s phone helper; it swiped to check the bubble setting.');
  o.clock.advance(60_000);
  o.say(o.group.id, 'ag_paula', 'Not me.');
  o.say(o.group.id, 'ag_paula', 'progress note', { silent: true });
  o.say(o.group.id, 'ag_konrad', 'My own line.');
  o.say(o.agentsOnly.id, 'ag_lukas', 'Between us agents only.');
  const section = told(o);
  const lines = section.split('\n');
  assert.equal(lines[0], '## Told the person lately');
  assert.match(lines[1], /before I write about the same thing, I add only what is new/);
  assert.equal(lines.length, 4, section);
  assert.match(lines[2], /^- \d\d:\d\d Lukas in a 1:1 with Alex: "It was Konrad's phone helper; it swiped to check the bubble setting\."$/, 'a chat I am not in counts too');
  assert.match(lines[3], new RegExp(`^- \\d\\d:\\d\\d Paula in ${o.group.id} "Leadership": "Not me\\."$`));
  assert.doesNotMatch(section, /private|My own line|progress note|Between us/, 'no person\'s words, none of mine, no quiet line, no agents-only room');
});

test('older than 30 minutes drops out; at most the newest lines; nothing to say → no section', () => {
  const o = office();
  assert.equal(told(o), '');
  o.say(o.group.id, 'ag_lukas', 'old news');
  o.clock.advance(WINDOW_MS + 1);
  assert.equal(told(o), '', 'the window passed');
  for (let i = 0; i < MAX_LINES + 3; i++) { o.clock.advance(1_000); o.say(o.group.id, 'ag_paula', `update ${i}`); }
  const lines = told(o).split('\n').slice(2);
  assert.equal(lines.length, MAX_LINES);
  assert.match(lines.at(-1)!, /"update 10"$/, 'newest last');
  assert.match(lines[0], /"update 3"$/);
});

test('the live part does not carry it: no company default reaches the prompt until real row authorization (Rebuild A 0P)', () => {
  const o = office();
  o.say(o.group.id, 'ag_lukas', 'It was Konrad\'s helper.');
  const names = volatileSections({ ...o.services, modes: { get: () => undefined } } as never, { agent: o.org.get('ag_konrad')!, route: { modelId: 'fake:m', engine: 'fake', accountId: 'a', effort: 'medium', category: 'chat', reason: 't', by: 'rules', alternatives: [] } as never })
    .filter((section) => !section.failed).map((section) => section.name);
  assert.ok(!names.includes('told'), names.join(','));
  const text = volatileSections({ ...o.services, modes: { get: () => undefined } } as never, { agent: o.org.get('ag_konrad')!, principal: 'company', route: { modelId: 'fake:m', engine: 'fake', accountId: 'a', effort: 'medium', category: 'chat', reason: 't', by: 'rules', alternatives: [] } as never } as never)
    .map((section) => section.text).join('\n');
  assert.doesNotMatch(text, /Told the person lately/);
});

test('one post to several chats is one line naming them all; the newest MAX_LINES are messages, not rows', () => {
  const o = office();
  const second = o.chats.create({ title: 'Release', agentIds: ['ag_lukas', 'ag_konrad'], createdBy: HUMAN_ID });
  for (let i = 0; i < MAX_LINES; i++) { o.clock.advance(1_000); o.say(o.group.id, 'ag_paula', `update ${i}`); }
  o.clock.advance(1_000);
  for (const chat of [o.lukas.id, o.group.id, second.id]) o.say(chat, 'ag_lukas', 'The release is out.', { meta: { send: 'rel-1' } }); // one explicit send id: one send
  const lines = told(o).split('\n').slice(2);
  assert.equal(lines.length, MAX_LINES);
  assert.match(lines.at(-1)!, new RegExp(`^- \\d\\d:\\d\\d Lukas in a 1:1 with Alex, ${o.group.id} "Leadership", ${second.id} "Release": "The release is out\\."$`));
  assert.equal(lines.filter((line) => line.includes('The release is out.')).length, 1);
  assert.match(lines[0], /"update 1"$/, 'three rows of one message took one place');
});

test('one line per send, not per wording: two posts of the same words are two, one block or chat.send to two chats is one', async () => {
  const o = office();
  const second = o.chats.create({ title: 'Release', agentIds: ['ag_lukas', 'ag_konrad'], createdBy: HUMAN_ID });
  const outbox = new ChatOutbox(o.services as never, { agentId: 'ag_lukas', runId: 'run_1' });
  outbox.segment(`<chat to="${o.group.id} ${second.id}">Done</chat>`, true);
  await outbox.done();
  o.clock.advance(20 * 60_000);
  await chatSendTools[0].run({ to: [o.group.id, second.id], text: 'Done' } as never, { agent: o.org.get('ag_lukas')!, runId: 'run_2', services: o.services, conversationId: o.group.id } as never);
  const sent = o.chats.messages(second.id, { limit: 10 }).map((message) => message.meta.send);
  assert.equal(new Set(sent).size, 2, 'each send has its own id');
  const lines = told(o).split('\n').slice(2);
  assert.equal(lines.length, 2, told(o));
  for (const line of lines) assert.match(line, new RegExp(`Lukas in ${o.group.id} "Leadership", ${second.id} "Release": "Done"$`));
  assert.notEqual(lines[0].slice(0, 7), lines[1].slice(0, 7), 'each at its own time');
});

test('rows without an explicit send id are never merged by words or time: each is its own send, in one chat or across chats', () => {
  const o = office();
  // Two independent identical sends of the current RPC (one row per call, no batch identity), in the same chat, same instant.
  o.say(o.group.id, 'ag_lukas', 'Backup ran.');
  o.say(o.group.id, 'ag_lukas', 'Backup ran.');
  // Legacy rows from before the send id, across chats, one second apart.
  o.clock.advance(1_000);
  o.say(o.lukas.id, 'ag_lukas', 'Backup ran.');
  o.say(o.agentsOnly.id, 'ag_lukas', 'Backup ran.'); // no person in it: never counted
  o.clock.advance(10 * 60_000);
  o.say(o.group.id, 'ag_lukas', 'Backup ran.');
  const lines = told(o).split('\n').slice(2);
  assert.equal(lines.length, 4, told(o));
  assert.match(lines[0], new RegExp(`Lukas in ${o.group.id} "Leadership": "Backup ran\\."$`));
  assert.match(lines[1], new RegExp(`Lukas in ${o.group.id} "Leadership": "Backup ran\\."$`));
  assert.match(lines[2], /Lukas in a 1:1 with Alex: "Backup ran\."$/);
  assert.match(lines[3], new RegExp(`Lukas in ${o.group.id} "Leadership": "Backup ran\\."$`));
});

test('one explicit send id groups only its own author and its own words: a reused id of another colleague or another text stays a line of its own', () => {
  const o = office();
  o.say(o.group.id, 'ag_lukas', 'Done.', { meta: { send: 's1' } });
  o.say(o.lukas.id, 'ag_lukas', 'Done.', { meta: { send: 's1' } });
  o.say(o.group.id, 'ag_paula', 'Done.', { meta: { send: 's1' } }); // another author with the same id: not Lukas's send
  o.say(o.group.id, 'ag_lukas', 'Done, and more.', { meta: { send: 's1' } }); // other words under the same id
  o.say(o.group.id, 'ag_paula', 'Ping.', { meta: { send: '   ' } });
  o.say(o.group.id, 'ag_paula', 'Ping.', { meta: { send: 7 } });
  const lines = told(o).split('\n').slice(2);
  assert.equal(lines.length, 5, told(o));
  assert.equal(lines.filter((line) => line.includes('Lukas in') && line.includes('a 1:1 with Alex') && line.includes('"Done."')).length, 1, 'the real two-chat send is one line naming both');
  assert.equal(lines.filter((line) => line.endsWith('"Ping."')).length, 2, 'a blank or non-text id groups nothing');
});

test('the cap counts sends, after they are put together: a send into many chats pushes no other line out', () => {
  const o = office();
  const rooms = Array.from({ length: 12 }, (_, i) => o.chats.create({ title: `Room ${i}`, agentIds: ['ag_lukas', 'ag_konrad'], createdBy: HUMAN_ID }));
  for (let n = 0; n <= MAX_LINES; n++) {
    o.clock.advance(10_000);
    for (const room of rooms) o.say(room.id, 'ag_lukas', `news ${n}`, { meta: { send: `s${n}` } });
  }
  const lines = told(o).split('\n').slice(2);
  assert.equal(lines.length, MAX_LINES, `${(MAX_LINES + 1) * rooms.length} rows`);
  assert.match(lines[0], /"news 1"$/);
  assert.match(lines.at(-1)!, /"news 8"$/);
});

test('a reader is told only what its principal may see: neither the words nor the chat\'s name of a row outside it', () => {
  const o = office();
  const gerds = o.chats.create({ title: 'Gerd\'s taxes', agentIds: ['ag_lukas', 'ag_paula'], createdBy: HUMAN_ID, lead: 'ag_lukas' });
  const unknown = o.chats.create({ title: 'Unclassified room', agentIds: ['ag_lukas', 'ag_paula'], createdBy: HUMAN_ID });
  o.say(unknown.id, 'ag_paula', 'Never include this.');
  o.say(gerds.id, 'ag_paula', 'Your tax letter is drafted.');
  o.say(gerds.id, 'ag_lukas', 'Filed for both of you.', { meta: { send: 's1' } });
  o.say(o.group.id, 'ag_lukas', 'Filed for both of you.', { meta: { send: 's1' } });
  o.say(o.group.id, 'ag_paula', 'The release is out.');
  const scopeOf: ScopeOf = (_db, row) => !('conversationId' in row) ? 'company'
    : row.conversationId === unknown.id ? undefined : row.conversationId === gerds.id ? 'user:1' : 'company';
  const read = (principal: NonNullable<ReturnType<ScopeOf>>) => toldLatelySection(o.services, 'ag_konrad', { principal, scopeOf });
  const gerd = read('user:1');
  assert.match(gerd, /"Gerd's taxes": "Your tax letter is drafted\."/);
  assert.match(gerd, /"Filed for both of you\."/);
  assert.doesNotMatch(gerd, /Unclassified|Never include/);
  for (const principal of ['user:2', 'company'] as const) {
    const section = read(principal);
    assert.doesNotMatch(section, /tax|Gerd|Unclassified|Never include/i, `${principal} sees neither the words nor the chat's name`);
    assert.match(section, new RegExp(`Lukas in ${o.group.id} "Leadership": "Filed for both of you\\."`), 'the copy it may see stays');
    assert.match(section, /"The release is out\."/);
  }
});
