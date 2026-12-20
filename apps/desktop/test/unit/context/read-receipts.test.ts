// "## Read by" (context/read-receipts.ts, Beta 20.12.2026 – the chat as a tool call): my own lines of the last day that a person
// has read, one line each ("<chat> #<seq> read by <name>"), newest last; off Beta nothing, never another agent's line or a room
// without a person; in the live part, so it reaches me at my next wake.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { RECEIPT_LINES, RECEIPT_WINDOW_MS, readReceiptsSection } from '../../../src/runtime/context/read-receipts.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { agent, harness } from '../chat/harness.ts';

function office(beta = true) {
  const h = harness();
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' }, preferences: { betaVersions: beta } }) } as never;
  for (const [id, name] of [['ag_lukas', 'Lukas'], ['ag_paula', 'Paula']]) h.org.add(agent(id, name));
  const lukas = h.chats.create({ agentIds: ['ag_lukas'], createdBy: HUMAN_ID });
  const group = h.chats.create({ title: 'Leadership', agentIds: ['ag_lukas', 'ag_paula'], createdBy: HUMAN_ID, lead: 'ag_lukas' });
  const agentsOnly = h.chats.create({ title: 'Ops', agentIds: ['ag_lukas', 'ag_paula'], humans: false, createdBy: 'ag_lukas' });
  const say = (conversationId: string, authorId: string, body: string) => {
    h.clock.advance(1_000); // each line at its own time
    return h.chats.send({ conversationId, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body });
  };
  return { ...h, lukas, group, agentsOnly, say };
}

test('Beta: my lines a person has read, one line each, newest last – not yet read, another agent\'s line and an agents-only room stay out', () => {
  const o = office();
  const first = o.say(o.lukas.id, 'ag_lukas', 'The draft is in Documents.');
  const unread = o.say(o.lukas.id, 'ag_lukas', 'One more thing.');
  const inGroup = o.say(o.group.id, 'ag_lukas', 'Plan for Monday.');
  const paula = o.say(o.group.id, 'ag_paula', 'Not mine.');
  o.say(o.agentsOnly.id, 'ag_lukas', 'Between us agents.');
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'nothing read yet');
  o.chats.markRead(o.lukas.id, HUMAN_ID, first.seq);
  o.clock.advance(1_000);
  o.chats.markRead(o.group.id, HUMAN_ID, paula.seq);
  const lines = readReceiptsSection(o.services, 'ag_lukas').split('\n');
  assert.deepEqual(lines, [
    '## Read by',
    'My lines of the last day that a person has read:',
    `- ${o.lukas.id} #${first.seq} read by Alex`,
    `- ${o.group.id} #${inGroup.seq} read by Alex`,
  ]);
  assert.ok(!lines.join('\n').includes(`#${unread.seq} `), 'a line the cursor has not reached is not read');
});

test('Beta: a read line of another agent is theirs; older than the window drops out; at most the newest lines', () => {
  const o = office();
  const paula = o.say(o.group.id, 'ag_paula', 'Mine.');
  o.chats.markRead(o.group.id, HUMAN_ID, paula.seq);
  assert.match(readReceiptsSection(o.services, 'ag_paula'), new RegExp(`- ${o.group.id} #${paula.seq} read by Alex$`));
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'not Lukas\'s line');
  o.clock.advance(RECEIPT_WINDOW_MS + 1);
  assert.equal(readReceiptsSection(o.services, 'ag_paula'), '', 'the window passed');
  for (let i = 0; i < RECEIPT_LINES + 2; i++) { o.clock.advance(1_000); o.say(o.lukas.id, 'ag_lukas', `update ${i}`); }
  o.say(o.lukas.id, HUMAN_ID, 'Thanks.'); // a person's own line moves their cursor past mine
  const lines = readReceiptsSection(o.services, 'ag_lukas').split('\n').slice(2);
  assert.equal(lines.length, RECEIPT_LINES);
  const seqs = lines.map((line) => Number(/#(\d+) /.exec(line)?.[1]));
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b), 'newest last');
});

test('without Beta there is no such section, also in the live part; on Beta the live part carries it as "read"', () => {
  const route = { modelId: 'fake:m', engine: 'fake', accountId: 'a', effort: 'medium', category: 'chat', reason: 't', by: 'rules', alternatives: [] } as never;
  for (const beta of [false, true]) {
    const o = office(beta);
    const line = o.say(o.lukas.id, 'ag_lukas', 'Done.');
    o.chats.markRead(o.lukas.id, HUMAN_ID, line.seq);
    assert.equal(readReceiptsSection(o.services, 'ag_lukas') !== '', beta);
    const names = volatileSections({ ...o.services, modes: { get: () => undefined } } as never, { agent: o.org.get('ag_lukas')!, route })
      .filter((section) => !section.failed).map((section) => section.name);
    assert.equal(names.includes('read'), beta, names.join(','));
  }
});
