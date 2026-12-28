// A line quoted whole in a room on one PC, and a new reader of that room added on the other one while they were apart
// (runtime/chat/kept-quotes.ts linkQuote): once both know both, the quote is its link on each PC, and there is
// one of it, although both PCs saw to it by themselves.
// Owns: these assertions only, over the real sync on the fake mesh. One PC: people/kept-quotes.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LINE_ELSEWHERE } from '../../../src/shared/model/kept-line.ts';
import { agent } from '../chat/harness.ts';
import { AGENT, BEN, company, employee, open, say, settled } from './ceo-net.ts';
import { link, type Pc } from './sync-net.ts';

const WORDS = 'Only between us: the red one';

test('the quote comes from one PC and its new reader from the other: both end with the one link line', async (t) => {
  const { net, make } = company(t, false);
  const [host, note] = [make('dev_host', 1), make('dev_note', 1)];
  for (const pc of [host, note]) {
    employee(net, pc);
    pc.h.org.add(agent('ag_second', 'Second'));
  }
  link(host, note);
  const own = open(host);
  say(host, own, WORDS);
  const room = host.h.chats.create({ title: 'Paint the van', agentIds: [AGENT, 'ag_second'], createdBy: 'human' });
  await settled();
  assert.ok(note.h.chats.get(room.id), 'the rig: the room is on both');

  net.part(host, note);
  const said = host.h.chats.messages(own).find((line) => line.body === WORDS)!;
  const quote = { conversationId: own, messageId: said.id, seq: said.seq, authorId: said.authorId, at: said.createdAt };
  host.h.chats.status(room.id, { type: 'note', text: WORDS, details: { taskId: room.id, quote } });
  note.h.clock.advance(1000);
  note.h.chats.setMembers(room.id, { add: [BEN] }, 'human', { quiet: true });
  const quotes = (pc: Pc) => pc.h.chats.messages(room.id).filter((line) => line.meta.status?.details?.quote).map((line) => [line.id, line.meta.status?.text]);
  assert.deepEqual(quotes(host).map(([, text]) => text), [WORDS], 'the host does not know him there yet');

  net.together(host, note);
  host.sync.core.online(note.id);
  note.sync.core.online(host.id);
  await settled();
  for (const pc of [host, note]) {
    assert.ok(pc.h.chats.members(room.id).some((member) => member.memberId === BEN && !member.leftAt), `${pc.id}: he is in the room`);
    assert.deepEqual(quotes(pc).map(([, text]) => text), [LINE_ELSEWHERE], pc.id);
  }
  assert.deepEqual(quotes(host), quotes(note), 'the same line');
});

test("a member's PC keeps the whole quote the company sent: the member and the owner both read the original", async (t) => {
  const { net, make } = company(t, false);
  const host = make('dev_host', 1);
  const seat = make('dev_ben', employee(net, host));
  const { chats } = host.h;
  const own = chats.create({ title: '', createdBy: BEN, humans: false, people: [BEN], agentIds: [AGENT] });
  const said = chats.send({ conversationId: own.id, authorId: BEN, authorKind: 'human', body: WORDS });
  const room = chats.create({ title: 'Paint the van', createdBy: 'human', people: [BEN], agentIds: [AGENT] });
  const quote = { conversationId: own.id, messageId: said.id, seq: said.seq, authorId: BEN, at: said.createdAt };
  chats.status(room.id, { type: 'note', text: WORDS, details: { taskId: room.id, quote } });
  link(host, seat, BEN);
  await settled();
  for (const pc of [seat, host]) {
    const lines = pc.h.chats.messages(room.id).filter((line) => line.meta.status?.details?.quote);
    assert.deepEqual(lines.map((line) => line.meta.status?.text), [WORDS], pc.id);
  }
});
