// The old context ledger (privacy/retention.ts via PrivacyService) empties in batches, at most one a day and only on a
// finished run (no timer). The traces of runs are not its matter (traces.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrivacyService } from '../../../src/runtime/privacy/service.ts';
import { DAY_MS } from '../../../src/runtime/knowledge/age.ts';
import type { Run } from '../../../src/shared/model/runs.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

test('the old context ledger empties in batches, at most one a day on a finished run; a trace is not touched', () => {
  const db = memoryDb();
  const time = clock();
  const { bus } = recordingBus();
  const privacy = new PrivacyService({ db, clock: time, bus });
  const old = time.now() - 400 * DAY_MS;
  db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at) VALUES ('run_old', 'ag_tom', 'message', 'done', ?, ?)`, [old, old]);
  db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_1', 'run_old', 0, 'tool_call', 'media.look', '{}', ?)`, [old]);
  db.tx(() => {
    for (let i = 0; i < 45_000; i++) db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, "order", created_at) VALUES ('ag_tom', 'ch_1', ?, 'message', ?, 1)`, [`ci_${i}`, i]);
  });
  const left = () => Number(db.get<{ n: number }>('SELECT count(*) AS n FROM context_items')?.n);
  const ended = (status: Run['status'] = 'done') => bus.emit('run.upserted', { id: 'run_x', agentId: 'ag_tom', status, trigger: 'message', ...(status === 'done' ? { endedAt: time.now() } : {}) } as Run);

  assert.equal(privacy.applyRetention().ledger, 20_000, 'one bounded batch per pass');
  privacy.start();
  ended();
  assert.equal(left(), 25_000, 'the last pass is less than a day old');
  time.advance(DAY_MS);
  ended('running');
  assert.equal(left(), 25_000, 'a running run is no trigger');
  ended();
  assert.equal(left(), 5_000);
  time.advance(DAY_MS);
  ended();
  assert.equal(left(), 0);
  assert.ok(db.get('SELECT 1 AS ok FROM run_items'));
  privacy.stop();
});
