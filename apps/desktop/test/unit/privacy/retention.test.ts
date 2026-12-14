// Retention (privacy/retention.ts via PrivacyService): old tool traces go – never open effects or run summaries; a pass
// runs on request, on a settings change and at most daily on a finished run (no timer).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrivacyService } from '../../../src/runtime/privacy/service.ts';
import { DAY_MS } from '../../../src/runtime/knowledge/age.ts';
import type { LifecycleSettings } from '../../../src/shared/model/lifecycle.ts';
import type { Run } from '../../../src/shared/model/runs.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

function world(lifecycle: LifecycleSettings = {}) {
  const db = memoryDb();
  const time = clock();
  const { bus } = recordingBus();
  const settings = { lifecycle };
  const privacy = new PrivacyService({ db, clock: time, bus, settings: () => settings });
  const run = (id: string, endedAt: number, effect?: string) => {
    db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at, summary) VALUES (?, 'ag_tom', 'message', 'done', ?, ?, 'rendered')`, [id, endedAt - 10, endedAt]);
    db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, 0, 'tool_call', 'media.look', '{"callId":"c0","args":{"file":"a.mp4"}}', ?)`, [`ri_${id}_0`, id, endedAt]);
    db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, effect_status, created_at) VALUES (?, ?, 1, 'tool_call', 'social.post', '{"callId":"c1"}', ?, ?)`, [`ri_${id}_1`, id, effect ?? 'confirmed', endedAt]);
    db.run(`INSERT INTO run_items (id, run_id, seq, kind, data, created_at) VALUES (?, ?, 2, 'tool_result', '{"callId":"c0","ok":true,"summary":"teaser fine"}', ?)`, [`ri_${id}_2`, id, endedAt]);
  };
  const items = (runId: string) => db.all<{ id: string }>('SELECT id FROM run_items WHERE run_id = ? ORDER BY seq', [runId]).map((row) => row.id);
  return { db, clock: time, bus, privacy, settings, run, items };
}

test('retention off: nothing is deleted; traceDays deletes old traces but keeps open effects and the run', () => {
  const f = world();
  const now = f.clock.now();
  f.run('run_old', now - 40 * DAY_MS);
  f.run('run_open', now - 40 * DAY_MS, 'unknown');
  f.run('run_new', now - 2 * DAY_MS);
  const off = f.privacy.applyRetention();
  assert.equal(off.traces, 0);

  f.settings.lifecycle = { retention: { traceDays: 30 } };
  const pass = f.privacy.applyRetention();
  assert.equal(pass.traces, 5); // run_old: 3 items, run_open: 2 (its unknown effect stays)
  assert.deepEqual(f.items('run_old'), []);
  assert.deepEqual(f.items('run_open'), ['ri_run_open_1'], 'an unknown effect is never forgotten');
  assert.equal(f.items('run_new').length, 3);
  assert.ok(f.db.get(`SELECT 1 AS ok FROM runs WHERE id = 'run_old'`), 'the run row (summary, cost) stays');
});

test('passes run on a settings change and at most daily on a finished run – never on a timer', () => {
  const f = world();
  f.privacy.start();
  const now = f.clock.now();
  f.run('run_a', now - 40 * DAY_MS);
  f.bus.emit('run.upserted', { id: 'run_x', agentId: 'ag_tom', status: 'done', endedAt: now, trigger: 'message' } as Run);
  assert.equal(f.items('run_a').length, 3, 'retention off: a finished run changes nothing');
  f.settings.lifecycle = { retention: { traceDays: 30 } };
  f.bus.emit('settings.updated', f.settings as never);
  assert.equal(f.items('run_a').length, 0, 'a new retention applies at once');
  f.run('run_b', now - 40 * DAY_MS);
  f.bus.emit('run.upserted', { id: 'run_y', agentId: 'ag_tom', status: 'done', endedAt: now, trigger: 'message' } as Run);
  assert.equal(f.items('run_b').length, 3, 'the last pass is less than a day old');
  f.clock.advance(DAY_MS);
  f.bus.emit('run.upserted', { id: 'run_z', agentId: 'ag_tom', status: 'running', trigger: 'message' } as Run);
  assert.equal(f.items('run_b').length, 3, 'a running run is no trigger');
  f.bus.emit('run.upserted', { id: 'run_z', agentId: 'ag_tom', status: 'done', endedAt: f.clock.now(), trigger: 'message' } as Run);
  assert.equal(f.items('run_b').length, 0);
  f.privacy.stop();
});
