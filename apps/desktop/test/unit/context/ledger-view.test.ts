// B-048 E1: the ledger view (what the next native rebuild contains) with condensed and hidden marks and the
// verbatim restore stamp; marks (pins hold against the gardener, a condensed mark needs text); needsRebuild /
// rebuilt (what the native session holds).

import { unbound } from './restore-fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cachedResult, journalResult } from '../../../src/runtime/tools/journal.ts';
import { finalizeOutput, outputProof } from '../../../src/runtime/tools/outputs.ts';
import { eventOutput } from '../../../src/runtime/engines/output.ts';
import { mid, ledgerSetup } from './ledger-fixture.ts';
import { restoreItems } from '../../../src/runtime/context/ledger/restore.ts';

function filled() {
  const t = ledgerSetup();
  const asked = t.say('Fix the login bug, keep port 8443.');
  const run = t.turn(asked.seq);
  t.journal.item(run, { kind: 'reasoning', data: { summary: 'Look at auth.ts first.', live: false }, effectStatus: 'none' });
  t.ourCall(run, 'shell.exec', { command: 'npm install' }, 'added 812 packages\n'.repeat(50), 'c1');
  t.ourCall(run, 'files.read', { path: 'src/auth.ts' }, 'export function login() {}', 'c2');
  t.journal.item(run, { kind: 'note', name: 'Answer', data: { answer: true, text: 'Fixed: the token check.' }, effectStatus: 'none' });
  return { ...t, asked, run };
}

test('view: originals in order, hidden left out, condensed text with the stamp appended verbatim', () => {
  const t = filled();
  try {
    const { ledger, tom, chat, asked } = t;
    const before = ledger.view(tom.id, 'main');
    assert.deepEqual(before.map((item) => [item.itemId, item.role]), [[mid(t.db, asked), 'user'], ['r1', 'assistant'], ['t2', 'tool'], ['f3', 'tool'], ['a4', 'assistant']]);
    assert.match(before[0].text, /· Alex \(CEO\) · \d\d:\d\d #\d+\] Fix the login bug, keep port 8443\./, 'a chat line as the agent reads it');
    assert.deepEqual(before[2].call, { name: 'shell.exec', args: { command: 'npm install' }, callId: 'c1', output: 'added 812 packages\n'.repeat(50) });
    assert.equal(before[3].call?.name, 'files.read');
    assert.equal(before[2].origin.engine, 'codex');

    const tokens = ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!.tokens;
    ledger.mark(tom.id, 'main', [
      { itemId: 't2', state: 'condensed', condensed: 'npm install: 812 packages added', reason: 'install log', by: 'subconscious' },
      { itemId: 'r1', state: 'hidden', reason: 'superseded', by: 'subconscious' },
      { itemId: 'f3', state: 'condensed', reason: 'no text given', by: 'subconscious' },
      { itemId: 'x9', state: 'hidden', reason: 'unknown id', by: 'subconscious' },
    ]);
    const after = ledger.view(tom.id, 'main');
    assert.deepEqual(after.map((item) => item.itemId), [mid(t.db, asked), 't2', 'f3', 'a4'], 'hidden r1 is left out');
    const stamp = `{"compacted":"t2","was":"${tokens} tokens","restore":"context.restore"}`;
    assert.equal(after[1].stamp, stamp);
    assert.equal(after[1].text, `npm install: 812 packages added\n${stamp}`);
    assert.equal(after[1].call?.output, after[1].text, 'the call stays paired; its output is the condensed text');
    assert.equal(after[1].state, 'condensed');
    assert.equal(after[2].state, 'keep', 'a condensed mark without any text is skipped');
    const item = ledger.items(tom.id, 'main').find((entry) => entry.itemId === 't2')!;
    assert.equal(item.markedBy, 'subconscious');
    assert.equal(item.markReason, 'install log');
    assert.equal(ledger.original(tom.id, 'main', 't2')!.text, 'added 812 packages\n'.repeat(50), 'the original stays restorable');
  } finally { t.cleanup(); }
});

test('needsRebuild names the first changed order and the savings; rebuilt requires a complete unchanged projection', () => {
  const t = filled();
  try {
    const { ledger, tom, chat } = t;
    assert.equal(ledger.needsRebuild(tom.id, 'main'), undefined, 'a live session holds everything as captured');
    const items = ledger.items(tom.id, 'main');
    const t2 = items.find((item) => item.itemId === 't2')!;
    const a4 = items.find((item) => item.itemId === 'a4')!;
    ledger.mark(tom.id, 'main', [
      { itemId: 't2', state: 'hidden', reason: 'log', by: 'subconscious' },
      { itemId: 'a4', state: 'condensed', condensed: 'Fixed token check', reason: 'short', by: 'subconscious' },
    ]);
    const need = ledger.needsRebuild(tom.id, 'main')!;
    assert.equal(need.since, a4.order);
    assert.equal(need.reason, '1 condensed since the last rebuild');
    assert.ok(need.saves > -30 && need.saves < 0, `${need.saves}: only the stamped short answer counts`);
    const proof = ledger.projection(tom.id, 'main');
    assert.throws(() => ledger.rebuilt(tom.id, 'main', { ...proof, through: t2.order }));
    assert.equal(ledger.needsRebuild(tom.id, 'main')!.since, a4.order);
    ledger.rebuilt(tom.id, 'main', proof);
    assert.equal(ledger.needsRebuild(tom.id, 'main'), undefined);
    ledger.mark(tom.id, 'main', [{ itemId: 't2', state: 'keep', reason: 'context.restore', by: 'restore' }]);
    const back = ledger.needsRebuild(tom.id, 'main')!;
    assert.equal(back.reason, '1 restored since the last rebuild');
    assert.ok(back.saves < 0, 'a restore brings tokens back');
  } finally { t.cleanup(); }
});

test("pins: a restore pins for 3 turns, then the pin ends; the subconscious marks it on the main AI's word (v1 14.11.: no tidying of its own is left)", () => {
  const t = filled();
  try {
    const { ledger, tom, chat } = t;
    ledger.mark(tom.id, 'main', [{ itemId: 't2', state: 'keep', reason: 'context.restore', by: 'restore' }]);
    const pinned = ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!;
    assert.equal(pinned.pinnedUntil, 1 + 3, 'turn 1 plus 3');
    for (let turn = 0; turn < 3; turn++) t.ledger.record(tom.id, 'main', { kind: 'assistant', runId: t.turn(), ref: `item:extra_${turn}`, text: 'more' });
    assert.ok(ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!.pinnedUntil, 'still pinned in turn 4');
    t.ledger.record(tom.id, 'main', { kind: 'assistant', runId: t.turn(), ref: 'item:extra_last', text: 'more' });
    assert.equal(ledger.items(tom.id, 'main').find((item) => item.itemId === 't2')!.pinnedUntil, undefined, 'expired after 3 more turns');
    ledger.mark(tom.id, 'main', [{ itemId: 't2', state: 'hidden', reason: 'old', by: 'subconscious' }]);
    assert.equal(t.db.get("SELECT state FROM context_items WHERE item_id = 't2'")?.state, 'hidden');
    assert.ok(!ledger.items(tom.id, 'main').some(item => item.itemId === 't2'));
  } finally { t.cleanup(); }
});

test('the person\'s edit retitles the message item; a deleted message keeps none of its words and leaves the view', () => {
  const t = filled();
  try {
    const { ledger, tom, chat, asked } = t;
    const id = mid(t.db, asked);
    t.chats.edit(asked.id, 'Fix the signup bug instead.', 'human');
    let item = ledger.items(tom.id, 'main').find((entry) => entry.itemId === id)!;
    assert.equal(item.title, 'Fix the signup bug instead.');
    assert.equal(ledger.original(tom.id, 'main', id)!.text, 'Fix the signup bug instead.', 'the original is the current text');
    t.chats.removeMessage(asked.id, 'human');
    item = ledger.items(tom.id, 'main').find((entry) => entry.itemId === id)!;
    assert.equal(item.title, '[Earlier message unavailable: its source was deleted.]');
    assert.equal(item.state, 'hidden');
    assert.equal(item.pruned, true);
    assert.deepEqual(ledger.original(tom.id, 'main', id), { text: '[Earlier message unavailable: its source was deleted.]', pruned: true, gone: true });
    assert.ok(!ledger.view(tom.id, 'main').some((entry) => entry.itemId === id));
    assert.match(ledger.needsRebuild(tom.id, 'main')!.reason, /1 hidden/, 'a rebuild drops it from the native session too');
  } finally { t.cleanup(); }
});

// Invented examples, not records of actual people or events.
test('a chat line whose source row is gone (a wait replaced by a path the ledger never heard of) reads as one neutral marker in the view, the item and a restore – never its stale title or condensed words', () => {
  const t = ledgerSetup({ fixtureAgent: { id: 'ag_fixture_ledger', name: 'Fixture Willow' } });
  try {
    const { ledger, tom, chat } = t;
    const first = t.say('Waiting on Fictional Orchid for the invoice, due Monday.');
    const second = t.say('Still waiting on Fictional Orchid – no invoice yet.');
    t.turn(second.seq); // capture: both lines become ledger items
    const a = mid(t.db, first);
    const b = mid(t.db, second);
    ledger.mark(tom.id, 'main', [{ itemId: a, state: 'condensed', condensed: 'Fictional Orchid owes the invoice', reason: 'Fictional Orchid owes the invoice', by: 'subconscious' }]);
    const live = ledger.items(tom.id, 'main').find((entry) => entry.itemId === a)!;
    assert.equal(live.markReason, 'Fictional Orchid owes the invoice');
    assert.equal(live.condensed, 'Fictional Orchid owes the invoice');
    const before = ledger.view(tom.id, 'main');
    assert.match(before.find((entry) => entry.itemId === a)!.text, /Fictional Orchid owes the invoice\n\{"compacted"/, 'while the source stands, the condensed text shows');
    assert.match(before.find((entry) => entry.itemId === b)!.text, /Still waiting on Fictional Orchid/);

    // The lifecycle replaces the waits: the old rows vanish with no bus event (synced, swept or deleted behind the ledger's back).
    t.db.run('DELETE FROM messages WHERE id IN (?, ?)', [first.id, second.id]);
    t.say('Invoice arrived; nothing is waiting.');

    const after = ledger.view(tom.id, 'main');
    const marker = '[Earlier message unavailable: its source was deleted.]';
    for (const id of [a, b]) {
      const entry = after.find((item) => item.itemId === id)!;
      assert.equal(entry.text, marker, `${id} is only the marker`);
      assert.equal(entry.role, 'user');
      assert.equal(entry.stamp, undefined, 'no way back that is not there');
    }
    assert.doesNotMatch(JSON.stringify(after), /\bFictional\b|Orchid|invoice|compacted/i, 'no stale title, no condensed words, no stamp anywhere in the view');
    assert.equal(JSON.stringify(ledger.traceView?.(tom.id, 'main', 10) ?? []).includes('Fictional'), false);

    const items = ledger.items(tom.id, 'main');
    assert.doesNotMatch(JSON.stringify(items), /Fictional Orchid|invoice/i, 'no stale free text in serialized items');
    for (const id of [a, b]) {
      const item = items.find((entry) => entry.itemId === id)!;
      assert.equal(item.title, marker);
      assert.equal(item.condensed, undefined);
      assert.deepEqual(ledger.original(tom.id, 'main', id), { text: marker, pruned: true, gone: true });
    }
    const restored = restoreItems(unbound(t.services, tom.id, 'main'), { ids: [a, b] });
    assert.doesNotMatch(restored, /\bFictional\b|Orchid|invoice/i, 'a restore says nothing of the deleted words either');
    assert.match(restored, /Nothing restored\./);
    assert.ok(restored.includes(`No such item in my context: ${a}, ${b}.`));
    assert.equal(ledger.view(tom.id, 'main').find((entry) => entry.itemId === a)!.state, 'condensed', 'a restore of a gone item changes no mark');
  } finally { t.cleanup(); }
});

test('retention-pruned messages have the same neutral projection whether the source remains or disappears', (ctx) => {
  const t = ledgerSetup({ fixtureAgent: { id: 'ag_fixture_ledger', name: 'Fixture Willow' } });
  try {
    const { ledger, tom } = t;
    const gone = t.say('Secret missing title');
    const present = t.say('Present source title');
    t.turn(present.seq);
    const a = mid(t.db, gone), b = mid(t.db, present);
    for (const id of [a, b]) ledger.mark(tom.id, 'main', [{ itemId: id, state: 'condensed', condensed: `retained words ${id}`, reason: `private reason ${id}`, by: 'subconscious' }]);
    t.db.run('UPDATE context_items SET pruned_at = ? WHERE agent_id = ? AND conversation_id = ? AND item_id IN (?, ?)', [123, tom.id, 'main', a, b]);
    const reader = ctx.mock.method(t.chats, 'message');
    t.db.run('DELETE FROM messages WHERE id = ?', [gone.id]);
    const marker = '[Earlier message unavailable.]';
    const restored = restoreItems(unbound(t.services, tom.id, 'main'), { ids: [a, b] });
    const items = ledger.items(tom.id, 'main');
    const view = ledger.view(tom.id, 'main');
    for (const id of [a, b]) {
      const item = items.find((entry) => entry.itemId === id)!;
      assert.equal(item.title, marker);
      assert.equal(item.pruned, true);
      assert.equal(item.state, 'condensed');
      assert.deepEqual(Object.keys(item).sort(), ['agentId', 'conversationId', 'createdAt', 'itemId', 'kind', 'markedBy', 'order', 'origin', 'pruned', 'state', 'title', 'tokens'].sort());
      assert.deepEqual(ledger.original(tom.id, 'main', id), { text: marker, pruned: true, gone: true });
      assert.equal(view.find((entry) => entry.itemId === id)!.text, marker);
      assert.ok(!restored.includes(marker));
    }
    assert.doesNotMatch(JSON.stringify([items, view, restored]), /Secret missing|Present source|retained words|private reason/);
    assert.match(restored, /Nothing restored/);
    assert.equal(reader.mock.callCount(), 0);
  } finally { t.cleanup(); }
});

test('required journal rows are not hydrated by a matching id and malformed data', () => {
  const t = filled();
  try {
    const { db, ledger, tom } = t;
    ledger.mark(tom.id, 'main', [{ itemId: 'a4', state: 'condensed', by: 'fold', condensed: 'answer', reason: 'fixture' }]);
    for (const kind of ['note', 'reasoning', 'tool_result', 'tool_call']) {
      const row = db.get<{ id: string; data: string }>('SELECT id, data FROM run_items WHERE kind = ? ORDER BY seq LIMIT 1', [kind])!;
      for (const raw of ['{', 'null', '[]', '{"text":42}']) {
        db.run('UPDATE run_items SET data = ? WHERE id = ?', [raw, row.id]);
        const proof = ledger.projection(tom.id, 'main');
        assert.ok(proof.view.length, 'nonempty is not proof');
        assert.equal(proof.complete, false, kind + raw);
        assert.throws(() => ledger.rebuilt(tom.id, 'main', proof));
        assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 'a4'")?.applied, 'keep');
      }
      db.run('UPDATE run_items SET data = ? WHERE id = ?', [row.data, row.id]);
    }
    assert.equal(ledger.projection(tom.id, 'main').complete, true);
  } finally { t.cleanup(); }
});

test('producer proof follows the redacted originals, not the presentation cut or a surviving subset', async t => {
  for (const mode of ['none', 'partial', 'mixed', 'whole', 'inline', 'journal', 'absent'] as const) {
    const h = ledgerSetup();
    t.after(() => { h.cleanup(); h.db.close(); });
    const { db, ledger, journal, services, tom } = h;
    const run = h.turn();
    const key = run + ':result1';
    const name = 'fixture.read';
    journal.item(run, { kind: 'tool_call', name, idemKey: key, data: { callId: 'result1', args: { path: 'example' } }, effectStatus: 'none' });
    const first = 'a'.repeat(25_000);
    const originals = mode === 'inline' || mode === 'absent' ? ['α', '', 'ω'] : mode === 'journal' ? ['b'.repeat(5000), 'tail'] :
      mode === 'none' ? [first] : [first, mode === 'mixed' ? 'short' : 'b'.repeat(26_000)];
    const put = h.files.put.bind(h.files);
    let writes = 0;
    const mock = t.mock.method(h.files, 'put', (...args: Parameters<typeof put>) => {
      if (mode === 'none' || (mode === 'partial' && ++writes === 2)) return Promise.reject(new Error('storage unavailable'));
      return put(...args);
    });
    const result = await finalizeOutput({ content: originals.map(text => ({ type: 'text', text })) }, services, name);
    mock.mock.restore();
    journalResult(services, run, name, 'result1', key, result.output, result.blobIds, result.proof);
    await journal.settled();
    const row = journal.items(run).find(item => item.kind === 'tool_result')!;
    if (mode === 'absent') db.run("UPDATE run_items SET data = json_remove(data, '$.outputProof') WHERE id = ?", [row.id]);
    if (mode === 'none' || mode === 'partial' || mode === 'mixed') {
      assert.equal(result.proof.via, 'lost');
      assert.equal(row.data.outputBlob, undefined, 'no shortened journal copy promoted');
    }
    const local = cachedResult(services, key, run, () => true);
    assert.ok(local && local !== 'fresh', 'ordinary display resend stays idempotent');
    assert.equal(cachedResult(services, key, run, () => true, true) === 'fresh', mode !== 'inline', 'guest never re-journals a preview');
    db.run("UPDATE context_items SET pc = 'origin'");
    const original = () => ledger.original(tom.id, 'main', 't1');
    const exact = ['whole', 'inline', 'journal'].includes(mode);
    if (!exact) {
      assert.equal(original()?.pruned, true, 'member preview only');
      assert.equal(original()?.args, undefined);
      assert.match(restoreItems(unbound(services, tom.id, 'main'), { ids: ['t1'], keep: true }), /^Nothing restored/);
      assert.equal(db.get('SELECT pinned_until FROM context_items')?.pinned_until, null);
    }
    db.run('UPDATE runs SET conversation_id = NULL');
    if (exact) assert.equal(original()?.text, originals.join('\n'), mode);
    else assert.equal(original(), undefined, mode);
    if (mode === 'inline') {
      db.run("UPDATE run_items SET data = json_set(data, '$.outputProof.partial', 1) WHERE id = ?", [row.id]);
      assert.equal(cachedResult(services, key, run, () => true, true), 'fresh');
      assert.equal(original(), undefined);
      db.run(`UPDATE run_items SET data = '{"outputProof":null,' || substr(json_remove(data, '$.outputProof.partial'), 2) WHERE id = ?`, [row.id]);
      assert.equal(cachedResult(services, key, run, () => true, true), 'fresh');
      assert.equal(original(), undefined);
    }
    if (mode === 'whole') {
      for (const ids of [result.blobIds.slice(0, 1), [...result.blobIds].reverse(), []]) {
        db.run("UPDATE run_items SET data = json_set(data, '$.blobIds', json(?)) WHERE id = ?", [JSON.stringify(ids), row.id]);
        assert.equal(original(), undefined, 'only the complete ordered list');
      }
    }
  }
  assert.equal(eventOutput('x'.repeat(70_000)).outputComplete, undefined);
});

test('a visible changed PC row with a valid but unavailable part cannot ride another row’s successful projection', async t => {
  const h = filled();
  t.after(() => { h.cleanup(); h.db.close(); });
  const { db, ledger, tom } = h;
  const ids = ['d'.repeat(64)];
  db.run("UPDATE run_items SET data = json_set(data, '$.outputProof', json(?), '$.blobIds', json(?)) WHERE id = (SELECT substr(ref,6) FROM context_items WHERE item_id = 't2')",
    [JSON.stringify(outputProof(['unavailable'], ids)), JSON.stringify(ids)]);
  db.run("UPDATE context_items SET pc = 'origin', state = 'condensed', condensed = 'short' WHERE item_id = 't2'");
  db.run('UPDATE runs SET conversation_id = NULL');
  const projection = ledger.projection(tom.id, 'main');
  assert.ok(projection.view.length > 0);
  assert.equal(projection.complete, false);
  assert.throws(() => ledger.rebuilt(tom.id, 'main', projection), /incomplete/);
  assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 't2'")?.applied, 'keep');
});
