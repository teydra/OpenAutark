import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

function fixture(effect: () => ToolOutput) {
  const db = memoryDb();
  const { bus, of } = recordingBus();
  const runs = new Journal({ db, bus, clock: clock() });
  const services = { db, runs, secrets: { redact: (text: string) => text }, log: { warn() {} } } as unknown as RuntimeServices;
  const base = { agent: { id: 'ag_quilt' } as ToolContext['agent'], runId: 'run_quilt', mode: 'general', signal: new AbortController().signal, status() {} };
  runs.start({ id: base.runId, agentId: base.agent.id, trigger: 'task' });
  const items = () => runs.items(base.runId);
  const starts: unknown[] = [];
  // A fresh registry on each attempt exercises persisted replay without the in-flight map.
  function call() {
    const registry = new Registry({ services: () => services });
    registry.register({
      name: 'quilt.stamp', category: 'write_system', description: 'Stamp a synthetic square', inputSchema: { type: 'object' },
      describe: () => ({ summary: 'Stamp square', external: true, reversible: false }),
      run: async () => {
        const [row] = items();
        starts.push([db.raw.isTransaction, row?.idemKey, row?.effectStatus, row?.data.ms]);
        return effect();
      },
    });
    return registry.call('quilt.stamp', {}, base, 'square');
  }
  return { db, runs, items, call, starts, of };
}

const stamped: ToolOutput = { content: [{ type: 'text', text: 'stamped' }], effect: { status: 'confirmed', externalId: 'patch_7' } };

test('external stamp starts after pending commits and settles in one row update', async () => {
  const { db, call, starts, items, of } = fixture(() => stamped);
  db.exec(`
    CREATE TEMP TABLE changes_seen (before_status, after_status, elapsed, receipt);
    CREATE TEMP TRIGGER observe_stamp AFTER UPDATE ON run_items WHEN NEW.kind = 'tool_call' BEGIN
      INSERT INTO changes_seen VALUES (OLD.effect_status, NEW.effect_status, json_type(NEW.data, '$.ms'), json_extract(NEW.data, '$.externalId'));
    END;
  `);
  assert.deepEqual((await call()).effect, stamped.effect);
  assert.deepEqual((await call()).effect, stamped.effect);
  assert.deepEqual(starts, [[false, 'run_quilt:square', 'pending', undefined]]);
  assert.deepEqual(db.all('SELECT * FROM changes_seen').map(row => ({ ...row })), [
    { before_status: 'pending', after_status: 'confirmed', elapsed: 'integer', receipt: 'patch_7' },
  ]);
  assert.deepEqual(items().map(row => row.kind), ['tool_call', 'tool_result']);
  assert.equal(of('run.item').length, 3);
});

test('interrupted settlement leaves no partial receipt and a missing result cannot replay as success', async () => {
  const { db, runs, call, starts, items } = fixture(() => { throw new Error('stamp reply lost'); });
  db.exec(`
    CREATE TEMP TRIGGER interrupt_stamp BEFORE UPDATE OF effect_status ON run_items WHEN NEW.effect_status = 'unknown'
      BEGIN SELECT RAISE(ABORT, 'cut settlement'); END;
    CREATE TEMP TRIGGER interrupt_result BEFORE INSERT ON run_items WHEN NEW.kind = 'tool_result'
      BEGIN SELECT RAISE(ABORT, 'cut result'); END;
  `);
  assert.equal((await call()).isError, true);
  assert.equal(items().length, 1);
  assert.equal(items()[0].effectStatus, 'pending');
  assert.equal(items()[0].data.ms, undefined);
  db.exec('DROP TRIGGER interrupt_stamp; DROP TRIGGER interrupt_result');
  assert.equal(runs.reconcile().unknownEffects, 1);
  const retry = await call();
  assert.equal(retry.isError, true);
  assert.match(JSON.stringify(retry.content), /no result was recorded/);
  assert.equal(items()[0].effectStatus, 'unknown');
  assert.equal(starts.length, 1);
});

test('a late receipt can still settle a call marked unknown', async () => {
  const { runs, items, call, of } = fixture(() => {
    runs.reconcile();
    return stamped;
  });
  await call();
  assert.deepEqual(of('run.item').map(item => (item as { effectStatus: string }).effectStatus), ['pending', 'unknown', 'confirmed', 'none']);
  assert.equal(items()[0].data.externalId, 'patch_7');
});

test('reported failure and lost reply replay as errors without another stamp', async () => {
  for (const status of ['failed', 'unknown']) {
    const { call, items, starts } = fixture(() => {
      if (status === 'unknown') throw new Error('stamp reply lost');
      return { isError: true, content: [{ type: 'text', text: 'square rejected' }] };
    });
    assert.equal((await call()).isError, true);
    assert.equal((await call()).isError, true);
    assert.equal(items()[0].effectStatus, status);
    assert.equal(typeof items()[0].data.ms, 'number');
    assert.equal(starts.length, 1);
  }
});
