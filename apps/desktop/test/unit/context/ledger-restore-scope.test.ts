// Invented ledger and chat rows only. Count source reads, including ones whose result would be discarded.
import { unbound, restoreRows } from './restore-fixture.ts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { outputProof } from '../../../src/runtime/tools/outputs.ts';
import { ledgerSetup } from './ledger-fixture.ts';
import { LedgerStore } from '../../../src/runtime/context/ledger/store.ts';
import { memoryDb } from '../store/helpers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { ContextLedgerService, KEEP_PIN } from '../../../src/runtime/context/ledger/service.ts';
import { MAX_RESTORE_IDS, restoreFetched, restoreItems } from '../../../src/runtime/context/ledger/restore.ts';
import { receiveLedger } from '../../../src/runtime/devices/sync/ledger.ts';
import { awayLine, fetchAway, visibleBlobs } from '../../../src/runtime/devices/sync/ledger-fetch.ts';
import { mayReceive } from '../../../src/runtime/rpc/scopes.ts';
import { contextTools } from '../../../src/runtime/tools/builtin/context.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const agent = 'ag_fixture_fern';
const thread = 'main';

function fixture(t: TestContext) {
  const db = memoryDb();
  t.after(() => db.close());
  db.exec(`INSERT INTO conversations (id, title, created_by, created_at, updated_at)
    VALUES ('garden', 'Garden', 'human', 1, 1), ('pond', 'Pond', 'human', 1, 1)`);
  db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('garden', ?, 'agent', 1)", [agent]);
  const repo = new MessageRepo(db);
  const reads: string[] = [];
  const services = {
    db, clock: { now: () => 55 }, secrets: { redact: (text: string) => text.replaceAll('fixture-key', '[redacted]') },
    chats: { message(id: string) { reads.push(id); return repo.get(id); } },
  } as unknown as RuntimeServices;
  const ledger = new ContextLedgerService({ services: () => services });
  services.ledger = ledger;
  const originals = t.mock.method(ledger, 'original');
  const queries = t.mock.method(db, 'get');
  const messageQueries = () => queries.mock.calls.filter(({ arguments: [sql] }) => /FROM messages\b/i.test(sql));
  let seq = 0;
  function line(id: string, options: { chat?: string; pruned?: boolean; status?: object; body?: string } = {}) {
    const n = ++seq;
    db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, meta, created_at)
      VALUES (?, ?, ?, 'human', 'human', ?, ?, ?, 1)`,
      [id, options.chat ?? 'garden', n, options.status ? 'status' : 'text', options.body ?? `body ${id}`, JSON.stringify({ status: options.status })]);
    db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, "order", created_at, ref, title,
      state, condensed, mark_reason, pruned_at, pc) VALUES (?, ?, ?, 'message', ?, 1, ?, ?, 'condensed', ?, ?, ?, 'fixture_pc')`,
      [agent, thread, `m${n}`, n, `msg:${id}`, `title ${id}`, `summary ${id}`, `reason ${id}`, options.pruned ? 12 : null]);
    return `m${n}`;
  }
  return { db, services, ledger, line, reads, originals, messageQueries };
}

test('both restore entries need only ledger availability, even with keep and repeated aliases', async t => {
  const { ctx } = restoreRows(t);
  const input = { ids: ['#1', 'M1', 'm1', 'bad', 'bad'], keep: true };
  for (const ledger of [ctx.services.ledger, undefined]) {
    const touched: PropertyKey[] = [];
    const services = new Proxy(ctx.services, {
      get(_target, key) {
        if (key === 'ledger') return ledger;
        touched.push(key);
        throw new Error('unexpected service access');
      },
    });
    const expected = ledger ? 'Nothing restored.\nNo such item in my context: #1, bad, bad.'
      : 'There is no condensed context to restore right now.';
    assert.equal(restoreItems({ ...ctx, services }, input), expected);
    assert.equal(await restoreFetched({ ...ctx, services }, input), expected);
    assert.deepEqual(touched, []);
  }
});

test('restore denies aliases and pruned ids before metadata, hydration or keep', async (t) => {
  const f = restoreRows(t);
  const id = f.line(2, 'fixture-key fern');
  const pruned = f.line(3);
  f.db.run("UPDATE context_items SET state = 'condensed' WHERE item_id = 'm2'");
  f.db.run("UPDATE context_items SET pruned_at = 1 WHERE item_id = 'm3'");
  const list = t.mock.method(f.ledger, 'items');
  const original = t.mock.method(f.ledger, 'original');
  const reads = t.mock.method(f.services.chats, 'message');
  const get = t.mock.method(f.db, 'get');
  const all = t.mock.method(f.db, 'all');
  const result = await restoreFetched(f.ctx, { ids: ['#2', id, 'M2', 'm99', pruned], keep: true });
  assert.equal(result, 'Nothing restored.\nNo such item in my context: #2, m99, m3.');
  assert.equal(get.mock.callCount(), 0);
  assert.equal(all.mock.callCount(), 0);
  assert.doesNotMatch(result, /garden line|fixture-key|Old title|Old summary/);
  assert.equal(list.mock.callCount(), 0);
  assert.equal(original.mock.callCount(), 0);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(f.pin(id), null);
});

test('pruned messages are neutral in restore, direct originals, lists and replay without even a metadata lookup', async (t) => {
  const f = fixture(t);
  const a = f.line('absent', { pruned: true });
  const b = f.line('present', { pruned: true });
  f.db.run("DELETE FROM messages WHERE id = 'absent'");
  f.db.run("UPDATE context_items SET state = 'keep' WHERE item_id = ?", [b]);
  const result = await restoreFetched(unbound(f.services, agent, thread), { ids: [a, b], keep: true });
  assert.match(result, /^Nothing restored/);
  assert.equal(f.originals.mock.callCount(), 0);
  const marker = '[Earlier message unavailable.]';
  const items = f.ledger.items(agent, thread);
  const view = f.ledger.view(agent, thread);
  for (const id of [a, b]) {
    assert.ok(!result.includes(marker));
    assert.deepEqual(f.ledger.original(agent, thread, id), { text: marker, gone: true, pruned: true });
    assert.equal(items.find((item) => item.itemId === id)?.title, marker);
    assert.equal(view.find((item) => item.itemId === id)?.text, marker);
  }
  assert.doesNotMatch(JSON.stringify([result, items, view, f.ledger.lines(agent, thread), f.ledger.lines(agent, thread, { visibleOnly: true })]),
    /absent|present|compacted|pinnedUntil/);
  assert.deepEqual(f.reads, []);
  assert.equal(f.messageQueries().length, 0);
});

test('wrong agent or thread, a nonmember, a departed member and a mismatched reference cannot read a body', async (t) => {
  const f = fixture(t);
  const id = f.line('denied', { chat: 'pond' });
  const left = f.line('departed');
  f.db.run("UPDATE members SET left_at = 4 WHERE conversation_id = 'garden'");
  for (const [who, where] of [['ag_fixture_other', thread], [agent, 'split:fixture']]) {
    assert.match(await restoreFetched(unbound(f.services, who, where), { ids: [id] }), /No such item/);
  }
  assert.equal(f.messageQueries().length, 0);
  f.db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, "order", created_at, ref, title)
    VALUES (?, ?, 'a1', 'assistant', 3, 1, 'msg:denied', 'denied')`, [agent, thread]);
  const result = restoreItems(unbound(f.services, agent, thread), { ids: [id, left, 'a1'], keep: true });
  assert.match(result, /^Nothing restored/);
  assert.equal(f.originals.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify([result, f.ledger.items(agent, thread), f.ledger.view(agent, thread),
    f.ledger.original(agent, thread, id), f.ledger.original(agent, thread, 'a1')]), /denied|departed/);
  assert.deepEqual(f.reads, []);
  for (const { arguments: [sql] } of f.messageQueries()) assert.doesNotMatch(sql, /\*|\bbody\b|\battachments\b/i);
});

test('old echoes are identified from projected status metadata and cannot fall back to a stored preview', (t) => {
  const f = fixture(t);
  const marked = f.line('marked', { status: { type: 'note', text: 'Sprouts', details: { echo: true } } });
  const old = f.line('legacy', { status: { type: 'note', text: 'Waiting: Fern', details: { taskId: 'fixture' } } });
  assert.match(restoreItems(unbound(f.services, agent, thread), { ids: [marked, old] }), /No such item in my context: m1, m2/);
  assert.equal(f.originals.mock.callCount(), 0);
  assert.equal(f.ledger.original(agent, thread, marked), undefined);
  assert.deepEqual(f.ledger.items(agent, thread), []);
  assert.deepEqual(f.ledger.lines(agent, thread), []);
  assert.deepEqual(f.ledger.view(agent, thread), []);
  assert.deepEqual(f.reads, []);
  for (const { arguments: [sql] } of f.messageQueries()) assert.doesNotMatch(sql, /\*|\bbody\b|\battachments\b/i);
  const answer = f.line('answer', { status: { type: 'note', text: 'Answered: Fern', details: { taskId: 'fixture' } } });
  assert.match(restoreItems(unbound(f.services, agent, thread), { ids: [answer] }), /^Nothing restored/);
  assert.equal(f.ledger.original(agent, thread, answer)?.text, 'body answer');
  assert.deepEqual(f.reads, ['answer']);
});

test('only an active agent membership and a settled message can supply ledger words', (t) => {
  const f = fixture(t);
  const id = f.line('lilac');
  for (const [member, state] of [['human', 'final'], ['external', 'final'], ['agent', 'streaming'], ['agent', 'sending'], ['agent', 'unknown']]) {
    f.db.run('UPDATE members SET kind = ?', [member]);
    f.db.run('UPDATE messages SET state = ?', [state]);
    const result = restoreItems(unbound(f.services, agent, thread), { ids: [id], keep: true });
    assert.match(result, /^Nothing restored/);
    assert.doesNotMatch(JSON.stringify([result, f.ledger.items(agent, thread), f.ledger.view(agent, thread),
      f.ledger.original(agent, thread, id)]), /lilac|compacted/);
  }
  assert.deepEqual(f.reads, []);
  assert.equal(f.db.get('SELECT pinned_until FROM context_items')?.pinned_until, null);
});

test('missing or malformed status metadata cannot authorize an original or its preview', (t) => {
  const f = fixture(t);
  const id = f.line('iris', { status: {} });
  for (const meta of ['{}', '{', '{"status":false}', '{"status":{"type":"note"}}', '{"status":{"type":"note","text":"Iris","details":[]}}']) {
    f.db.run('UPDATE messages SET meta = ?', [meta]);
    const result = restoreItems(unbound(f.services, agent, thread), { ids: [id], keep: true });
    assert.match(result, /^Nothing restored/);
    assert.doesNotMatch(JSON.stringify([result, f.ledger.items(agent, thread), f.ledger.view(agent, thread)]), /iris|compacted/i);
  }
  assert.deepEqual(f.reads, []);
  assert.equal(f.originals.mock.callCount(), 0);
});

test('a full-length line and the following status are denied before either lookup', async t => {
  const f = restoreRows(t);
  f.db.run("UPDATE messages SET body = ? WHERE id = 'line1'", ['x'.repeat(20_000)]);
  const later = f.line(2);
  f.db.run("UPDATE messages SET kind = 'status' WHERE id = 'line2'");
  const reads = t.mock.method(f.services.chats, 'message');
  const query = t.mock.method(f.db, 'get');
  assert.equal(restoreItems(f.ctx, { ids: ['m1', later] }), 'Nothing restored.\nNo such item in my context: m1, m2.');
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(query.mock.callCount(), 0);
});

test('even an over-limit batch touches no message metadata', async t => {
  const f = restoreRows(t);
  const ids = ['m1', ...Array.from({ length: MAX_RESTORE_IDS - 1 }, (_, n) => f.line(n + 2))];
  const later = f.line(MAX_RESTORE_IDS + 1);
  const reads = t.mock.method(f.services.chats, 'message');
  const query = t.mock.method(f.db, 'get');
  const result = await restoreFetched(f.ctx, { ids: ['#1', ...ids, later] });
  assert.equal(result, `Nothing restored.\nNo such item in my context: #1, ${[...ids.slice(1), later].join(', ')}.`);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(query.mock.callCount(), 0);
});

test('a deleted source and a failed live read never fall back to ledger words or acquire pins', async t => {
  const f = restoreRows(t);
  const failed = f.line(2);
  f.db.run("DELETE FROM messages WHERE id = 'line1'");
  const reader = t.mock.method(f.services.chats, 'message', () => { throw new Error('fixture read failure'); });
  const result = restoreItems(f.ctx, { ids: ['m1', failed], keep: true });
  assert.match(result, /^Nothing restored/);
  assert.doesNotMatch(result, /title|summary|reason|missing|failed/);
  assert.equal(reader.mock.callCount(), 0);
  assert.equal(f.db.get('SELECT COUNT(*) AS pins FROM context_items WHERE pinned_until IS NOT NULL')?.pins, 0);
});

test('restore never invokes a reader that could return a different revision or identity', async t => {
  const { ctx, services, pin } = restoreRows(t);
  const line = services.chats.message('line1')!;
  for (const change of [{ id: 'other' }, { conversationId: 'other' }, { seq: 2 }, { createdAt: line.createdAt + 1 },
    { state: 'streaming' as const }, { kind: 'status' as const }]) {
    const read = t.mock.method(services.chats, 'message', () => ({ ...line, ...change }));
    const result = restoreItems(ctx, { ids: ['m1'], keep: true });
    assert.equal(read.mock.callCount(), 0);
    assert.equal(result, 'Nothing restored.\nNo such item in my context: m1.');
    assert.equal(pin('m1'), null);
    read.mock.restore();
  }
});

test('a live read must still match the message admitted by the metadata check', (t) => {
  const f = fixture(t);
  const id = f.line('daisy');
  f.db.run("UPDATE context_items SET state = 'keep'");
  const line = new MessageRepo(f.db).get('daisy')!;
  for (const change of [{ id: 'aster' }, { conversationId: 'pond' }, { state: 'streaming' as const },
    { kind: 'status' as const, meta: { status: { type: 'model_switched' as const, text: 'Imaginary switch' } } }]) {
    const read = t.mock.method(f.services.chats, 'message', () => ({ ...line, ...change }));
    const result = restoreItems(unbound(f.services, agent, thread), { ids: [id], keep: true });
    assert.match(result, /^Nothing restored/);
    assert.doesNotMatch(JSON.stringify([result, f.ledger.original(agent, thread, id), f.ledger.view(agent, thread)]), /daisy|aster|switch/);
    read.mock.restore();
  }
  assert.equal(f.db.get('SELECT pinned_until FROM context_items')?.pinned_until, null);
});

test('capture checks current agent membership before requesting a page of chat bodies', (t) => {
  const f = fixture(t);
  const pages: string[] = [];
  f.services.chats.messages = (id) => { pages.push(id); return []; };
  const run = { agentId: agent, thread, fromSeq: 0, seenSeq: 1, engine: 'fixture', model: 'fixture' };
  f.ledger.capture({ ...run, runId: 'seed', conversationId: 'garden' });
  f.ledger.capture({ ...run, runId: 'water', conversationId: 'pond' });
  f.db.run('UPDATE members SET left_at = 2');
  f.ledger.capture({ ...run, runId: 'sprout', conversationId: 'garden' });
  assert.deepEqual(pages, ['garden']);
});

test('a pruned peer row cannot start a fetch or a background retry', async (t) => {
  const f = fixture(t);
  f.db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, "order", created_at, ref, pc, pruned_at)
    VALUES (?, ?, 'a1', 'assistant', 1, 1, 'item:fixture_remote', 'fixture_pc', 4)`, [agent, thread]);
  await fetchAway(f.services, agent, thread, ['a1']);
  assert.equal(awayLine(f.services, agent, thread, 'a1'), undefined);
  assert.deepEqual(f.reads, []);
});

test('a kept reply cannot reopen a pruned or condensed target during replay', (t) => {
  const f = fixture(t);
  f.line('pruned', { pruned: true });
  f.line('condensed');
  f.line('reply');
  f.db.run("UPDATE context_items SET state = 'keep' WHERE item_id IN ('m1', 'm3')");
  for (const target of ['pruned', 'condensed']) {
    f.db.run("UPDATE messages SET reply_to = ? WHERE id = 'reply'", [target]);
    const view = f.ledger.view(agent, thread);
    assert.match(view[1].text, /summary condensed/);
    assert.match(view[2].text, /body reply/);
    assert.doesNotMatch(JSON.stringify(view), /body pruned|body condensed/);
  }
  assert.deepEqual(f.reads, ['reply', 'reply']);
  f.db.run("UPDATE context_items SET state = 'keep' WHERE item_id = 'm2'");
  assert.match(f.ledger.view(agent, thread)[2].text, /body condensed/, 'an eligible quote stays');
});

test('capture keeps the quoted words out of a reply title while replay can still show them', (t) => {
  const f = fixture(t);
  f.line('bluebell');
  f.db.run("UPDATE context_items SET state = 'keep'");
  f.db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, reply_to, created_at)
    VALUES ('reply', 'garden', 2, 'human', 'human', 'Invented reply', 'bluebell', 2)`);
  const repo = new MessageRepo(f.db);
  f.services.chats.messages = () => [repo.get('reply')!];
  f.ledger.capture({ agentId: agent, thread, conversationId: 'garden', runId: 'bloom',
    fromSeq: 1, seenSeq: 2, engine: 'fixture', model: 'fixture' });
  assert.equal(f.db.get("SELECT title FROM context_items WHERE ref = 'msg:reply'")?.title, 'Message #2');
  assert.match(f.ledger.view(agent, thread)[1].text, /body bluebell/);
});

test('stored reply and edit titles cannot replay the words of a pruned target', (t) => {
  const f = fixture(t);
  f.line('mallow', { pruned: true });
  const reply = f.line('reply');
  const edit = f.line('edit', { status: { type: 'note', text: 'Imaginary edit', details: { edited: 'mallow' } } });
  f.db.run("UPDATE messages SET reply_to = 'mallow' WHERE id = 'reply'");
  f.db.run("UPDATE context_items SET title = 'quoted mallow'");
  const result = restoreItems(unbound(f.services, agent, thread), { ids: [reply, edit] });
  assert.match(result, /^Nothing restored/);
  assert.equal(f.ledger.original(agent, thread, reply)?.text, 'body reply');
  assert.doesNotMatch(JSON.stringify([result, f.ledger.items(agent, thread), f.ledger.lines(agent, thread),
    f.ledger.view(agent, thread)]), /mallow/);
  assert.ok(!f.reads.includes('mallow'));
});

test('a reply never fetches a quote from another chat or falls back after a mismatched read', (t) => {
  const f = fixture(t);
  f.line('petal');
  f.line('reply');
  f.db.run("UPDATE context_items SET state = 'keep'");
  f.db.run("UPDATE messages SET reply_to = 'petal' WHERE id = 'reply'");
  f.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('pond', ?, 'agent', 1)", [agent]);
  f.db.run("UPDATE messages SET conversation_id = 'pond' WHERE id = 'petal'");
  assert.doesNotMatch(f.ledger.view(agent, thread)[1].text, /petal/);
  assert.deepEqual(f.reads, ['petal', 'reply'], 'the target is read only as its own kept line');
  f.db.run("UPDATE messages SET conversation_id = 'garden' WHERE id = 'petal'");
  const repo = new MessageRepo(f.db);
  const read = t.mock.method(f.services.chats, 'message', (id: string) => {
    const message = repo.get(id)!;
    return id === 'petal' ? { ...message, id: 'different' } : message;
  });
  const view = f.ledger.view(agent, thread);
  assert.match(view[1].text, /body reply/);
  assert.doesNotMatch(JSON.stringify(view), /petal/);
  assert.deepEqual(read.mock.calls.map((call) => call.arguments), [['petal'], ['reply'], ['petal']]);
});

test('context.restore cannot select another thread through arguments or fall back to a chat sequence', async (t) => {
  const f = fixture(t);
  f.line('main-only');
  const restore = contextTools.find((tool) => tool.name === 'context.restore')!;
  const ctx = { services: f.services, agent: { id: agent }, split: { splitId: 'fixture' } } as ToolContext;
  const result = await restore.run({ ids: ['#1'], thread, agentId: agent }, ctx);
  assert.match(JSON.stringify(result), /No such item/);
  assert.equal(f.originals.mock.callCount(), 0);
  assert.deepEqual(f.reads, []);
});

test('journal integrity distinguishes an exact original while v1 denies all three', async (t) => {
  const f = fixture(t);
  f.line('unrequested');
  f.db.run("INSERT INTO runs (id, agent_id, trigger, status) VALUES ('fixture_run', ?, 'message', 'done')", [agent]);
  f.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at)
    VALUES ('call_3', 'fixture_run', 2, 'tool_call', 'tasks.list', '{"callId":"three"}', 1)`);
  for (const [i, name] of ['shell', null, 'tasks.list'].entries()) {
    const n = i + 1;
    if (name) f.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at)
      VALUES (?, 'fixture_run', ?, 'tool_result', ?, ?, 1)`, [`fixture_${n}`, n, name, JSON.stringify({ ...(n === 3 ? { callId: 'three' } : {}), output: `result ${n}`, outputProof: outputProof([`result ${n}`]) })]);
    f.db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, run_id, "order", created_at, ref, title, state, origin_engine)
      VALUES (?, ?, ?, 'tool', 'fixture_run', ?, 1, ?, ?, 'hidden', 'codex')`,
      [agent, thread, `t${n}`, n + 1, `item:fixture_${n}`, `preview ${n}`]);
  }
  const result = await restoreFetched(unbound(f.services, agent, thread), { ids: ['t1', 't2', 't3'] });
  assert.match(result, /^Nothing restored/);
  assert.equal(f.originals.mock.callCount(), 0);
  assert.equal(f.ledger.original(agent, thread, 't3')?.text, 'result 3');
  assert.doesNotMatch(result, /Earlier native shell or script calls omitted/);
  assert.match(result, /No such item in my context: t1, t2, t3\./);
  assert.doesNotMatch(result, /\[t2\]|origin could not be verified|Original unavailable/);
  assert.equal(restoreItems(unbound(f.services, agent, thread), { ids: ['t2'] }),
    restoreItems(unbound(f.services, agent, thread), { ids: ['t99'] }).replaceAll('t99', 't2'));
  assert.doesNotMatch(result, /preview [12]|result [12]/);
  assert.doesNotMatch(result, /result 3/);
  assert.equal(f.messageQueries().length, 0);
  assert.deepEqual(f.reads, []);
});

test('unlinked peers cannot fetch, and external agents receive only their own chat without echoes', async (t) => {
  const f = fixture(t);
  await assert.rejects(receiveLedger(f.services, { op: 'fetch', agentId: agent, ids: ['fixture'] }, 'unlinked'), /takes no record request/);
  const scope = { kind: 'external', conversationId: 'garden', memberId: 'ext:fixture', tokenId: 'fixture' } as const;
  const line = { state: 'final', kind: 'text', meta: {} };
  const echo = { ...line, kind: 'status', meta: { status: { type: 'model_switched', text: 'Fixture' } } };
  assert.equal(mayReceive(scope, 'chat:garden', 'message.created', line), true);
  assert.equal(mayReceive(scope, 'chat:pond', 'message.created', line), false);
  assert.equal(mayReceive(scope, 'chat:garden', 'message.created', echo), false);
  assert.equal(mayReceive(scope, 'chat:garden', 'message.updated', echo), false);
});

test('unresolved result: independent visibility only, no data reads, pins, stale warnings or aggregate weight', async (t) => {
  const h = ledgerSetup();
  t.after(() => { h.cleanup(); h.db.close(); });
  const { ledger, db, services, tom } = h;
  const run = h.turn();
  h.ourCall(run, 'knowledge.remember', { body: 'private argument' }, 'private output'.repeat(500), 'c1');
  h.ourCall(run, 'knowledge.remember', { body: 'other argument' }, 'other output'.repeat(500), 'c2');
  await h.journal.settled();
  assert.equal(ledger.original(tom.id, thread, 't1')?.text, 'private output'.repeat(500));
  ledger.mark(tom.id, thread, [
    { itemId: 't1', by: 'stale', state: 'condensed', condensed: 'private summary', reason: 'private reason' },
    { itemId: 't2', by: 'window', state: 'hidden', reason: 'control sibling' },
  ]);
  assert.throws(() => ledger.rebuilt(tom.id, thread, ledger.projection(tom.id, thread)), /incomplete/, 'opaque change cannot be acknowledged');
  db.run("UPDATE context_items SET applied = state"); // seed historical state, not a successful rebuild
  // Historical conflict: pinned and marked stale. Automatic marks may
  // no longer create this state, but old records still need the same gate.
  db.run("UPDATE context_items SET state = 'keep', pinned_until = ? WHERE item_id = 't1'", [KEEP_PIN]);
  assert.equal(ledger.fork(tom.id, thread, 'split:copy', run), 2);
  const store = new LedgerStore(db);
  const reads: string[] = [];
  db.raw.function('watch_original', { deterministic: true }, (id, value) => {
    reads.push(String(id));
    return value;
  });
  db.raw.exec(`ALTER TABLE run_items RENAME COLUMN data TO raw_fixture_data;
    ALTER TABLE run_items ADD COLUMN data TEXT GENERATED ALWAYS AS (watch_original(id,raw_fixture_data)) VIRTUAL`);
  reads.length = 0; // ALTER validates the generated column.
  const path = t.mock.method(h.files, 'path');
  const message = t.mock.method(services.chats, 'message');
  const tool = contextTools.find(tool => tool.name === 'context.restore')!;
  const throughTool = async (id: string, splitId?: string) => JSON.stringify(await tool.run(
    { ids: [id], agentId: 'not-the-caller', thread: 'main', keep: true },
    { services, agent: tom, ...(splitId ? { split: { splitId } } : {}) } as ToolContext));
  const unknown = await throughTool('t99');
  const marker = 'Original unavailable';
  for (const [scope, split] of [['main', undefined], ['split:copy', 'copy']] as const) {
    const direct = ledger.original(tom.id, scope, 't1');
    assert.deepEqual(direct, { text: marker, pruned: false, withheld: 'unverified' });
    const text = await throughTool('t1', split);
    assert.equal(text, unknown.replaceAll('t99', 't1'));
    const item = ledger.items(tom.id, scope).find(row => row.itemId === 't1')!;
    assert.deepEqual([item.title, item.pruned, item.tokens, item.ref], [marker, undefined, 0, undefined]);
    const view = ledger.view(tom.id, scope);
    assert.deepEqual(view.map(row => [row.itemId, row.text, row.call, row.stamp, row.runId, row.origin]),
      [['t1', marker, undefined, undefined, undefined, {}]]);
    assert.doesNotMatch(JSON.stringify([text, view, item]), /private|other output|original is gone|pruned/i);
    assert.equal(store.pinnedTokens(tom.id, scope, KEEP_PIN), 0);
    assert.deepEqual(ledger.pinnedIds(tom.id, scope, 0), []);
    assert.deepEqual(ledger.traceView(tom.id, scope, 10), []);
    assert.deepEqual(ledger.fileCalls(tom.id, scope), []);
    assert.equal(ledger.needsRebuild(tom.id, scope), undefined);
    assert.equal(ledger.foldPending(tom.id, scope), false);
    assert.equal(store.callItems(tom.id, scope, 'knowledge.remember').size, 0);
    assert.ok(!ledger.items(tom.id, scope, { fields: 'versions' }).some(row => row.itemId === 't1'));
    assert.equal(store.row(tom.id, scope, 't1')?.marked_by, 'stale', 'no restore mark');
  }
  assert.equal(await throughTool('t1', 'unrelated'), unknown.replaceAll('t99', 't1'), 'arguments cannot select main');
  db.run("UPDATE context_items SET state = 'condensed', applied = 'keep' WHERE item_id = 't1'");
  assert.deepEqual(ledger.pendingStale(tom.id, thread), []);
  assert.ok(!ledger.noticeMarks(tom.id, thread).some(row => row.itemId === 't1'));
  assert.equal(ledger.foldPending(tom.id, thread), false);
  assert.equal(ledger.needsRebuild(tom.id, thread), undefined);
  const absent = async () => {
    assert.equal(ledger.original(tom.id, thread, 't1'), undefined);
    assert.equal(await throughTool('t1'), unknown.replaceAll('t99', 't1'));
    assert.ok(!ledger.items(tom.id, thread).some(row => row.itemId === 't1'));
    assert.ok(!ledger.items(tom.id, thread, { fields: 'versions' }).some(row => row.itemId === 't1'));
    assert.deepEqual(ledger.view(tom.id, thread), []);
    assert.deepEqual(ledger.pendingStale(tom.id, thread), []);
    assert.deepEqual(ledger.pinnedIds(tom.id, thread, 0), []);
    assert.equal(ledger.needsRebuild(tom.id, thread), undefined);
  };
  db.run("UPDATE members SET kind = 'external' WHERE member_id = ?", [tom.id]);
  await absent();
  db.run("UPDATE members SET kind = 'agent', left_at = 10 WHERE member_id = ?", [tom.id]);
  await absent();
  db.run("UPDATE members SET left_at = NULL WHERE member_id = ?", [tom.id]);
  db.run("UPDATE context_items SET state = 'hidden' WHERE item_id = 't1' AND conversation_id = 'main'");
  assert.equal(await throughTool('t1'), unknown.replaceAll('t99', 't1'), 'hidden ambiguity gets no marker');
  assert.equal(await throughTool('t1', 'copy'), unknown.replaceAll('t99', 't1'));
  assert.equal(ledger.original(tom.id, 'split:copy', 't1')?.text, marker, 'fork visibility is independent');
  db.run("UPDATE context_items SET state = 'condensed', run_id = NULL WHERE item_id = 't1'");
  await absent();
  db.run("UPDATE context_items SET run_id = ?, ref = 'item:missing' WHERE item_id = 't1'", [run]);
  await absent();
  assert.deepEqual(reads, [], 'not even SQL JSON key projection on the opaque rows');
  assert.equal(path.mock.callCount(), 0);
  assert.equal(message.mock.callCount(), 0);
});

function observeJournal(h: Pick<ReturnType<typeof ledgerSetup>, 'db'>) {
  const reads: string[] = [];
  h.db.raw.function('watch_payload', { deterministic: true }, (id, value) => {
    reads.push(String(id));
    return value;
  });
  h.db.raw.exec(`ALTER TABLE run_items RENAME COLUMN data TO raw_fixture_data;
    ALTER TABLE run_items ADD COLUMN data TEXT GENERATED ALWAYS AS (watch_payload(id,raw_fixture_data)) VIRTUAL`);
  reads.length = 0;
  return reads;
}

test('unnamed and incomplete pairs stay unread even with proof, membership and a running turn', async t => {
  const h = restoreRows(t);
  const { db, ctx, ledger, services, agent, pin } = h;
  const output = 'private output';
  const proof = { output, outputProof: outputProof([output]) };
  // Neither managed flags, a proof without a call, nor another call of the
  // right name under the wrong key may authorize even a JSON projection.
  for (const [seq, kind, name, key, data] of [
    [1, 'tool_call', 'exec', null, { callId: 'native', own: true, managed: true, args: 'private source' }],
    [2, 'tool_result', null, null, { callId: 'native', managed: true, ...proof }],
    [3, 'tool_result', 'ordinary', null, proof],
    [4, 'tool_call', 'ordinary', 'capture:other', { callId: 'orphan', args: 'private args' }],
    [5, 'tool_result', 'ordinary', 'capture:orphan:result', { callId: 'orphan', ...proof }],
  ] as const) {
    db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, idem_key, data, created_at)
      VALUES (?, 'capture', ?, ?, ?, ?, ?, 1)`, ['denied' + seq, seq, kind, name, key, JSON.stringify(data)]);
  }
  const ids = ['t1', 't2', 't3'];
  for (const [i, seq] of [2, 3, 5].entries()) {
    db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, run_id, "order", created_at, ref,
        state, title, condensed, mark_reason, origin_engine, pc)
      VALUES (?, 'main', ?, 'tool', 'capture', ?, 1, ?, 'condensed', 'private title', 'private summary',
        'private reason', 'codex', ?)`, [agent.id, ids[i], seq, 'item:denied' + seq, i === 2 ? 'peer' : null]);
  }
  const reads = observeJournal(h);
  for (const column of ['title', 'condensed', 'mark_reason']) {
    db.exec(`ALTER TABLE context_items RENAME COLUMN ${column} TO stored_${column};
      ALTER TABLE context_items ADD COLUMN ${column} TEXT GENERATED ALWAYS AS
        (CASE WHEN kind = 'tool' THEN watch_payload(item_id, stored_${column}) ELSE stored_${column} END) VIRTUAL`);
  }
  reads.length = 0;
  const message = t.mock.method(services.chats, 'message');
  const path = t.mock.method(services.files, 'path');
  const mark = t.mock.method(ledger, 'mark');
  const online = t.mock.fn(() => false);
  const call = t.mock.fn(async () => ({}));
  Object.assign(services, { devices: { online, call } });
  const get = t.mock.method(db, 'get');
  const all = t.mock.method(db, 'all');
  assert.equal(await restoreFetched(ctx, { ids, keep: true }), 'Nothing restored.\nNo such item in my context: t1, t2, t3.');
  assert.equal(get.mock.callCount(), 0);
  assert.equal(all.mock.callCount(), 0);
  for (const id of ids) {
    assert.equal(pin(id), null);
    assert.deepEqual(ledger.original(agent.id, thread, id), {
      text: '[Earlier tool result withheld. Its authorization cannot be verified.]', withheld: 'blocked', pruned: true,
    });
    assert.equal(awayLine(services, agent.id, thread, id), undefined);
  }
  const view = ledger.view(agent.id, thread);
  assert.deepEqual(view.map(row => [row.itemId, row.call, row.stamp]), ids.map(id => [id, undefined, undefined]));
  assert.doesNotMatch(JSON.stringify([view, ledger.items(agent.id, thread)]), /private/);
  assert.deepEqual(ledger.traceView(agent.id, thread, 10), []);
  assert.deepEqual(ledger.fileCalls(agent.id, thread), []);
  assert.deepEqual(ledger.pinnedIds(agent.id, thread, 0), []);
  assert.deepEqual(visibleBlobs(services, agent.id), []);
  await fetchAway(services, agent.id, thread, ids);
  for (const query of [...get.mock.calls, ...all.mock.calls]) {
    if (/\bmessages\b/i.test(query.arguments[0])) assert.doesNotMatch(query.arguments[0], /\bbody\b|SELECT \*/i);
  }
  assert.deepEqual(reads, [], 'no journal JSON or ledger words');
  for (const spy of [message, path, mark, online, call]) assert.equal(spy.mock.callCount(), 0);
});

test('registry: context results never cross a resend boundary, even during a call or through tools.call', async t => {
  const h = restoreRows(t);
  const { services, db, ledger, ctx } = h;
  const { runId } = ctx;
  db.run("UPDATE messages SET body = 'only for current grant' WHERE id = 'line1'");
  const registry = new Registry({ services: () => services });
  for (const tool of contextTools) registry.register(tool);
  let executions = 0;
  registry.register({ name: 'fixture.read', description: 'fixture', category: 'read', inputSchema: { type: 'object' },
    run: async () => ({ content: [{ type: 'text', text: 'safe ' + ++executions }] }) });
  const { services: _services, ...base } = ctx;
  const again = (id: string) => registry.call('tools.call', { name: 'context.restore', args: { ids: ['m1'], keep: true } }, base, id);
  const control = (id: string) => registry.call('fixture.read', {}, base, id);
  const mark = t.mock.method(ledger, 'mark');
  const writes = () => mark.mock.calls.filter(({ arguments: args }) => args[2].some(m => m.by === 'restore')).length;
  const [initial, simultaneous] = await Promise.all([again('original'), again('original')]);
  assert.deepEqual(initial.content, [{ type: 'text', text: 'Nothing restored.\nNo such item in my context: m1.' }]);
  const denied = await again('original');
  assert.ok(denied.isError);
  assert.deepEqual(simultaneous, denied);
  assert.match(JSON.stringify(denied), /fresh result/);
  assert.doesNotMatch(JSON.stringify(denied), /only for current grant|context.restore|m1/);
  assert.equal(writes(), 0);
  const safe = await control('safe');
  assert.deepEqual((await control('safe')).content, safe.content);
  assert.equal(executions, 1, 'ordinary idempotent replay unchanged');
  assert.deepEqual(await again('safe'), denied, 'fresh requester');
  for (const [name, args] of [['context.list', {}], ['context.fold', { hide: ['t1'] }]] as const) {
    const through = (key: string) => registry.call('tools.call', { name, args }, base, key);
    assert.ok(!(await through(name)).isError);
    assert.deepEqual(await through(name), denied);
    assert.deepEqual(await control(name), denied, 'fresh-only producer');
    assert.deepEqual(await through('safe'), denied, 'fresh-only requester');
  }
  const restore = registry.get('context.restore')!;
  const run = restore.run.bind(restore);
  const ready = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  t.mock.method(restore, 'run', async (...args: Parameters<typeof run>) => {
    const output = await run(...args);
    ready.resolve();
    await resume.promise;
    return output;
  });
  const first = again('pending');
  await ready.promise;
  db.run("UPDATE members SET left_at = 55 WHERE member_id = ? AND conversation_id = 'garden'", ['human']);
  try {
    assert.deepEqual(await again('pending'), denied);
    assert.deepEqual(await control('pending'), denied, 'fresh producer, other requester');
  } finally { resume.resolve(); }
  assert.deepEqual((await first).content, initial.content);
  assert.match(JSON.stringify(await again('new')), /No such item/);
  assert.equal(writes(), 0);
  db.run("UPDATE run_items SET name = NULL WHERE idem_key = ?", [runId + ':safe:result']);
  const reads = observeJournal(h);
  for (const key of ['original', 'pending', 'safe', 'context.list', 'context.fold']) {
    assert.deepEqual(await again(key), denied);
    assert.deepEqual(await control(key), denied, 'no old or unidentifiable producer');
  }
  assert.deepEqual(reads, []);
  assert.equal(writes(), 0);
  assert.equal(executions, 1);
});

test('named hidden results: internal policy only; no projections, counts or PC preflight reads', async t => {
  const h = ledgerSetup();
  t.after(() => { h.cleanup(); h.db.close(); });
  const { tom, services, db, ledger } = h;
  const run = h.turn();
  h.ourCall(run, 'tasks.list', {}, 'fixture A'.repeat(650), 'alpha');
  h.ourCall(run, 'tasks.list', {}, 'fixture B'.repeat(650), 'beta');
  await h.journal.settled();
  db.run("UPDATE context_items SET pc = 'fixture-pc'");
  assert.match(ledger.original(tom.id, thread, 't1')!.text, /fixture A/);
  assert.match(await restoreFetched(unbound(services, tom.id, thread), { ids: ['t1'] }), /^Nothing restored/);
  db.run(`UPDATE context_items SET state = 'hidden', marked_by = 'fold', pinned_until = ?, mark_reason = 'private'
    WHERE item_id = 't2'`, [KEEP_PIN]);
  const store = new LedgerStore(db);
  const reads = observeJournal(h);
  const path = t.mock.method(h.files, 'path');
  assert.equal(store.row(tom.id, thread, 't2')?.state, 'hidden');
  assert.deepEqual(ledger.items(tom.id, thread).map(row => [row.itemId, row.title]), [['t1', 'Original unavailable']]);
  assert.deepEqual(ledger.items(tom.id, thread, { fields: 'versions' }), []);
  assert.deepEqual(ledger.view(tom.id, thread).map(row => [row.itemId, row.text]), [['t1', 'Original unavailable']]);
  assert.deepEqual(ledger.noticeMarks(tom.id, thread), []);
  assert.deepEqual(ledger.pinnedIds(tom.id, thread, 0), []);
  assert.equal(store.pinnedTokens(tom.id, thread, KEEP_PIN), 0);
  assert.equal(ledger.needsRebuild(tom.id, thread), undefined);
  assert.equal(ledger.foldPending(tom.id, thread), false);
  assert.deepEqual(ledger.pendingStale(tom.id, thread), []);
  assert.deepEqual(ledger.fileCalls(tom.id, thread), []);
  assert.deepEqual(ledger.traceView(tom.id, thread, 10), []);
  assert.equal(awayLine(services, tom.id, thread, 't1'), undefined);
  assert.match(await restoreFetched(unbound(services, tom.id, thread), { ids: ['t1'] }), /No such item/);
  db.run('UPDATE members SET left_at = 55 WHERE member_id = ?', [tom.id]);
  assert.deepEqual(ledger.items(tom.id, thread), []);
  for (const id of ['t1', 't2']) {
    assert.equal(await restoreFetched(unbound(services, tom.id, thread), { ids: [id] }),
      restoreItems(unbound(services, tom.id, thread), { ids: ['t99'] }).replaceAll('t99', id));
  }
  assert.deepEqual(reads, []);
  assert.equal(path.mock.callCount(), 0);
});

test('capture: an opaque companion cannot supply any preview or observation, even on an update', t => {
  const h = ledgerSetup();
  t.after(() => { h.cleanup(); h.db.close(); });
  const { tom, db, ledger, journal } = h;
  const runId = h.turn();
  h.ourCall(runId, 'tasks.list', { what: 'ordinary' }, 'accepted', 'good');
  assert.match(ledger.items(tom.id, thread)[0].title, /ordinary/);
  const call = journal.item(runId, { kind: 'tool_call', name: 'files.read', data: { callId: 'denied', args: { path: 'fixture-private' } }, effectStatus: 'none' });
  db.run(`INSERT INTO context_items(agent_id, conversation_id, item_id, kind, run_id, "order", created_at, ref, state)
    VALUES (?, 'main', 't2', 'tool', ?, 2, 1, ?, 'hidden')`, [tom.id, runId, 'item:' + call.id]);
  const result = journal.item(runId, { kind: 'tool_result', name: 'files.read', data: { callId: 'denied', output: 'private payload' }, effectStatus: 'none' });
  const receipt = () => db.get("SELECT title, tokens, bytes FROM context_items WHERE ref = ?", ['item:' + result.id]);
  assert.deepEqual({ ...receipt() }, { title: 'Original unavailable', tokens: 0, bytes: 0 });
  assert.equal(db.get("SELECT json_extract(data, '$.fileObservation') AS seen FROM run_items WHERE id = ?", [result.id])?.seen, null);
  const reads = observeJournal(h);
  h.bus.emit('run.item', result);
  assert.deepEqual(reads, []);
  assert.deepEqual({ ...receipt() }, { title: 'Original unavailable', tokens: 0, bytes: 0 });
});

test('visible named blocked and pruned rows: display only, no original weight; hidden or without membership: unknown', t => {
  const h = ledgerSetup();
  t.after(() => { h.cleanup(); h.db.close(); });
  const { db, tom, services, ledger } = h;
  const run = h.turn();
  h.ourCall(run, 'shell', {}, 'do not read', 'blocked');
  h.ourCall(run, 'tasks.list', {}, 'old text', 'pruned');
  db.run(`UPDATE context_items SET tokens = 5000, pinned_until = ?, marked_by = 'fold', state = 'condensed',
    condensed = 'visible preview', pruned_at = CASE WHEN item_id = 't2' THEN 5 END`, [KEEP_PIN]);
  const reads = observeJournal(h);
  const store = new LedgerStore(db);
  assert.match(ledger.original(tom.id, thread, 't1')!.text, /omitted/);
  assert.deepEqual(ledger.original(tom.id, thread, 't2'), { text: 'visible preview', pruned: true });
  assert.deepEqual(ledger.items(tom.id, thread).map(row => [row.tokens, row.pinnedUntil]), [[0, undefined], [0, undefined]]);
  assert.deepEqual(ledger.items(tom.id, thread, { fields: 'versions' }), []);
  assert.equal(ledger.needsRebuild(tom.id, thread), undefined);
  assert.equal(ledger.foldPending(tom.id, thread), false);
  assert.equal(store.pinnedTokens(tom.id, thread, KEEP_PIN), 0);
  assert.deepEqual(ledger.pinnedIds(tom.id, thread, 0), []);
  assert.deepEqual(ledger.noticeMarks(tom.id, thread), []);
  const unknown = restoreItems(unbound(services, tom.id, thread), { ids: ['t99'] });
  const absent = () => {
    assert.deepEqual(ledger.items(tom.id, thread), []);
    assert.deepEqual(ledger.view(tom.id, thread), []);
    for (const id of ['t1', 't2']) assert.equal(restoreItems(unbound(services, tom.id, thread), { ids: [id] }), unknown.replaceAll('t99', id));
  };
  ledger.mark(tom.id, thread, ['t1', 't2'].map(itemId => ({ itemId, state: 'hidden', by: 'fold', reason: 'fixture' })));
  assert.equal(ledger.foldPending(tom.id, thread), false, 'unverified entries never create a trusted invalidation');
  absent();
  db.run("UPDATE context_items SET state = 'keep'");
  db.run("UPDATE runs SET conversation_id = NULL WHERE id = ?", [run]);
  absent();
  assert.deepEqual(reads, []);
});

test('hidden legacy omission from an inferred call name or unmarked script is also unknown', t => {
  const h = ledgerSetup();
  t.after(() => { h.cleanup(); h.db.close(); });
  const { db, tom, services, ledger } = h;
  h.ourCall(h.turn(), 'shell', {}, 'legacy', 'shell-id');
  h.ourCall(h.turn(), 'exec', {}, 'unmanaged', 'exec-id');
  db.run("UPDATE run_items SET name = NULL WHERE kind = 'tool_result' AND name = 'shell'");
  const unknown = restoreItems(unbound(services, tom.id, thread), { ids: ['t99'] });
  for (const id of ['t1', 't2']) {
    assert.equal(ledger.original(tom.id, thread, id)?.withheld, 'blocked');
    db.run("UPDATE context_items SET state = 'hidden' WHERE item_id = ?", [id]);
    assert.equal(restoreItems(unbound(services, tom.id, thread), { ids: [id] }), unknown.replaceAll('t99', id));
  }
});

test('the tool cannot take a person from arguments, and current denials never read or pin', async t => {
  const { ctx, db, services, ledger, pin } = restoreRows(t);
  const at = 10;
  const personId = 'human';
  db.run("INSERT INTO tokens (id, kind, hash, scope, created_at) VALUES ('fixture', 'phone', 'fixture', '{}', 1)");
  const tool = contextTools.find(tool => tool.name === 'context.restore')!;
  const reads = t.mock.method(services.chats, 'message');
  const originals = t.mock.method(ledger, 'original');
  const marks = t.mock.method(ledger, 'mark');
  const queries = t.mock.method(db, 'get');
  const all = t.mock.method(db, 'all');
  const tx = t.mock.method(db, 'tx');
  const forged = { restoreScope: { personId, tokenId: 'fixture', deviceId: 'phone' }, personId };
  const claimed = { ...ctx, ...forged };
  const args = { ids: ['m1'], keep: true };
  const denied = async (context: ToolContext) => {
    const out = await tool.run({ ...args, ...forged }, context);
    assert.match(JSON.stringify(out), /Nothing restored/);
    assert.doesNotMatch(JSON.stringify(out), /garden line|Old title|Old summary/);
    assert.equal(reads.mock.callCount(), 0);
    assert.equal(originals.mock.callCount(), 0);
    assert.equal(marks.mock.callCount(), 0);
  };
  await denied(ctx);
  assert.equal(queries.mock.callCount(), 0, 'no metadata lookup without a session');
  db.run('UPDATE tokens SET revoked_at = 1 WHERE id = ?', [forged.restoreScope.tokenId]);
  await denied(claimed);
  db.run('UPDATE tokens SET revoked_at = NULL WHERE id = ?', [forged.restoreScope.tokenId]);
  const joined = (time: number) => db.run("UPDATE members SET joined_at = ? WHERE conversation_id = 'garden' AND member_id = ?", [time, personId]);
  joined(at + 1);
  await denied(claimed);
  joined(at);
  assert.ok(ctx.conversationId);
  db.run("UPDATE runs SET conversation_id = ? WHERE id = 'capture'", [ctx.conversationId]);
  await denied(claimed);
  db.run("UPDATE runs SET conversation_id = 'garden' WHERE id = 'capture'");
  db.run("UPDATE members SET left_at = ? WHERE conversation_id = 'garden' AND member_id = ?", [at + 1, ctx.agent.id]);
  await denied(claimed);
  db.run("UPDATE members SET left_at = NULL WHERE conversation_id = 'garden' AND member_id = ?", [ctx.agent.id]);
  await denied(claimed);
  assert.match(JSON.stringify(await tool.run(args, ctx)), /Nothing restored/);
  assert.equal(queries.mock.callCount(), 0);
  assert.equal(all.mock.callCount(), 0);
  assert.equal(tx.mock.callCount(), 0);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(originals.mock.callCount(), 0);
  assert.equal(marks.mock.callCount(), 0);
  assert.equal(pin('m1'), null);
});

test('mixed restore denies live, paired, partial, provider and peer originals before any lookup', async t => {
  const h = restoreRows(t);
  const { db, ctx, ledger, services, agent, pin } = h;
  h.line(2, 'outside cutoff');
  db.run("UPDATE messages SET created_at = created_at - 1 WHERE id = 'line2'");
  db.run("UPDATE context_items SET created_at = created_at - 1 WHERE item_id = 'm2'");
  db.run("UPDATE messages SET reply_to = 'line2' WHERE id = 'line1'");
  for (const [seq, kind, data] of [
    [1, 'tool_call', { callId: 'pair', args: 'fixture argument' }],
    [2, 'tool_result', { callId: 'pair', output: 'exact output', outputProof: outputProof(['exact output']) }],
    [3, 'tool_result', { callId: 'missing', output: 'partial output', outputBlob: 'a'.repeat(64) }],
    [4, 'note', { answer: true, text: 'provider answer' }],
  ] as const) {
    db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at)
      VALUES (?, 'capture', ?, ?, 'tasks.list', ?, 1)`, ['old' + seq, seq, kind, JSON.stringify(data)]);
  }
  for (const [i, id] of ['t1', 't2', 'a3', 't4'].entries()) {
    db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, run_id, "order", created_at, ref,
        state, title, condensed, pc, bytes, pinned_until)
      VALUES (?, 'main', ?, ?, 'capture', ?, 1, ?, 'condensed', 'legacy title', 'legacy summary', ?, 50, ?)`,
    [agent.id, id, id === 'a3' ? 'assistant' : 'tool', i + 3, 'item:old' + (i + 2), id === 't4' ? 'fixture-pc' : null,
      id === 't1' ? KEEP_PIN : null]);
  }
  assert.equal(ledger.original(agent.id, thread, 't1')?.text, 'exact output', 'positive integrity control');
  const before = () => db.all("SELECT item_id, state, changed, pinned_until, pruned_at FROM context_items ORDER BY item_id");
  const prior = before();
  const journal = observeJournal(h);
  const reads = t.mock.method(services.chats, 'message');
  const path = t.mock.method(services.files, 'path');
  const online = t.mock.fn(() => false);
  const callPeer = t.mock.fn(async () => ({}));
  Object.assign(services, { devices: { online, call: callPeer } });
  const original = t.mock.method(ledger, 'original');
  const marks = t.mock.method(ledger, 'mark');
  const get = t.mock.method(db, 'get');
  const all = t.mock.method(db, 'all');
  const tx = t.mock.method(db, 'tx');
  const run = t.mock.method(db, 'run');
  const ids = ['t1', 'm2', 't2', 'a3', 't4'];
  const denied = await restoreFetched(ctx, { ids, keep: true });
  assert.equal(denied, 'Nothing restored.\nNo such item in my context: t1, m2, t2, a3, t4.');
  assert.equal(marks.mock.callCount(), 0);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(get.mock.callCount(), 0);
  assert.equal(all.mock.callCount(), 0);
  const result = await restoreFetched(ctx, { ids: ['t1', 'm1', ...ids.slice(1)], keep: true });
  assert.equal(result, 'Nothing restored.\nNo such item in my context: t1, m1, m2, t2, a3, t4.');
  assert.doesNotMatch(result, /outside cutoff|legacy|fixture-pc|output|provider|Old title|Old summary|on its way/);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(marks.mock.callCount(), 0);
  assert.equal(original.mock.callCount(), 0);
  assert.equal(path.mock.callCount(), 0);
  assert.deepEqual(journal, []);
  assert.equal(online.mock.callCount(), 0);
  assert.equal(callPeer.mock.callCount(), 0);
  for (const spy of [get, all, tx, run]) assert.equal(spy.mock.callCount(), 0);
  assert.equal(pin('m1'), null);
  assert.deepEqual(before(), prior);
});
