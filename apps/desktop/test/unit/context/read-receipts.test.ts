// "## Read by" (context/read-receipts.ts, Beta 20.12.2026 – the chat as a tool call; ids only 21.12.2026): my own lines of the
// last day that a person has read, one line each ("<chat> #<seq> read <user>.<device>, <user>"), newest last – the device the
// person's cursor moved over that line on, the user alone when it is not known, a name only without a user number; told once
// (the kv mark); off Beta nothing, never another agent's line or a room without a person.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { RECEIPT_LINES, RECEIPT_WINDOW_MS, readReceiptsSection, tellReceipts, pendingReceipts } from '../../../src/runtime/context/read-receipts.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { agent, harness } from '../chat/harness.ts';

const HEAD = ['## Read by', 'My lines of the last day that a person has read (read u.d = user u on device d):'];

function office(beta = true) {
  const h = harness();
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' }, preferences: { betaVersions: beta } }) } as never;
  // The legend's numbers: the owner is user 1, Ana user 3 (per_nonumber has none); this PC is device 5, the phone device 7.
  const users: Record<string, number> = { [HUMAN_ID]: 1, per_ana00001: 3 };
  const devices: Record<string, number> = { dev_pc: 5, dev_phone: 7 };
  h.services.numbers = { self: () => undefined, userOf: (ref: string) => (users[ref] ? { n: users[ref] } : undefined), deviceByRef: (ref: string) => (devices[ref] ? { n: devices[ref] } : undefined) } as never;
  h.services.people = { nameOf: (id: string) => (id === 'per_nonumber' ? 'Noone' : undefined) } as never;
  for (const [id, name] of [['ag_lukas', 'Lukas'], ['ag_paula', 'Paula']]) h.org.add(agent(id, name));
  const lukas = h.chats.create({ agentIds: ['ag_lukas'], createdBy: HUMAN_ID });
  const group = h.chats.create({ title: 'Leadership', agentIds: ['ag_lukas', 'ag_paula'], createdBy: HUMAN_ID, lead: 'ag_lukas' });
  const agentsOnly = h.chats.create({ title: 'Ops', agentIds: ['ag_lukas', 'ag_paula'], humans: false, createdBy: 'ag_lukas' });
  const say = (conversationId: string, authorId: string, body: string) => {
    h.clock.advance(1_000); // each line at its own time
    return h.chats.send({ conversationId, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body });
  };
  const addPerson = (conversationId: string, personId: string) => h.db.run(
    `INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)`, [conversationId, personId]);
  const text = (agentId: string) => { const section = readReceiptsSection(h.services, agentId); return section ? section.text : ''; };
  return { ...h, lukas, group, agentsOnly, say, addPerson, text };
}

test('Beta: my lines a person has read, user.device – the user alone where the device is not known; not yet read, another agent\'s line and an agents-only room stay out', () => {
  const o = office();
  const first = o.say(o.lukas.id, 'ag_lukas', 'The draft is in Documents.');
  const unread = o.say(o.lukas.id, 'ag_lukas', 'One more thing.');
  const inGroup = o.say(o.group.id, 'ag_lukas', 'Plan for Monday.');
  const paula = o.say(o.group.id, 'ag_paula', 'Not mine.');
  o.say(o.agentsOnly.id, 'ag_lukas', 'Between us agents.');
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'nothing read yet');
  o.chats.markRead(o.lukas.id, HUMAN_ID, first.seq, 'dev_pc');
  o.clock.advance(1_000);
  o.chats.markRead(o.group.id, HUMAN_ID, paula.seq); // the device not known
  const lines = o.text('ag_lukas').split('\n');
  assert.deepEqual(lines, [...HEAD, `- ${o.lukas.id} #${first.seq} read 1.5`, `- ${o.group.id} #${inGroup.seq} read 1`]);
  assert.ok(!lines.join('\n').includes(`#${unread.seq} `), 'a line the cursor has not reached is not read');
});

test('the device is the last run of reads on one device: older lines read elsewhere show the user alone, never a guess', () => {
  const o = office();
  const lines = [1, 2, 3, 4, 5].map((i) => o.say(o.lukas.id, 'ag_lukas', `step ${i}`));
  o.chats.markRead(o.lukas.id, HUMAN_ID, lines[0].seq, 'dev_pc');
  o.chats.markRead(o.lukas.id, HUMAN_ID, lines[1].seq, 'dev_pc'); // the same device: one run
  assert.match(o.text('ag_lukas'), new RegExp(`#${lines[0].seq} read 1\\.5\\n- [^\\n]+#${lines[1].seq} read 1\\.5$`));
  o.chats.markRead(o.lukas.id, HUMAN_ID, lines[2].seq); // the device not known: the run stays as it was
  o.chats.markRead(o.lukas.id, HUMAN_ID, lines[4].seq, 'dev_phone'); // a new run on the phone
  const got = o.text('ag_lukas').split('\n').slice(2).map((line) => line.replace(/^- .+ #(\d+) /, '#$1 '));
  assert.deepEqual(got, [`#${lines[0].seq} read 1`, `#${lines[1].seq} read 1`, `#${lines[2].seq} read 1`, `#${lines[3].seq} read 1.7`, `#${lines[4].seq} read 1.7`]);
});

test('several readers by number, comma-separated; a person without a user number by name (the rare fallback)', () => {
  const o = office();
  o.addPerson(o.group.id, 'per_ana00001');
  o.addPerson(o.group.id, 'per_nonumber');
  const line = o.say(o.group.id, 'ag_lukas', 'Plan for Monday.');
  o.chats.markRead(o.group.id, 'per_ana00001', line.seq, 'dev_phone');
  o.chats.markRead(o.group.id, HUMAN_ID, line.seq, 'dev_pc');
  o.chats.markRead(o.group.id, 'per_nonumber', line.seq);
  assert.deepEqual(o.text('ag_lukas').split('\n').slice(2), [`- ${o.group.id} #${line.seq} read 1.5, 3.7, Noone`]);
});

test('told once: shown at a turn, it is not told again; a later read comes alone; taken back, it comes again', () => {
  const o = office();
  const first = o.say(o.lukas.id, 'ag_lukas', 'One.');
  o.chats.markRead(o.lukas.id, HUMAN_ID, first.seq, 'dev_pc');
  const section = readReceiptsSection(o.services, 'ag_lukas');
  assert.ok(section && section.once);
  section.given();
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'told: not again at the next wake');
  const second = o.say(o.lukas.id, 'ag_lukas', 'Two.');
  o.chats.markRead(o.lukas.id, HUMAN_ID, second.seq, 'dev_pc');
  const pending = pendingReceipts(o.services, 'ag_lukas');
  assert.deepEqual(pending?.lines, [`- ${o.lukas.id} #${second.seq} read 1.5`], 'only what is new');
  const undo = tellReceipts(o.services, 'ag_lukas', pending!.marks);
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '');
  undo(); // the note never reached the turn
  assert.deepEqual(o.text('ag_lukas').split('\n').slice(2), [`- ${o.lukas.id} #${second.seq} read 1.5`], 'back, and only that');
  o.clock.advance(RECEIPT_WINDOW_MS + 1);
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'the window passed');
});

test('Beta: a read line of another agent is theirs; older than the window drops out; at most the newest lines, the rest told with them', () => {
  const o = office();
  const paula = o.say(o.group.id, 'ag_paula', 'Mine.');
  o.chats.markRead(o.group.id, HUMAN_ID, paula.seq);
  assert.match(o.text('ag_paula'), new RegExp(`- ${o.group.id} #${paula.seq} read 1$`));
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'not Lukas\'s line');
  o.clock.advance(RECEIPT_WINDOW_MS + 1);
  assert.equal(readReceiptsSection(o.services, 'ag_paula'), '', 'the window passed');
  for (let i = 0; i < RECEIPT_LINES + 2; i++) { o.clock.advance(1_000); o.say(o.lukas.id, 'ag_lukas', `update ${i}`); }
  o.say(o.lukas.id, HUMAN_ID, 'Thanks.'); // a person's own line moves their cursor past mine
  const section = readReceiptsSection(o.services, 'ag_lukas');
  const lines = (section ? section.text : '').split('\n').slice(2);
  assert.equal(lines.length, RECEIPT_LINES);
  const seqs = lines.map((line) => Number(/#(\d+) /.exec(line)?.[1]));
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b), 'newest last');
  if (section) section.given();
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'the older lines past the cap were told with them');
});

test('without Beta there is no such section, also in the live part; on Beta the live part carries it as "read", told once', () => {
  const route = { modelId: 'fake:m', engine: 'fake', accountId: 'a', effort: 'medium', category: 'chat', reason: 't', by: 'rules', alternatives: [] } as never;
  for (const beta of [false, true]) {
    const o = office(beta);
    const line = o.say(o.lukas.id, 'ag_lukas', 'Done.');
    o.chats.markRead(o.lukas.id, HUMAN_ID, line.seq);
    assert.equal(readReceiptsSection(o.services, 'ag_lukas') !== '', beta);
    const sections = volatileSections({ ...o.services, modes: { get: () => undefined } } as never, { agent: o.org.get('ag_lukas')!, route })
      .filter((section) => !section.failed);
    const read = sections.find((section) => section.name === 'read');
    assert.equal(Boolean(read), beta, sections.map((section) => section.name).join(','));
    if (read) { assert.equal(read.once, true); assert.equal(typeof read.given, 'function'); }
  }
});
