// Standalone restore always denies. Historical
// journal capture, projection and retention remain independent controls.
import { restoreRows } from './restore-fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextTools } from '../../../src/runtime/tools/builtin/context.ts';
import { MAX_TEXT_CHARS } from '../../../src/runtime/tools/outputs.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { mid, ledgerSetup } from './ledger-fixture.ts';
import { KEEP_PIN } from '../../../src/runtime/context/ledger/service.ts';

const restoreTool = contextTools.find((tool) => tool.name === 'context.restore')!;
const DAY = 24 * 60 * 60_000;

function ctxOf(t: ReturnType<typeof ledgerSetup>, runId: string): ToolContext {
  return { agent: t.tom, runId, conversationId: t.chat.id, mode: 'general', services: t.services, signal: new AbortController().signal, status: () => {} };
}

const textOf = (output: { content: Array<{ type: string; text?: string }> }) => output.content.map((part) => part.text ?? '').join('\n');

test('unbound restore leaves marks alone and historical restore transcripts still condense', async () => {
  const t = ledgerSetup();
  try {
    const asked = t.say('The deploy key lives in vault entry 42.');
    const run = t.turn(asked.seq);
    t.ourCall(run, 'shell.exec', { command: 'npm install' }, 'added 812 packages', 'c1');
    t.ledger.mark(t.tom.id, 'main', [
      { itemId: 't1', state: 'condensed', condensed: 'npm install ok', reason: 'log', by: 'subconscious' },
      { itemId: mid(t.db, asked), state: 'hidden', reason: 'old', by: 'subconscious' },
    ]);
    const output = await restoreTool.run({ ids: ['T1', `#${asked.seq}`, 'zz9', 't99'] }, ctxOf(t, run));
    const text = textOf(output);
    assert.equal(output.isError, undefined);
    assert.equal(text, `Nothing restored.\nNo such item in my context: T1, #${asked.seq}, zz9, t99.`);
    assert.equal(t.ledger.original(t.tom.id, 'main', 't1')?.text, 'added 812 packages');
    const items = t.ledger.items(t.tom.id, 'main');
    for (const id of ['t1', mid(t.db, asked)]) {
      const item = items.find((entry) => entry.itemId === id)!;
      assert.equal(item.state, id === 't1' ? 'condensed' : 'hidden');
      assert.equal(item.markedBy, 'subconscious');
      assert.equal(item.pinnedUntil, undefined);
    }
    const historical = `Restored t1, m${asked.seq} – kept in my context for the next 3 turns.\n[t1] added 812 packages`;
    // The registry journals the restore call like any of ours: it is captured, then condensed at once.
    t.ourCall(run, 'context.restore', { ids: ['t1'] }, historical, 'c2');
    const own = t.ledger.items(t.tom.id, 'main').at(-1)!;
    assert.equal(own.state, 'condensed');
    assert.match(own.condensed!, /^Restored t1, m\d+ – kept .* They are back in place in my context\.$/);
  } finally { t.cleanup(); }
});

test('a live line and its aliases remain hidden without a pin', async t => {
  const h = restoreRows(t);
  const text = textOf(await restoreTool.run({ ids: ['#1', 'm1', 'zz9', 't99'] }, h.ctx));
  assert.equal(text, 'Nothing restored.\nNo such item in my context: #1, zz9, t99.');
  assert.equal(h.pin('m1'), null);
  const item = h.ledger.items(h.agent.id, 'main').find(row => row.itemId === 'm1')!;
  assert.equal(item.state, 'hidden');
  assert.equal(item.markedBy, undefined);
  const history = ledgerSetup();
  t.after(() => history.cleanup());
  history.ourCall(history.turn(), 'context.restore', { ids: ['#1', 'm1', 'zz9', 't99'] }, text);
  const own = history.ledger.items(history.tom.id, 'main').at(-1)!;
  assert.equal(own.state, 'keep');
  assert.equal(own.condensed, undefined);
});

test('a plain restore preserves a permanent pin and the subconscious can still set it aside', async t => {
  const h = restoreRows(t);
  const { agent, ctx, ledger } = h;
  const ids = ['m1'];
  const item = () => ledger.items(agent.id, 'main').find(row => row.itemId === 'm1')!;
  ledger.mark(agent.id, 'main', [{ itemId: 'm1', state: 'condensed', condensed: 'garden', reason: 'old', by: 'subconscious' }]);
  assert.match(textOf(await restoreTool.run({ ids, keep: true }, ctx)), /^Nothing restored/);
  assert.equal(h.pin('m1'), null);
  assert.equal(item().state, 'condensed');
  // A pre-existing permanent pin survives a denied request.
  h.db.run("UPDATE context_items SET pinned_until = ? WHERE item_id = 'm1'", [KEEP_PIN]);
  assert.match(textOf(await restoreTool.run({ ids }, ctx)), /^Nothing restored/);
  assert.equal(item().pinnedUntil, KEEP_PIN);
  for (let n = 2; n <= 7; n++) {
    h.line(n);
    h.db.run("INSERT INTO runs (id, agent_id, conversation_id, trigger, status) VALUES (?, ?, 'garden', 'manual', 'done')", ['turn' + n, agent.id]);
    h.db.run('UPDATE context_items SET run_id = ? WHERE item_id = ?', ['turn' + n, 'm' + n]);
  }
  assert.equal(ledger.turns(agent.id, 'main'), 7);
  ledger.mark(agent.id, 'main', [{ itemId: 'm1', state: 'hidden', reason: 'old', by: 'subconscious' }]);
  assert.equal(item().pinnedUntil, KEEP_PIN);
  assert.equal(item().state, 'hidden');
  assert.equal(restoreTool.describe?.({ ids, keep: true }, ctx).summary, 'Restore m1 (keep)');
});

test('keep and release cannot modify existing pins or consume the remaining budget', async t => {
  const h = restoreRows(t);
  h.line(2);
  h.db.run("UPDATE context_items SET tokens = CASE item_id WHEN 'm1' THEN 14010 ELSE 4010 END");
  const keep = async (id: string, keep = true) => textOf(await restoreTool.run({ ids: [id], keep }, h.ctx));
  h.db.run("UPDATE context_items SET pinned_until = ? WHERE item_id = 'm1'", [KEEP_PIN]);
  assert.match(await keep('m1'), /^Nothing restored/);
  assert.match(await keep('m2'), /^Nothing restored/);
  assert.equal(h.pin('m1'), KEEP_PIN);
  assert.equal(h.pin('m2'), null);
  assert.match(await keep('m1', false), /^Nothing restored/);
  assert.equal(h.pin('m1'), KEEP_PIN);
  h.ledger.mark(h.agent.id, 'main', [{ itemId: 'm1', state: 'condensed', condensed: 'garden', reason: 'old', by: 'subconscious' }]);
  assert.equal(h.ledger.items(h.agent.id, 'main').find(row => row.itemId === 'm1')!.state, 'condensed');
  assert.match(await keep('m2'), /^Nothing restored/);
  assert.equal(h.pin('m2'), null);
});

test('restore denies large live bodies without cutting or deferring any', async t => {
  const h = restoreRows(t);
  h.db.run("UPDATE messages SET body = ? WHERE id = 'line1'", ['x'.repeat(15_000)]);
  h.line(2, 'y'.repeat(10_000));
  h.line(3, 'z'.repeat(100));
  const text = textOf(await restoreTool.run({ ids: ['m1', 'm2', 'm3'] }, h.ctx));
  assert.equal(text, 'Nothing restored.\nNo such item in my context: m1, m2, m3.');
  assert.ok(text.length < MAX_TEXT_CHARS);
  assert.equal(h.pin('m1'), null);
  assert.equal(h.pin('m2'), null);
  assert.equal(h.pin('m3'), null);
});

test('restore of a pruned hidden original: unknown and unchanged, no historical preview', async () => {
  const t = ledgerSetup({ budget: 5_000 });
  try {
    const run = t.turn();
    t.ourCall(run, 'shell.exec', { command: 'npm ci' }, 'log line\n'.repeat(1000), 'c1');
    t.ourCall(run, 'shell.exec', { command: 'npm test' }, 'test line\n'.repeat(1000), 'c2');
    await t.journal.settled();
    t.ledger.mark(t.tom.id, 'main', [{ itemId: 't1', state: 'hidden', reason: 'old install log', by: 'subconscious' }]);
    t.clock.advance(15 * DAY);
    t.ledger.mark(t.tom.id, 'main', [{ itemId: 't2', state: 'condensed', condensed: 'tests: all passed', reason: 'done', by: 'subconscious' }]);
    assert.ok(t.db.get("SELECT pruned_at FROM context_items WHERE item_id = 't1'")?.pruned_at, 'over the budget and older than 14 days');
    assert.equal(t.ledger.original(t.tom.id, 'main', 't1'), undefined);
    const text = textOf(await restoreTool.run({ ids: ['t1'] }, ctxOf(t, run)));
    const unknown = textOf(await restoreTool.run({ ids: ['t99'] }, ctxOf(t, run)));
    assert.equal(text, unknown.replaceAll('t99', 't1'));
    assert.equal(t.db.get("SELECT state FROM context_items WHERE item_id = 't1'")?.state, 'hidden');
  } finally { t.cleanup(); }
});

test('a run without a chat cannot restore from the agent thread', async () => {
  const t = ledgerSetup();
  try {
    const run = t.turn();
    t.ourCall(run, 'shell.exec', { command: 'ls' }, 'a\nb', 'c1');
    await t.journal.settled();
    assert.match(textOf(await restoreTool.run({ ids: ['t1'] }, { ...ctxOf(t, run), conversationId: undefined })), /^Nothing restored/);
    assert.equal(t.ledger.original(t.tom.id, 'main', 't1')?.text, 'a\nb');
    assert.ok(restoreTool.description.length < 260, String(restoreTool.description.length));
  } finally { t.cleanup(); }
});
