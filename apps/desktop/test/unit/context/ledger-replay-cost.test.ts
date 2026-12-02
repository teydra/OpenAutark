import assert from 'node:assert/strict';
import { test } from 'node:test';
// Bulk replay reads (main 79252800): the view, the rebuild need and the marks of a long history in a few SQL reads. Its warm-trim
// half went with the warm trim itself (the agent's own fold replaced it, agents/rebuild.ts).
import { marksOf } from '../../../src/runtime/context/ledger/marks.ts';
import { ledgerSetup } from './ledger-fixture.ts';

test('replay reads a long marked history without looking up every old journal pair', async () => {
  const t = ledgerSetup();
  try {
    const run = t.turn();
    const { db, ledger, tom } = t;
    db.tx(() => {
      for (let i = 1; i <= 20_000; i++) {
        const tool = i <= 2_000;
        const keep = i === 1 || i === 20_000;
        if (tool) {
          db.run('INSERT INTO run_items(id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)',
            ['call' + i, run, i * 2 - 1, 'tool_call', 'tasks.list', JSON.stringify({ callId: 'c' + i, args: { n: i } })]);
          db.run('INSERT INTO run_items(id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)',
            ['result' + i, run, i * 2, 'tool_result', 'tasks.list', JSON.stringify({ callId: 'c' + i, output: 'list' })]);
        }
        db.run(`INSERT INTO context_items(agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, state, applied, ref)
          VALUES (?, 'main', ?, ?, ?, ?, 0, 10, 'result', ?, ?, ?)`,
          [tom.id, (tool ? 't' : 'a') + i, tool ? 'tool' : 'assistant', run, i, keep ? 'keep' : 'hidden', keep ? 'keep' : 'hidden', tool ? 'item:result' + i : null]);
      }
    });
    let reads = 0;
    for (const method of ['all', 'get'] as const) {
      const read = db[method].bind(db);
      db[method] = (...args) => { reads++; return read(...args) as never; };
    }
    const before = ledger.needsRebuild(tom.id, 'main');
    const view = ledger.view(tom.id, 'main');
    const marks = marksOf(t.services, tom.id, 'main');
    assert.equal(before, undefined, 'the hidden rows have already been applied');
    assert.deepEqual(view.map(({ itemId }) => itemId), ['t1', 'a20000']);
    assert.deepEqual(view[0].call, { name: 'tasks.list', callId: 'c1', args: { n: 1 }, output: 'list' });
    assert.equal(marks.length, 19_998);
    assert.deepEqual([marks[0].itemId, marks.at(-1)?.itemId], ['a19999', 't2']);
    assert.ok(reads <= 20, `expected at most 20 SQL reads for this replay, got ${reads}`);
  } finally { t.cleanup(); }
});
