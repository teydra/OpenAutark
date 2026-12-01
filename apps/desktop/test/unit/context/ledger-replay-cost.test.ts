import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIM_AT } from '../../../src/runtime/agents/compaction-policy.ts';
import { nativeRebuild, type NativeRebuildInput } from '../../../src/runtime/agents/rebuild.ts';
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
    let notices = 0;
    const notice = ledger.noticeMarks.bind(ledger);
    ledger.noticeMarks = (...args) => { notices++; return notice(...args); };
    reads = 0;
    const input = {
      plan: { thread: 'main', agent: tom },
      request: { runId: 'trim-check' },
      session: { updatedAt: t.clock.now(), ref: 'warm', generation: 1, contextTokens: TRIM_AT },
      engine: { id: 'codex', caps: { rebuild: true }, rebuild: async () => assert.fail('an unprofitable trim must not rebuild') },
      route: { modelId: 'codex:test' },
      offer: { native: [] }, prompt: { stable: '', volatile: '' }, promptKey: 'warm-prefix',
    } as unknown as NativeRebuildInput;
    assert.equal(await nativeRebuild(t.services, input), undefined);
    assert.equal(notices, 0, 'unprofitable even without the notice, so do not scan the marks');
    assert.ok(reads <= 15, `expected at most 15 SQL reads for the discarded trim, got ${reads}`);
  } finally { t.cleanup(); }
});
