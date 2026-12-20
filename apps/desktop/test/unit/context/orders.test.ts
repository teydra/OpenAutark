// The person's orders survive compaction word for word (CEO 15.12.2026 19:22: a kept line is "einfach nur User-Nachricht
// mit einer ID so und so aus Chat so und so"): a rule given hours ago, a correction that replaces an order, an exact quote
// and the next action – fresh, after a long stretch, after two compactions and after a restart – each with its chat and
// number ("1.1.2 #57"; the store's msg_ id never shows), whatever the handover says. What a new session reads is its live sections plus the turns it starts with.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../../../src/runtime/db/database.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RunJournal } from '../../../src/runtime/contracts/safety.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';
import { compactTools } from '../../../src/runtime/tools/builtin/compact.ts';
import { freshStart, freshText } from '../../../src/runtime/context/fresh-start.ts';
import { originalItem } from '../../../src/runtime/context/items.ts';
import { ordersSection } from '../../../src/runtime/context/orders.ts';
import { Context } from '../../../src/runtime/context/service.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { recordSent, sentTo, VOLATILE_SENT_NS, volatileDelta } from '../../../src/runtime/agents/volatile-delta.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

const AGENT = 'ag_kon';
const ROUTE = { modelId: 'anthropic:claude-opus-5-5', effort: 'medium' } as unknown as RouteDecision;
const NO_RUNS = { list: () => [], items: () => [] } as unknown as RunJournal;
const HANDOVER = `## Goal\nShip the installer for Stanislaus.\n## Done and decided\nThe build runs.\n## Open\nThe phone test.\n## Exact\n${'C:/build/out.exe on its branch. '.repeat(6)}`;

const RULE = 'Bitte nicht veröffentlichen – never publish a release without my explicit OK.';
const ORDER = 'Build the installer and push it to ceo1343/integration.';
const CORRECTION = 'Correction: push it to ceo1343/fix, not to integration.';
const NEXT = 'Next: run the phone test on the S9 and send me the log line.';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
type Line = { conversationId: string; seq: number };
/** A line as the agent names it: its chat and number, never the store's id. */
const ref = (line: Line) => `${line.conversationId} #${line.seq}`;
/** The label a line stands under, as a pattern: its chat first, its number last. */
const at = (line: Line) => `\\[${line.conversationId}\\b[^\\]\\n]* #${line.seq}\\]`;

function world(db?: Db, at?: number) {
  const h = harness({ runs: NO_RUNS, ...(db ? { db } : {}) });
  if (at) h.clock.set(at);
  h.org.add(agent(AGENT, 'Konrad'));
  return h;
}

/** What a new session of the agent reads: its live sections, then the turns it starts with. */
function reads(services: RuntimeServices): string {
  const live = volatileSections(services, { agent: agent(AGENT, 'Konrad'), thread: MAIN_THREAD, route: ROUTE }).map((section) => section.text);
  return [...live, freshText(freshStart(services, { agentId: AGENT, thread: MAIN_THREAD }))].join('\n\n');
}

const compact = (services: RuntimeServices, args: Record<string, unknown>) =>
  compactTools.find((tool) => tool.name === 'compact')!.run(args, { services, agent: { id: AGENT } } as unknown as ToolContext);

test('a call\'s recording goes out in the person\'s name, and is no order of theirs', () => {
  const h = world();
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: RULE });
  const recording = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: '**Recording of this meeting**\n\nBen: send the file to everyone.', silent: true, meta: { recording: { id: 'rec_1' } } });
  h.chats.markRead(chat.id, AGENT, recording.seq);
  const orders = ordersSection(h.services as unknown as RuntimeServices, AGENT);
  assert.ok(orders.includes(RULE));
  assert.doesNotMatch(orders, /send the file/);
  const handoff = new Context({ services: () => h.services as unknown as RuntimeServices }).checkpoint({ agentId: AGENT, conversationId: chat.id });
  assert.equal(handoff.goal, RULE);
});

test('the person\'s rule, correction, quote and next step stay word for word: fresh, long, two compactions, a restart', async () => {
  const h = world();
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
  const say = (body: string) => {
    const line = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body });
    h.chats.markRead(chat.id, AGENT, line.seq);
    h.clock.advance(60_000);
    return line;
  };
  const reply = (body: string) => { h.chats.send({ conversationId: chat.id, authorId: AGENT, body }); h.clock.advance(30_000); };
  /** A line as a new session reads it: under its chat and number, the person's words unchanged. */
  const line = (said: Line, body: string, replaces?: Line) => new RegExp(`^${replaces ? `\\(replaces ${ref(replaces)}\\) ` : ''}${at(said)} ${escape(body)}$`, 'm');

  const rule = say(RULE);
  reply('Understood: nothing goes public without your OK.');
  const order = say(ORDER);
  reply('Building the installer.');
  const correction = say(CORRECTION);
  const next = say(NEXT);
  reply('On it.');

  const check = (text: string, phase: string, marked: boolean) => {
    assert.match(text, line(rule, RULE), `${phase}: the prohibition, word for word with its chat and number`);
    assert.match(text, line(correction, CORRECTION, marked ? order : undefined), `${phase}: the correction${marked ? ', marked as replacing the order' : ''}`);
    assert.match(text, line(next, NEXT), `${phase}: the next action`);
    if (marked) assert.doesNotMatch(text, line(order, ORDER), `${phase}: the replaced order is no longer an order`);
  };
  check(reads(h.services), 'fresh', false);

  // Hours of work: the person's questions (more than any window of their latest words) and many lines of the agent.
  const chatter = Array.from({ length: 30 }, (_, n) => say(`Question ${n}: how far is the build? ${'Bitte kurz den Stand sagen, mit Logzeile. '.repeat(8)}`));
  for (let n = 0; n < 70; n++) reply(`Status ${n}: the build is at step ${n}.`);
  h.clock.advance(3 * 3_600_000);
  check(reads(h.services), 'long', false);

  // Compaction 1: a handover that never names the rule; the agent marks the correction and takes one question out.
  await compact(h.services, { handover: HANDOVER, replaced: [{ id: order.id, by: correction.id }], done: [chatter[0].id] });
  let text = reads(h.services);
  assert.ok(!HANDOVER.includes('veröffentlichen') && text.includes('Where I stand:'), 'the handover is in, without the rule');
  check(text, 'compaction 1', true);
  assert.doesNotMatch(text, new RegExp(`^${at(chatter[0])} `, 'm'), 'a line taken out leaves the orders');
  assert.match(originalItem(h.services, AGENT, order.id) ?? '', new RegExp(escape(ORDER)), 'the replaced original stays readable');
  assert.match(originalItem(h.services, AGENT, chatter[0].id) ?? '', /Question 0:/, 'so does the one taken out');

  // Compaction 2, straight after: another handover over the first.
  await compact(h.services, { handover: `${HANDOVER} Round 2.` });
  check(reads(h.services), 'compaction 2', true);

  // A restart: new services on the same database.
  const after = world(h.db, h.clock.now() + 60_000);
  text = reads(after.services);
  check(text, 'restart', true);
  assert.match(text, /Round 2\./, 'the last handover too');
  assert.equal(text.split(RULE).length, 2, 'the rule comes once');
});

test('a refused compact changes nothing: a valid done id with a too-short handover leaves the line an order', async () => {
  const h = world();
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
  const rule = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: RULE });
  h.chats.markRead(chat.id, AGENT, rule.seq);
  await assert.rejects(compact(h.services, { done: [rule.id], handover: 'Too short.' }), /too few/, 'the agent hears the call failed');
  assert.equal(new KvRepo(h.db).get('orders', AGENT) ?? undefined, undefined, 'no order was settled');
  assert.equal(new KvRepo(h.db).get('fold', `${AGENT}|${MAIN_THREAD}`) ?? undefined, undefined, 'no fold was stored');
  assert.match(ordersSection(h.services as unknown as RuntimeServices, AGENT), new RegExp(`^${at(rule)} `, 'm'), 'the rule is still the person\'s word to me');
});

test('an open order stays however many newer chats and lines come after it', () => {
  const h = world();
  const first = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
  const rule = h.chats.send({ conversationId: first.id, authorId: HUMAN_ID, body: RULE });
  h.chats.markRead(first.id, AGENT, rule.seq);
  h.clock.advance(60_000);
  // My own status lines in that chat, more than any window of its newest lines …
  for (let n = 0; n < 320; n++) h.chats.send({ conversationId: first.id, authorId: AGENT, body: `Status ${n}.` });
  // … and more newer chats than any window of my newest chats.
  for (let n = 0; n < 25; n++) {
    h.clock.advance(60_000);
    const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
    const line = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: `Task ${n}: check build ${n}.` });
    h.chats.markRead(chat.id, AGENT, line.seq);
  }
  assert.match(reads(h.services), new RegExp(`^${at(rule)} ${escape(RULE)}$`, 'm'), 'the old rule is still there, word for word');
});

test('a correction sent on the same clock tick reads after the order and can replace it, not the other way round', async () => {
  const h = world();
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
  const [order, correction] = ['Release now.', 'STOP the release.'].map((body) => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body }));
  h.chats.markRead(chat.id, AGENT, correction.seq);
  assert.equal(order.createdAt, correction.createdAt, 'the same tick');
  const text = reads(h.services);
  const where = (line: Line) => text.search(new RegExp(at(line)));
  assert.ok(where(order) >= 0 && where(order) < where(correction), 'oldest first, the correction last');
  assert.match(JSON.stringify(await compact(h.services, { replaced: [{ id: ref(correction), by: ref(order) }] })), /not newer/);
  assert.doesNotMatch(JSON.stringify(await compact(h.services, { replaced: [{ id: ref(order), by: ref(correction) }] })), /not newer/);
  assert.match(reads(h.services), new RegExp(`^\\(replaces ${ref(order)}\\) ${at(correction)} `, 'm'));
  assert.doesNotMatch(ordersSection(h.services, AGENT), new RegExp(`^${at(order)} `, 'm'), 'the replaced order is no longer an order');
});

test('on the same tick, the sequence numbers of different chats order nothing between them', async () => {
  const h = world();
  const [a, b] = [1, 2].map(() => h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID }));
  const say = (conversationId: string, body: string) => {
    const line = h.chats.send({ conversationId, authorId: HUMAN_ID, body });
    h.chats.markRead(conversationId, AGENT, line.seq);
    return line;
  };
  const lines = [say(a.id, 'A one.'), say(b.id, 'B one.'), say(a.id, 'A two.'), say(b.id, 'B two.'), say(b.id, 'B three.')];
  const text = reads(h.services);
  const where = (line: Line) => text.search(new RegExp(at(line)));
  assert.ok(lines.every((line) => where(line) >= 0), 'every line is shown');
  const shown = [...lines].sort((x, y) => where(x) - where(y)).map((line) => line.body).join(' ');
  assert.match(shown, /^(A one\. A two\. B one\. B two\. B three\.|B one\. B two\. B three\. A one\. A two\.)$/, 'each chat in its own order, not interleaved by number');
  const [low, , , , high] = lines;
  for (const pair of [{ id: low.id, by: high.id }, { id: high.id, by: low.id }]) {
    assert.match(JSON.stringify(await compact(h.services, { replaced: [pair] })), /not newer/, 'neither chat\'s line counts as the newer one');
  }
});

test('a line taken out stays out however many lines are settled after it; a chat I left drops its ids', async () => {
  const h = world();
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
  const lines = Array.from({ length: 1_202 }, (_, n) => {
    const line = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: `Line ${n}.` });
    h.clock.advance(1_000);
    return line;
  });
  h.chats.markRead(chat.id, AGENT, lines.at(-1)!.seq);
  const [first, ...rest] = lines;
  await compact(h.services, { done: [first.id] });
  for (let n = 0; n < 1_200; n += 100) await compact(h.services, { done: rest.slice(n, n + 100).map((line) => line.id) });
  const text = reads(h.services);
  assert.match(text, new RegExp(`^${at(lines.at(-1)!)} `, 'm'), 'the one open line is an order');
  assert.doesNotMatch(ordersSection(h.services as unknown as RuntimeServices, AGENT), new RegExp(at(first)), 'the first line taken out, 1,200 settlements ago, does not come back');
  const other = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID });
  const gone = h.chats.send({ conversationId: other.id, authorId: HUMAN_ID, body: 'In a chat I leave.' });
  h.chats.markRead(other.id, AGENT, gone.seq);
  await compact(h.services, { done: [gone.id] });
  h.db.run('UPDATE members SET left_at = ? WHERE conversation_id = ? AND member_id = ?', [h.clock.now(), other.id, AGENT]);
  await compact(h.services, { done: [lines.at(-1)!.id] });
  const kept = new KvRepo(h.db).get<{ done: string[] }>('orders', AGENT)!.done;
  assert.equal(kept.length, 1_202, 'every line of my chat, none of the chat I left');
  assert.ok(!kept.includes(gone.id));
});

test('the person\'s lines go to a session once: its mark names the lines, and a mark from before the ids is no section', () => {
  const h = world();
  const key = { agentId: AGENT, conversationId: MAIN_THREAD, engine: 'claude' as const };
  const now = { now: { hash: 'h', title: 'Now' } };
  recordSent(h.db, key, 's1', { sections: now, orders: ['m1', 'm2@5'] }, 1);
  assert.deepEqual(sentTo(h.db, key, 's1'), { sections: now, orders: ['m1', 'm2@5'] });
  new KvRepo(h.db).set(VOLATILE_SENT_NS, `${AGENT}|${MAIN_THREAD}|claude`, { ref: 's1', sections: { ...now, orders: { hash: 'held', title: '' } } }, 2);
  const old = sentTo(h.db, key, 's1')!;
  assert.deepEqual(old, { sections: now }, 'no ids: none of the lines counts as given');
  const next = volatileDelta([{ name: 'now', text: '## Now\n09:05' }], old.sections);
  assert.doesNotMatch(next.text, /No longer current/, 'the old mark is never said to be out of date');
});

/** A line of the person in `conversationId`, read by the agent, a second after the one before. */
function said(h: ReturnType<typeof world>, conversationId: string, body: string) {
  h.clock.advance(1_000);
  const line = h.chats.send({ conversationId, authorId: HUMAN_ID, body });
  h.chats.markRead(conversationId, AGENT, line.seq);
  return line;
}

test('a line the person edits is open again, taken out or replaced; a finished unchanged one stays out', async () => {
  const h = world();
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID, title: 'Planning' });
  const [finished, unchanged, old, by] = ['Review the last draft.', 'Book the room.', 'Ship on Friday.', 'Wait for the review instead.']
    .map((body) => said(h, chat.id, body));
  const open = (line: Line, body: string) => new RegExp(`^${at(line)} ${escape(body)}$`, 'm');
  const settle = { done: [ref(finished), ref(unchanged)], replaced: [{ id: ref(old), by: ref(by) }] };
  await compact(h.services, settle);
  h.clock.advance(1_000);
  h.chats.edit(finished.id, 'Review the amended draft tomorrow.', HUMAN_ID);
  h.chats.edit(old.id, 'Ship on Monday.', HUMAN_ID);
  await compact(h.services, { handover: HANDOVER });
  const text = reads(h.services);
  assert.match(text, open(finished, 'Review the amended draft tomorrow.'), 'the finished request, amended, is open again');
  assert.match(text, open(old, 'Ship on Monday.'), 'so is the replaced one');
  assert.doesNotMatch(text, /\(replaces /, 'the newer line replaced the old words, not these');
  assert.doesNotMatch(text, new RegExp(`^${at(unchanged)} `, 'm'), 'what did not change stays out');
  // The new words can be settled like any line.
  await compact(h.services, settle);
  const after = ordersSection(h.services, AGENT);
  assert.doesNotMatch(after, new RegExp(`^(${at(finished)}|${at(unchanged)}|${at(old)}) `, 'm'));
  assert.match(after, new RegExp(`^\\(replaces ${ref(old)}\\) ${at(by)} `, 'm'));
});

test('the search for a turn never brings back a line a newer one replaced; chat search and restore still read it', async () => {
  const h = world();
  const chat = h.chats.create({ agentIds: [AGENT], createdBy: HUMAN_ID, title: 'Planning' });
  const others = ['sheet', 'mail', 'folder'].map((where) => said(h, chat.id, `The numbers for the Orchidbudget of this quarter are all kept in the ${where}, please look there first.`));
  const old = said(h, chat.id, 'Orchidbudget: ship Friday.');
  const by = said(h, chat.id, 'Wait for the review instead.');
  h.clock.advance(1_000);
  await compact(h.services, { handover: HANDOVER, replaced: [{ id: old.id, by: by.id }] });
  const turn = () => freshText(freshStart(h.services, { agentId: AGENT, thread: MAIN_THREAD, focus: 'Orchidbudget' }));
  const text = turn();
  assert.doesNotMatch(text, /ship Friday/, 'the replaced words do not come back by themselves');
  for (const line of others) assert.ok(text.includes(line.body), `all three places go to lines that still hold: ${line.body}`);
  assert.ok(h.services.chats.search('Orchidbudget', { memberId: AGENT }).some((hit) => hit.message.id === old.id), 'chat search finds it');
  assert.match(originalItem(h.services, AGENT, old.id) ?? '', /ship Friday/, 'restore reads it');
});
